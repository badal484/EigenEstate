import type {
  ChannelConnection,
  Message,
  MessageChannel,
  MessagePriority,
  MessagePurpose,
  Prisma,
  TemplateVersion,
} from "@prisma/client";
import {
  checkDltMatch,
  consentChannelFor,
  emailFromText,
  estimateCostPaise,
  insideSendingWindow,
  isSupportedLocale,
  languageChain,
  type Locale,
  nextSendingTime,
  pickLanguage,
  RenderError,
  renderText,
  type TemplateValues,
  tooLongDltValues,
  whatsappWindowOpen,
} from "@eigen/shared";
import { randomUUID } from "node:crypto";
import type { TenantTx } from "../client.ts";
import { checkEntitlement } from "../billing/entitlements.ts";
import { debitWallet } from "../billing/wallet.ts";
import type { EncryptionService } from "../crypto.ts";
import { canContact, contactRules, type DndRegistry } from "../crm/consent.ts";
import { emitEvent } from "../outbox.ts";
import { companyNow, hubSettings } from "./settings.ts";
import { newestVersions, versionVariables } from "./templates.ts";

export class HubError extends Error {
  constructor(
    readonly code:
      "TEMPLATE_NOT_FOUND" | "PURPOSE_MISMATCH" | "RECIPIENT_NOT_FOUND" | "INVALID_REQUEST",
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "HubError";
  }
}

export type HubRecipient =
  | { type: "CONTACT"; contactId: string }
  | { type: "USER"; userId: string }
  /** Account emails to someone without an account yet (invitations). */
  | { type: "EMAIL_ADDRESS"; email: string };

/** Already-rendered text from a system catalogue (account and team emails). */
export interface SystemContent {
  locale: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendRequest {
  /** Null only for account emails to a person outside any company. */
  organizationId: string | null;
  recipient: HubRecipient;
  purpose: MessagePurpose;
  /** A company template (customer messages). */
  templateKey?: string;
  variables?: TemplateValues;
  /** Team and account messages: text already rendered in the person's language. */
  content?: SystemContent;
  /** Name of the system text (e.g. "verify_email"), stored like a template key for the log. */
  contentKey?: string;
  /** An inbox reply typed by a person (WhatsApp: only inside the 24-hour window). */
  freeText?: {
    text: string;
    subject?: string;
    media?: { url: string; contentType: string; fileName: string };
  };
  /** Channels to try in order; default: the template's channels. */
  channels?: MessageChannel[] | "TEMPLATE_DEFAULT";
  /** Required: the same key never creates a second message. */
  idempotencyKey: string;
  /** A repeat with the same key inside the window is recorded as SKIPPED. */
  dedupe?: { key: string; windowMinutes: number };
  scheduledFor?: Date | null;
  priority?: MessagePriority;
  related?: {
    dealId?: string | null;
    bookingId?: string | null;
    siteVisitId?: string | null;
    enquiryId?: string | null;
    documentRef?: string | null;
  };
  createdByUserId?: string | null;
  /** The text contains a one-time link: it is never stored and is delivered at once. */
  hasSecret?: boolean;
  /** Override "now" (tests). Otherwise the company clock (see companyNow). */
  now?: Date;
}

export interface HubOptions {
  dnd?: DndRegistry;
  /** Signed link that withdraws email marketing consent without login. */
  unsubscribeUrl?: (input: { organizationId: string; contactId: string }) => string;
  /**
   * Seals the content of a secret message to a customer (a one-time code) with the company key,
   * so the worker can send it. Without it such a message is never sent (it fails).
   */
  encryption?: Pick<EncryptionService, "encrypt">;
}

/** What a sealed secret message holds (see HubOptions.encryption). */
export interface SealedContent {
  subject: string | null;
  text: string;
  html: string | null;
  variables: Record<string, string>;
}

export interface ChannelDecision {
  channel: MessageChannel;
  reason: string;
  detail?: string;
}

export interface Rendered {
  subject: string | null;
  text: string;
  html: string | null;
}

export interface SendResult {
  message: Message;
  /** False when the idempotency key already existed (nothing new was created). */
  created: boolean;
  /** The rendered content, returned only for messages whose text is not stored (hasSecret). */
  content?: Rendered;
}

const UNSUBSCRIBE_LABEL: Partial<Record<Locale, string>> = {
  en: "Unsubscribe from these emails",
  hi: "इन ईमेल की सदस्यता छोड़ें",
};

/** Default dedupe-safe statuses: a repeat of these is a duplicate. */
const LIVE_STATUSES = ["SCHEDULED", "QUEUED", "SENDING", "SENT", "DELIVERED", "READ"] as const;

const preview = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 140);

