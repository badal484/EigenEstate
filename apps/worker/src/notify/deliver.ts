import type { ChannelConnection, Message, Prisma } from "@prisma/client";
import {
  applyMessageStatus,
  bulkSendVerdict,
  checkBeforeSend,
  claimMessage,
  companyNow,
  type Db,
  emitEvent,
  type EncryptionService,
  type HubOptions,
  hubSettings,
  isSealed,
  markBlocked,
  markFailed,
  markSent,
  nextRetryAt,
  reschedule,
  SEALED_CONTENT_TTL_MS,
  type SealedContent,
  type SendResult,
  sendNotification,
  type TenantTx,
  versionVariables,
} from "@eigen/db";
import {
  isSupportedLocale,
  positionalValues,
  sharedEmailDailyLimit,
  type TemplateValues,
} from "@eigen/shared";
import { signToken, type UnsubscribeToken } from "@eigen/shared/node";
import type { Logger } from "@eigen/shared/node";
import type { EmailSender } from "../email/sender.ts";
import { type AdapterFactory, type OutgoingMessage, ProviderError } from "./adapters/index.ts";
import type { SendRateLimiter } from "./rate-limit.ts";

export interface NotifyDeps {
  db: Db;
  logger: Logger;
  adapters: AdapterFactory;
  encryption: EncryptionService;
  /** Account and team emails from Eigen Estate itself. */
  platform: EmailSender;
  appBaseUrl: string;
  apiPublicUrl: string;
  unsubscribeKey: string;
  limiter: SendRateLimiter;
  /** Tests: a fixed clock. Otherwise the company clock. */
  now?: () => Date;
}

/** Consecutive provider failures that pause a connection, and for how long. */
export const CIRCUIT_FAILURE_LIMIT = 5;
export const CIRCUIT_PAUSE_MS = 5 * 60_000;

export function unsubscribeLinks(
  deps: Pick<NotifyDeps, "appBaseUrl" | "apiPublicUrl" | "unsubscribeKey">,
  organizationId: string,
  contactId: string,
) {
  const token = signToken(
    { o: organizationId, c: contactId, ch: "EMAIL" } satisfies UnsubscribeToken,
    deps.unsubscribeKey,
  );
  return {
    url: `${deps.appBaseUrl}/unsubscribe?t=${encodeURIComponent(token)}`,
    postUrl: `${deps.apiPublicUrl}/api/v1/public/unsubscribe?t=${encodeURIComponent(token)}`,
  };
}

/** Options every hub call made by the worker uses (signed unsubscribe link). */
export const hubOptions = (deps: NotifyDeps): HubOptions => ({
  encryption: deps.encryption,
  unsubscribeUrl: ({ organizationId, contactId }) =>
    unsubscribeLinks(deps, organizationId, contactId).url,
});

const nowFor = async (deps: NotifyDeps, tx: TenantTx) =>
  deps.now?.() ?? companyNow(await hubSettings(tx));