/**
 * THE way every message leaves Eigen Estate. In order, all recorded on the message:
 *  1. idempotency (same key: the existing message is returned);
 *  2. dedupe (a repeat inside the window is stored as SKIPPED);
 *  3. language: contact language, then company default, then English;
 *  4. canContact for each channel in order; the first allowed channel is used; none: BLOCKED
 *     with every reason (ACCOUNT messages need no consent);
 *  5. timing: quiet hours move MARKETING and NORMAL SERVICE messages to the next allowed time;
 *     URGENT SERVICE goes at once only if the company allows it; the weekly marketing limit;
 *  6. rendering with Indian number and date formats;
 *  7. queueing (message.queued for the worker, which checks canContact AGAIN right before it
 *     calls the provider).
 * Must run inside the company's transaction (withOrg / withMember).
 */
export async function sendNotification(
  tx: TenantTx,
  request: SendRequest,
  options: HubOptions = {},
): Promise<SendResult> {
  const orgId = request.organizationId;
  if (!request.idempotencyKey.trim()) throw new HubError("INVALID_REQUEST", "idempotencyKey");
  const sources = [request.templateKey, request.content, request.freeText].filter(Boolean).length;
  if (sources !== 1)
    throw new HubError("INVALID_REQUEST", "exactly one of template, content, text");
  if (request.recipient.type === "CONTACT" && (!orgId || request.purpose === "ACCOUNT")) {
    throw new HubError(
      "INVALID_REQUEST",
      "customer messages need a company and SERVICE or MARKETING",
    );
  }
  if (request.recipient.type !== "CONTACT" && !request.content) {
    throw new HubError("INVALID_REQUEST", "team and account messages use system content");
  }
  if (request.recipient.type === "EMAIL_ADDRESS" && request.purpose !== "ACCOUNT") {
    throw new HubError("INVALID_REQUEST", "only account messages go to a bare email address");
  }
  if (!orgId && request.purpose !== "ACCOUNT") {
    throw new HubError("INVALID_REQUEST", "only account messages may have no company");
  }

  // 1. Idempotency. The lock makes two concurrent calls with the same key wait for each other.
  const lockKey = `${orgId ?? "-"}:${request.idempotencyKey}`;
  await tx.$executeRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 42))`;
  const existing = await tx.message.findFirst({
    where: { organizationId: orgId, idempotencyKey: request.idempotencyKey },
  });
  if (existing) return { message: existing, created: false };

  const settings = orgId ? await hubSettings(tx) : null;
  const now = request.now ?? (settings ? companyNow(settings) : new Date());
  const base: Prisma.MessageUncheckedCreateInput = {
    organizationId: orgId,
    recipientType: request.recipient.type,
    contactId: request.recipient.type === "CONTACT" ? request.recipient.contactId : null,
    userId: request.recipient.type === "USER" ? request.recipient.userId : null,
    purpose: request.purpose,
    priority: request.priority ?? "NORMAL",
    templateKey: request.templateKey ?? request.contentKey ?? null,
    requestedChannels: Array.isArray(request.channels) ? request.channels : [],
    status: "QUEUED",
    idempotencyKey: request.idempotencyKey,
    dedupeKey: request.dedupe?.key ?? null,
    hasSecret: request.hasSecret ?? false,
    variables: request.hasSecret
      ? {}
      : ({
          ...(jsonValues(request.variables ?? {}) as Record<string, unknown>),
          ...(request.freeText?.media ? { __media: request.freeText.media } : {}),
        } as Prisma.InputJsonValue),
    dealId: request.related?.dealId ?? null,
    bookingId: request.related?.bookingId ?? null,
    siteVisitId: request.related?.siteVisitId ?? null,
    enquiryId: request.related?.enquiryId ?? null,
    documentRef: request.related?.documentRef ?? null,
    createdByUserId: request.createdByUserId ?? null,
    // The company clock (moved forward by the simulator in development) so that dedupe
    // windows, retention and history all use the same time.
    createdAt: now,
  };

  // 2. Dedupe.
  if (request.dedupe && orgId) {
    const since = new Date(now.getTime() - request.dedupe.windowMinutes * 60_000);
    const repeat = await tx.message.findFirst({
      where: {
        organizationId: orgId,
        dedupeKey: request.dedupe.key,
        createdAt: { gte: since },
        status: { in: [...LIVE_STATUSES] },
        ...(base.contactId ? { contactId: base.contactId } : {}),
        ...(base.userId ? { userId: base.userId } : {}),
      },
      orderBy: { createdAt: "desc" },
    });
    if (repeat) {
      return finish(tx, {
        ...base,
        status: "SKIPPED",
        reasons: [{ reason: "DUPLICATE", detail: repeat.id }],
      });
    }
  }

  // Team and account messages: system content, sent by email from the platform sender.
  if (request.recipient.type !== "CONTACT") {
    const content = request.content!;
    let toAddress: string;
    if (request.recipient.type === "USER") {
      const user = await tx.user.findUnique({ where: { id: request.recipient.userId } });
      if (!user) throw new HubError("RECIPIENT_NOT_FOUND");
      toAddress = user.email;
    } else {
      toAddress = request.recipient.email.trim().toLowerCase();
    }
    return finish(
      tx,
      {
        ...base,
        channel: "EMAIL",
        locale: content.locale,
        toAddress,
        subject: request.hasSecret ? null : content.subject,
        bodyText: request.hasSecret ? null : content.text,
        bodyHtml: request.hasSecret ? null : content.html,
        costEstimateMinor: estimateCostPaise("EMAIL", null),
        queuedAt: now,
      },
      { subject: content.subject, text: content.text, html: content.html },
    );
  }

  // Customer messages.
  const contactId = request.recipient.contactId;
  let contact = await tx.contact.findUnique({ where: { id: contactId } });
  if (!contact) throw new HubError("RECIPIENT_NOT_FOUND");
  if (contact.mergedIntoId) {
    contact = await tx.contact.findUnique({ where: { id: contact.mergedIntoId } });
    if (!contact) throw new HubError("RECIPIENT_NOT_FOUND");
    base.contactId = contact.id;
  }
  const organization = await tx.organization.findUniqueOrThrow({ where: { id: orgId! } });

  const template = request.templateKey
    ? await tx.messageTemplate.findUnique({
        where: { organizationId_key: { organizationId: orgId!, key: request.templateKey } },
      })
    : null;
  if (request.templateKey && (!template || template.archivedAt)) {
    throw new HubError("TEMPLATE_NOT_FOUND", request.templateKey);
  }
  if (template && template.purpose !== request.purpose) {
    // A marketing template can never be sent as a service message (or the reverse).
    throw new HubError("PURPOSE_MISMATCH", `${template.key} is ${template.purpose}`);
  }

  // Billing: the entitlements service decides (marketing and campaign messages stop first;
  // one-to-one service messages and replies typed by people keep working during grace).
  const billingAction =
    request.priority === "BULK"
      ? "MESSAGE_BULK"
      : request.purpose === "MARKETING"
        ? "MESSAGE_MARKETING"
        : request.freeText && request.createdByUserId
          ? "HUMAN_REPLY"
          : "MESSAGE_SERVICE";
  const entitlement = await checkEntitlement(tx, orgId!, billingAction, { now });
  if (!entitlement.allowed) {
    return finish(tx, {
      ...base,
      status: "BLOCKED",
      reasons: [{ reason: `BILLING_${entitlement.reason}` }] as unknown as Prisma.InputJsonValue,
    });
  }
  // The message id is known before saving, so its pass-through cost can be taken from the wallet.
  base.id = randomUUID();

  const candidates: MessageChannel[] =
    Array.isArray(request.channels) && request.channels.length > 0
      ? request.channels
      : (template?.defaultChannels ?? ["WHATSAPP", "EMAIL"]);
  base.requestedChannels = candidates;

  // 3. Language chain.
  const chain = languageChain(contact.preferredLocale, organization.defaultLocale);
  const rules = await contactRules(tx);
  const requestedAt =
    request.scheduledFor && request.scheduledFor.getTime() > now.getTime()
      ? request.scheduledFor
      : now;
  const values: TemplateValues = {
    name: contact.name,
    company: organization.name,
    ...request.variables,
  };
  // Kept (without secrets) so WhatsApp template parameters and fallbacks use the same values.
  if (!request.hasSecret) base.variables = jsonValues(values);

  const decisions: ChannelDecision[] = [];
  let chosen: {
    channel: MessageChannel;
    connection: ChannelConnection;
    sendAt: Date;
    address: string;
    version: TemplateVersion | null;
    locale: Locale;
    fallbackFrom: Locale | null;
    rendered: Rendered;
    freeForm: boolean;
    conversationId: string | null;
  } | null = null;

  for (const channel of candidates) {
    if (chosen) break;
    const no = (reason: string, detail?: string) => decisions.push({ channel, reason, detail });
    const consentChannel = consentChannelFor(channel);
    if (channel === "IN_APP" || !consentChannel) {
      no("NOT_A_CUSTOMER_CHANNEL");
      continue;
    }
    if (channel === "VOICE") {
      no("VOICE_NOT_AVAILABLE");
      continue;
    }
    const connection = await tx.channelConnection.findFirst({
      where: { channel, status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
    });
    if (!connection) {
      no("NO_CONNECTION");
      continue;
    }
    // Eigen Estate's shared email sender (ADR 0074) carries service emails only.
    if (connection.provider === "EIGEN" && request.purpose === "MARKETING") {
      no("SHARED_SENDER_SERVICE_ONLY");
      continue;
    }

    // Content for this channel (template version in a language, or free text).
    const conversation = await tx.conversation.findUnique({
      where: {
        organizationId_contactId_channel: {
          organizationId: orgId!,
          contactId: contact.id,
          channel,
        },
      },
    });
    // WhatsApp allows free text only within 24 hours of the customer's last message, judged at
    // the moment the message goes out (a reminder scheduled for later may fall outside it).
    const windowOpenAt = (at: Date) => whatsappWindowOpen(conversation?.lastInboundAt, at);
    let version: TemplateVersion | null = null;
    let picked: { locale: Locale; fallbackFrom: Locale | null } | null = null;
    let freeForm = false;
    /** The approved WhatsApp template to use if free text is not possible at send time. */
    let templateChoice: {
      version: TemplateVersion;
      picked: { locale: Locale; fallbackFrom: Locale | null };
    } | null = null;
    if (template) {
      const approved = await newestVersions(tx, template.id, channel, ["APPROVED"]);
      for (const [locale, v] of approved) {
        if (channel === "SMS" && (!v.dltTemplateId || !v.dltText)) approved.delete(locale);
        if (channel === "WHATSAPP" && !v.waTemplateName) approved.delete(locale);
      }
      const pickedApproved = pickLanguage(chain, new Set(approved.keys()));
      if (pickedApproved) {
        templateChoice = { version: approved.get(pickedApproved.locale)!, picked: pickedApproved };
      }
      // Inside the window any text (also not yet approved) may go as normal WhatsApp text, free
      // of charge.
      if (channel === "WHATSAPP" && windowOpenAt(requestedAt)) {
        const any = await newestVersions(tx, template.id, channel, [
          "APPROVED",
          "SUBMITTED",
          "DRAFT",
        ]);
        const pickedAny = pickLanguage(chain, new Set(any.keys()));
        if (pickedAny) {
          version = any.get(pickedAny.locale)!;
          picked = pickedAny;
          freeForm = true;
        }
      }
      if (!version && templateChoice) {
        version = templateChoice.version;
        picked = templateChoice.picked;
      }
      if (!version) {
        no(channel === "SMS" ? "NO_DLT_TEMPLATE" : "NO_APPROVED_TEMPLATE");
        continue;
      }
    } else {
      // Free text from the inbox.
      if (channel === "SMS") {
        no("NO_DLT_TEMPLATE", "SMS needs a registered template");
        continue;
      }
      if (channel === "WHATSAPP" && !windowOpenAt(requestedAt)) {
        no("WINDOW_CLOSED", "more than 24 hours since the customer's last message");
        continue;
      }
      freeForm = true;
      picked = { locale: chain[0]!, fallbackFrom: null };
    }

    // 4 and 5. Permission, quiet hours, weekly limit.
    let sendAt = requestedAt;
    let decision = await canContact(
      tx,
      contact.id,
      consentChannel,
      request.purpose as "SERVICE" | "MARKETING",
      sendAt,
      {
        dnd: options.dnd,
      },
    );
    if (
      !decision.allowed &&
      (decision.reason === "QUIET_HOURS" || decision.reason === "AVOID_DAY")
    ) {
      const later = nextSendingTime(sendAt, rules);
      const again = await canContact(
        tx,
        contact.id,
        consentChannel,
        request.purpose as "SERVICE" | "MARKETING",
        later,
        {
          dnd: options.dnd,
        },
      );
      if (again.allowed) {
        decisions.push({
          channel,
          reason: "SCHEDULED_FOR_QUIET_HOURS",
          detail: later.toISOString(),
        });
        sendAt = later;
        decision = again;
      }
    }
    if (!decision.allowed || !decision.address) {
      no(decision.reason);
      continue;
    }
    if (request.purpose === "SERVICE" && !insideSendingWindow(sendAt, rules)) {
      if (request.priority === "URGENT" && settings?.allowUrgentInQuietHours) {
        decisions.push({ channel, reason: "URGENT_IN_QUIET_HOURS" });
      } else {
        const later = nextSendingTime(sendAt, rules);
        decisions.push({
          channel,
          reason: "SCHEDULED_FOR_QUIET_HOURS",
          detail: later.toISOString(),
        });
        sendAt = later;
      }
    }

    // The send time may have moved (quiet hours, schedule): free WhatsApp text needs the window
    // still open then; otherwise the approved template is used, or the channel is not possible.
    if (channel === "WHATSAPP" && freeForm && !windowOpenAt(sendAt)) {
      if (template && templateChoice) {
        version = templateChoice.version;
        picked = templateChoice.picked;
        freeForm = false;
      } else {
        no("WINDOW_CLOSED", "the 24-hour window will be closed when this message goes out");
        continue;
      }
    }

    if (!picked) {
      no("NO_APPROVED_TEMPLATE");
      continue;
    }

    // 6. Render.
    let rendered: Rendered;
    try {
      rendered = render(channel, version, request.freeText, values, picked.locale, {
        companyName: organization.name,
        unsubscribe:
          channel === "EMAIL" && request.purpose === "MARKETING" && options.unsubscribeUrl
            ? {
                url: options.unsubscribeUrl({ organizationId: orgId!, contactId: contact.id }),
                label: UNSUBSCRIBE_LABEL[picked.locale] ?? UNSUBSCRIBE_LABEL.en!,
              }
            : undefined,
      });
    } catch (error) {
      if (error instanceof RenderError) {
        no("RENDER_FAILED", `${error.code}: ${error.variable}`);
        continue;
      }
      throw error;
    }
    if (channel === "SMS" && version) {
      const match = checkDltMatch(version.body, version.dltText);
      if (!match.ok) {
        no(`DLT_${match.reason}`);
        continue;
      }
      const stringValues = Object.fromEntries(
        Object.entries(values).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)]),
      );
      const tooLong = tooLongDltValues(version.body, stringValues);
      if (tooLong.length > 0) {
        no("DLT_VARIABLE_TOO_LONG", tooLong.join(","));
        continue;
      }
    }

    chosen = {
      channel,
      connection,
      sendAt,
      address: decision.address,
      version,
      locale: picked.locale,
      fallbackFrom: picked.fallbackFrom,
      rendered,
      freeForm,
      conversationId: conversation?.id ?? null,
    };
  }

  if (!chosen) {
    return finish(tx, {
      ...base,
      status: "BLOCKED",
      reasons: decisions as unknown as Prisma.InputJsonValue,
    });
  }

  // Conversation (one per contact and channel), so replies and history appear in the inbox.
  const conversationId =
    chosen.conversationId ??
    (
      await tx.conversation.upsert({
        where: {
          organizationId_contactId_channel: {
            organizationId: orgId!,
            contactId: contact.id,
            channel: chosen.channel,
          },
        },
        create: {
          organizationId: orgId!,
          contactId: contact.id,
          channel: chosen.channel,
          connectionId: chosen.connection.id,
          address: chosen.address,
          assignedUserId: contact.ownerUserId,
        },
        update: {},
      })
    ).id;

  // The pass-through cost leaves the wallet now (given back if the message is never sent). The
  // floor is never crossed: marketing and campaigns need a positive balance, service messages may
  // use the small grace credit; otherwise the message is BLOCKED (wallet empty).
  const costEstimate = estimateCostPaise(chosen.channel, chosen.version?.waCategory, {
    freeForm: chosen.freeForm,
  });
  const debit = await debitWallet(tx, {
    orgId: orgId!,
    amountMinor: costEstimate,
    reason: "MESSAGE",
    sourceType: "MESSAGE",
    sourceId: base.id!,
    floor:
      billingAction === "MESSAGE_SERVICE" || billingAction === "HUMAN_REPLY" ? "GRACE" : "ZERO",
  });
  if (!debit.ok) {
    await emitEvent(tx, {
      type: "entitlement.blocked",
      organizationId: orgId!,
      payload: { action: billingAction, reason: "WALLET_EMPTY" },
      actor: { type: "SYSTEM" },
      entity: { type: "billing", id: null },
      idempotencyKey: `entitlement.blocked:${orgId}:${billingAction}:WALLET_EMPTY:${now.toISOString().slice(0, 13)}`,
    });
    return finish(tx, {
      ...base,
      status: "BLOCKED",
      channel: chosen.channel,
      reasons: [
        ...decisions,
        { channel: chosen.channel, reason: "BILLING_WALLET_EMPTY" },
      ] as unknown as Prisma.InputJsonValue,
    });
  }

  const scheduled = chosen.sendAt.getTime() > now.getTime() + 1000;
  return finish(
    tx,
    {
      ...base,
      status: scheduled ? "SCHEDULED" : "QUEUED",
      scheduledFor: scheduled ? chosen.sendAt : null,
      nextAttemptAt: scheduled ? chosen.sendAt : null,
      queuedAt: scheduled ? null : now,
      channel: chosen.channel,
      locale: chosen.locale,
      languageFallbackFrom: chosen.fallbackFrom,
      templateVersionId: chosen.version?.id ?? null,
      reasons: decisions as unknown as Prisma.InputJsonValue,
      toAddress: chosen.address,
      subject: request.hasSecret ? null : chosen.rendered.subject,
      bodyText: request.hasSecret ? null : chosen.rendered.text,
      bodyHtml: request.hasSecret ? null : chosen.rendered.html,
      connectionId: chosen.connection.id,
      provider: chosen.connection.provider,
      conversationId,
      waCategory:
        chosen.channel === "WHATSAPP" && !chosen.freeForm
          ? (chosen.version?.waCategory ?? null)
          : null,
      costEstimateMinor: costEstimate,
      sealedContent:
        request.hasSecret && options.encryption
          ? await options.encryption.encrypt(
              tx,
              orgId!,
              JSON.stringify({
                ...chosen.rendered,
                variables: jsonValues(values) as Record<string, string>,
              } satisfies SealedContent),
            )
          : null,
    },
    chosen.rendered,
  );
}

function render(
  channel: MessageChannel,
  version: TemplateVersion | null,
  freeText: SendRequest["freeText"],
  values: TemplateValues,
  locale: Locale,
  email: { companyName: string; unsubscribe?: { url: string; label: string } },
): Rendered {
  const text = version
    ? renderText(version.body, values, versionVariables(version), locale)
    : freeText!.text.trim();
  if (channel !== "EMAIL") return { subject: null, text, html: null };
  const subject = version?.subject
    ? renderText(version.subject, values, versionVariables(version), locale)
    : (freeText?.subject ?? email.companyName);
  const built = emailFromText({
    subject,
    text,
    locale: isSupportedLocale(locale) ? locale : "en",
    companyName: email.companyName,
    unsubscribe: email.unsubscribe,
  });
  return { subject: built.subject, text: built.text, html: built.html };
}

function jsonValues(values: TemplateValues): Prisma.InputJsonValue {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values))
    if (v !== undefined && v !== null) out[k] = String(v);
  return out;
}

/** Saves the message with its first status event and announces it. */
async function finish(
  tx: TenantTx,
  data: Prisma.MessageUncheckedCreateInput,
  content?: Rendered,
): Promise<SendResult> {
  const saved = await tx.message.create({ data });
  const steps = Array.isArray(data.reasons)
    ? (data.reasons as Array<{ channel?: string; reason: string; detail?: string }>)
        .map((r) => [r.channel, r.reason, r.detail].filter(Boolean).join(": "))
        .join("; ")
    : "";
  const language = saved.languageFallbackFrom
    ? `language ${saved.locale} (wanted ${saved.languageFallbackFrom})`
    : saved.locale
      ? `language ${saved.locale}`
      : "";
  await tx.messageStatusEvent.create({
    data: {
      organizationId: saved.organizationId,
      messageId: saved.id,
      status: saved.status,
      detail:
        [saved.channel ? `channel ${saved.channel}` : "", language, steps]
          .filter(Boolean)
          .join("; ") || null,
      source: "hub",
      occurredAt: saved.createdAt,
    },
  });
  if (saved.organizationId && saved.recipientType === "CONTACT") {
    // Campaign and journey sends (BULK) are not pushed to the worker: the notify tick picks
    // them up after every other due message (lowest priority, ADR 0040).
    if (
      saved.status === "QUEUED" &&
      saved.priority !== "BULK" &&
      (!saved.hasSecret || saved.sealedContent)
    ) {
      await emitEvent(tx, {
        type: "message.queued",
        organizationId: saved.organizationId,
        payload: { messageId: saved.id },
        actor: {
          type: saved.createdByUserId ? "USER" : "SYSTEM",
          userId: saved.createdByUserId ?? undefined,
        },
        entity: { type: "message", id: saved.id },
      });
    }
    if (saved.status === "BLOCKED") {
      await emitEvent(tx, {
        type: "message.blocked",
        organizationId: saved.organizationId,
        payload: {
          messageId: saved.id,
          reasons: ((saved.reasons as Array<{ reason: string }>) ?? []).map((r) => r.reason),
        },
        actor: {
          type: saved.createdByUserId ? "USER" : "SYSTEM",
          userId: saved.createdByUserId ?? undefined,
        },
        entity: { type: "message", id: saved.id },
      });
    }
    if (
      saved.conversationId &&
      (saved.status === "QUEUED" || saved.status === "SCHEDULED") &&
      saved.bodyText
    ) {
      await tx.conversation.update({
        where: { id: saved.conversationId },
        data: { lastMessageAt: saved.createdAt, lastPreview: preview(saved.bodyText) },
      });
    }
  }
  return { message: saved, created: true, content: saved.hasSecret ? content : undefined };
}