async function decryptSecrets(
  deps: NotifyDeps,
  tx: TenantTx,
  connection: ChannelConnection,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(
    (connection.encryptedSecrets ?? {}) as Record<string, string>,
  )) {
    if (isSealed(value))
      out[name] = await deps.encryption.decrypt(tx, connection.organizationId, value);
  }
  return out;
}

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** Start of the India calendar day containing `at`, and 10:00 India time the next day. */
export function indiaDay(at: Date): { start: Date; next: Date } {
  const startMs = Math.floor((at.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
  return { start: new Date(startMs), next: new Date(startMs + DAY_MS + 10 * 3_600_000) };
}

const DEFAULT_PER_SECOND: Record<string, number> = { WHATSAPP: 80, SMS: 10, EMAIL: 10 };

type Prepared =
  | { kind: "done"; outcome: string }
  | { kind: "platform"; message: Message }
  | {
      kind: "send";
      message: Message;
      connection: ChannelConnection;
      secrets: Record<string, string>;
      outgoing: OutgoingMessage;
    };

/**
 * Sends one queued or due message. Three steps so no transaction stays open while a provider
 * is called:
 *  1. claim it (only one worker wins), check permission AGAIN, load the connection;
 *  2. call the provider;
 *  3. record SENT (with the provider's id) or the failure (retry, fallback, circuit breaker).
 * Returns what happened, for logs and tests.
 */
export async function deliverMessage(
  deps: NotifyDeps,
  organizationId: string,
  messageId: string,
): Promise<string> {
  const prepared = await deps.db.withOrg(organizationId, (tx) => prepare(deps, tx, messageId));
  if (prepared.kind === "done") return prepared.outcome;

  if (prepared.kind === "platform") {
    const m = prepared.message;
    try {
      await deps.platform.send({
        to: m.toAddress!,
        subject: m.subject ?? "",
        text: m.bodyText ?? "",
        html: m.bodyHtml ?? "",
        template: m.templateKey ?? "team",
      });
    } catch (error) {
      await deps.db.withOrg(organizationId, async (tx) => {
        const current = await tx.message.findUniqueOrThrow({ where: { id: m.id } });
        const now = await nowFor(deps, tx);
        await markFailed(tx, current, {
          reason: error instanceof Error ? error.message.slice(0, 200) : "send failed",
          retryAt: nextRetryAt(current.attempts, now),
        });
      });
      return "retry";
    }
    await deps.db.withOrg(organizationId, async (tx) => {
      const current = await tx.message.findUniqueOrThrow({ where: { id: m.id } });
      await markSent(tx, current, { providerMessageId: null, at: await nowFor(deps, tx) });
    });
    return "sent";
  }

  const { message, connection, secrets, outgoing } = prepared;
  const adapter = deps.adapters(connection, secrets);
  let providerMessageId: string;
  try {
    providerMessageId = (await adapter.send(outgoing)).providerMessageId;
  } catch (error) {
    const pe =
      error instanceof ProviderError
        ? error
        : new ProviderError("UNEXPECTED", error instanceof Error ? error.message : "error", true);
    deps.logger.warn(
      { messageId, connectionId: connection.id, code: pe.code },
      "provider send failed",
    );
    return deps.db.withOrg(organizationId, (tx) =>
      recordFailure(deps, tx, message.id, connection.id, pe),
    );
  }
  await deps.db.withOrg(organizationId, async (tx) => {
    const current = await tx.message.findUniqueOrThrow({ where: { id: message.id } });
    await markSent(tx, current, {
      providerMessageId,
      at: await nowFor(deps, tx),
      toAddress: outgoing.to,
    });
    await tx.channelConnection.update({
      where: { id: connection.id },
      data: { consecutiveFailures: 0, circuitState: "CLOSED", pausedUntil: null },
    });
  });
  return "sent";
}

async function prepare(deps: NotifyDeps, tx: TenantTx, messageId: string): Promise<Prepared> {
  const now = await nowFor(deps, tx);
  const message = await claimMessage(tx, messageId, now);
  if (!message) return { kind: "done", outcome: "not-due" };
  if (message.recipientType !== "CONTACT") {
    if (message.hasSecret || !message.toAddress) {
      // One-time links are delivered when created; a leftover can never be sent again.
      await markFailed(tx, message, { reason: "CONTENT_NOT_STORED" });
      return { kind: "done", outcome: "failed" };
    }
    return { kind: "platform", message };
  }

  // A reminder for a visit that moved, was cancelled or has already started is not sent.
  if (message.siteVisitId && message.templateKey?.startsWith("site_visit_reminder")) {
    const visit = await tx.siteVisit.findUnique({ where: { id: message.siteVisitId } });
    const wanted = (message.variables as Record<string, string>).visit_time;
    if (
      !visit ||
      visit.status !== "SCHEDULED" ||
      visit.scheduledAt.getTime() <= now.getTime() ||
      (wanted && new Date(wanted).getTime() !== visit.scheduledAt.getTime())
    ) {
      await applyMessageStatus(tx, message, "CANCELLED", {
        source: "worker",
        detail: "VISIT_CHANGED",
      });
      return { kind: "done", outcome: "cancelled" };
    }
  }

  // Campaign and journey sends: the safety switches, a stopped or paused campaign and the
  // campaign window are checked right before the provider is called.
  if (message.priority === "BULK" && message.organizationId) {
    const verdict = await bulkSendVerdict(tx, message.organizationId, message.id);
    if (verdict.action === "CANCEL") {
      await applyMessageStatus(tx, message, "CANCELLED", {
        source: "worker",
        detail: verdict.reason,
      });
      return { kind: "done", outcome: "cancelled" };
    }
    if (verdict.action === "RESCHEDULE") {
      await reschedule(tx, message, verdict.at, verdict.reason);
      await tx.message.update({ where: { id: message.id }, data: { attempts: { decrement: 1 } } });
      return { kind: "done", outcome: "rescheduled" };
    }
  }

  const check = await checkBeforeSend(tx, message, now);
  if (check.action === "RESCHEDULE") {
    await reschedule(tx, message, check.at, check.reason);
    await tx.message.update({ where: { id: message.id }, data: { attempts: { decrement: 1 } } });
    return { kind: "done", outcome: "rescheduled" };
  }
  if (check.action === "BLOCK") {
    await markBlocked(tx, message, check.reason);
    return { kind: "done", outcome: "blocked" };
  }

  const connection = message.connectionId
    ? await tx.channelConnection.findUnique({ where: { id: message.connectionId } })
    : null;
  if (!connection || connection.status !== "ACTIVE") {
    await markFailed(tx, message, { reason: "NO_CONNECTION" });
    await fallbackAfterFailure(deps, tx, message, "NO_CONNECTION");
    return { kind: "done", outcome: "failed" };
  }
  if (
    connection.circuitState === "OPEN" &&
    connection.pausedUntil &&
    connection.pausedUntil > new Date()
  ) {
    // The provider is paused after repeated failures: wait, without using up an attempt.
    await tx.message.update({ where: { id: message.id }, data: { attempts: { decrement: 1 } } });
    await markFailed(tx, message, { reason: "PROVIDER_PAUSED", retryAt: connection.pausedUntil });
    return { kind: "done", outcome: "paused" };
  }
  // A one-time code to a customer travels sealed; without it the message would arrive empty.
  let sealed: SealedContent | null = null;
  if (message.hasSecret) {
    if (!message.sealedContent) {
      await markFailed(tx, message, { reason: "CONTENT_NOT_STORED" });
      return { kind: "done", outcome: "failed" };
    }
    if (message.createdAt.getTime() < now.getTime() - SEALED_CONTENT_TTL_MS) {
      await markFailed(tx, message, { reason: "CODE_EXPIRED" });
      return { kind: "done", outcome: "failed" };
    }
    sealed = await openSealed(deps, tx, message);
  }
  const settings = (connection.settings ?? {}) as Record<string, unknown>;
  // Shared email sender (ADR 0074): at most the company's daily allowance per India day; the
  // rest waits for the next day (quiet hours are checked again then).
  if (connection.provider === "EIGEN") {
    const { start, next } = indiaDay(now);
    const sentToday = await tx.message.count({
      where: { connectionId: connection.id, sentAt: { gte: start } },
    });
    if (sentToday >= sharedEmailDailyLimit(settings)) {
      await reschedule(tx, message, next, "SHARED_DAILY_LIMIT");
      await tx.message.update({ where: { id: message.id }, data: { attempts: { decrement: 1 } } });
      return { kind: "done", outcome: "rescheduled" };
    }
  }
  const perSecond =
    Number(settings.messagesPerSecond) || DEFAULT_PER_SECOND[connection.channel] || 10;
  if (!deps.limiter.take(connection.id, perSecond)) {
    await tx.message.update({ where: { id: message.id }, data: { attempts: { decrement: 1 } } });
    await markFailed(tx, message, { reason: "RATE_LIMITED", retryAt: new Date(Date.now() + 1000) });
    return { kind: "done", outcome: "rate-limited" };
  }

  const secrets = await decryptSecrets(deps, tx, connection);
  const outgoing = await buildOutgoing(
    deps,
    tx,
    message,
    connection,
    check.address ?? message.toAddress!,
    sealed,
  );
  return { kind: "send", message, connection, secrets, outgoing };
}

async function openSealed(deps: NotifyDeps, tx: TenantTx, message: Message) {
  const plain = await deps.encryption.decrypt(tx, message.organizationId!, message.sealedContent!);
  return JSON.parse(plain) as SealedContent;
}

async function buildOutgoing(
  deps: NotifyDeps,
  tx: TenantTx,
  message: Message,
  connection: ChannelConnection,
  to: string,
  sealed: SealedContent | null = null,
): Promise<OutgoingMessage> {
  const version = message.templateVersionId
    ? await tx.templateVersion.findUnique({ where: { id: message.templateVersionId } })
    : null;
  const locale = isSupportedLocale(message.locale) ? message.locale : "en";
  const settings = (connection.settings ?? {}) as Record<string, unknown>;
  const whatsappTemplate =
    message.channel === "WHATSAPP" && message.waCategory && version?.waTemplateName
      ? {
          name: version.waTemplateName,
          language: version.locale,
          params: positionalValues(
            version.body,
            (sealed?.variables ?? message.variables) as TemplateValues,
            versionVariables(version),
            locale,
          ),
        }
      : null;
  const rawMedia =
    message.channel === "WHATSAPP"
      ? (message.variables as Record<string, unknown> | null)?.__media
      : undefined;
  const media =
    rawMedia &&
    typeof rawMedia === "object" &&
    typeof (rawMedia as Record<string, unknown>).url === "string" &&
    typeof (rawMedia as Record<string, unknown>).contentType === "string" &&
    typeof (rawMedia as Record<string, unknown>).fileName === "string"
      ? (rawMedia as { url: string; contentType: string; fileName: string })
      : null;
  return {
    messageId: message.id,
    organizationId: message.organizationId!,
    channel: message.channel!,
    purpose: message.purpose,
    to,
    subject: sealed ? sealed.subject : message.subject,
    text: (sealed ? sealed.text : message.bodyText) ?? "",
    html: sealed ? sealed.html : message.bodyHtml,
    whatsappTemplate,
    media,
    dlt:
      message.channel === "SMS" && version?.dltTemplateId
        ? {
            templateId: version.dltTemplateId,
            header:
              version.dltHeader ?? (settings.defaultHeader ? String(settings.defaultHeader) : null),
          }
        : null,
    unsubscribe:
      message.channel === "EMAIL" && message.purpose === "MARKETING" && message.contactId
        ? unsubscribeLinks(deps, message.organizationId!, message.contactId)
        : null,
    statusCallbackUrl:
      message.channel === "SMS"
        ? `${deps.apiPublicUrl}/api/v1/public/webhooks/sms/${connection.id}`
        : null,
  };
}

async function recordFailure(
  deps: NotifyDeps,
  tx: TenantTx,
  messageId: string,
  connectionId: string,
  error: ProviderError,
): Promise<string> {
  const message = await tx.message.findUniqueOrThrow({ where: { id: messageId } });
  const now = await nowFor(deps, tx);
  // Only provider-side trouble counts towards pausing the connection (not a bad number).
  if (error.retryable) {
    const connection = await tx.channelConnection.update({
      where: { id: connectionId },
      data: {
        consecutiveFailures: { increment: 1 },
        lastError: `${error.code}: ${error.message}`.slice(0, 300),
        lastErrorAt: new Date(),
      },
    });
    if (
      connection.consecutiveFailures >= CIRCUIT_FAILURE_LIMIT &&
      connection.circuitState !== "OPEN"
    ) {
      const pausedUntil = new Date(Date.now() + CIRCUIT_PAUSE_MS);
      await tx.channelConnection.update({
        where: { id: connectionId },
        data: { circuitState: "OPEN", pausedUntil },
      });
      await emitEvent(tx, {
        type: "connection.circuit_opened",
        organizationId: connection.organizationId,
        payload: { connectionId, pausedUntil: pausedUntil.toISOString() },
        actor: { type: "SYSTEM" },
        entity: { type: "channel_connection", id: connectionId },
      });
    }
  } else {
    await tx.channelConnection.update({
      where: { id: connectionId },
      data: { lastError: `${error.code}: ${error.message}`.slice(0, 300), lastErrorAt: new Date() },
    });
  }
  const retryAt = error.retryable ? nextRetryAt(message.attempts, now) : null;
  await markFailed(tx, message, {
    reason: `${error.code}: ${error.message}`.slice(0, 300),
    retryAt,
  });
  if (retryAt) return "retry";
  await fallbackAfterFailure(deps, tx, message, error.code);
  return "failed";
}

/**
 * After a final failure, tries the next channel the sender asked for, if the template allows
 * fallback and the company has it on. The new message goes through every hub step again, so
 * it is sent only if that channel is allowed for this customer.
 */
export async function fallbackAfterFailure(
  deps: NotifyDeps,
  tx: TenantTx,
  message: Message,
  reason: string,
): Promise<SendResult | null> {
  if (!message.templateKey || !message.contactId || !message.channel || !message.organizationId)
    return null;
  const [template, settings] = await Promise.all([
    tx.messageTemplate.findUnique({
      where: {
        organizationId_key: { organizationId: message.organizationId, key: message.templateKey },
      },
    }),
    hubSettings(tx),
  ]);
  if (!template?.allowFallback || !settings.fallbackEnabled) return null;
  const order = message.requestedChannels.length
    ? message.requestedChannels
    : template.defaultChannels;
  const rest = order.slice(order.indexOf(message.channel) + 1);
  if (!rest.length) return null;
  // A one-time code falls back only while it is still sealed (it is never stored readable).
  if (message.hasSecret && !message.sealedContent) return null;
  const variables = message.hasSecret
    ? (await openSealed(deps, tx, message)).variables
    : (message.variables as TemplateValues);
  const result = await sendNotification(
    tx,
    {
      organizationId: message.organizationId,
      recipient: { type: "CONTACT", contactId: message.contactId },
      purpose: message.purpose,
      templateKey: message.templateKey,
      variables,
      channels: rest,
      hasSecret: message.hasSecret,
      idempotencyKey: `${message.idempotencyKey}:fallback:${message.channel}`,
      priority: message.priority,
      related: {
        dealId: message.dealId,
        bookingId: message.bookingId,
        siteVisitId: message.siteVisitId,
        enquiryId: message.enquiryId,
        documentRef: message.documentRef,
      },
      createdByUserId: message.createdByUserId,
      now: await nowFor(deps, tx),
    },
    hubOptions(deps),
  );
  await tx.messageStatusEvent.create({
    data: {
      organizationId: message.organizationId,
      messageId: message.id,
      status: "FAILED",
      detail: `fallback after ${reason}: message ${result.message.id} (${result.message.status})`,
      source: "worker",
      applied: false,
    },
  });
  return result;
}

/**
 * Delivers a team or account email created inside the current transaction (one-time links,
 * notifications). A failure throws, so the whole step rolls back and the outbox retries.
 */
export async function deliverInline(
  deps: Pick<NotifyDeps, "platform">,
  tx: TenantTx,
  result: SendResult | null,
  label: string,
): Promise<boolean> {
  if (!result?.created || result.message.status !== "QUEUED") return false;
  const m = result.message;
  const content = result.content ?? { subject: m.subject, text: m.bodyText, html: m.bodyHtml };
  const sending = await applyMessageStatus(tx, m, "SENDING", { source: "worker" });
  await deps.platform.send({
    to: m.toAddress!,
    subject: content.subject ?? "",
    text: content.text ?? "",
    html: content.html ?? "",
    template: label,
  });
  await markSent(tx, sending.message ?? m, { providerMessageId: null, at: new Date() });
  return true;
}

export type { Prisma };
