import type { Message, Prisma } from "@prisma/client";
import {
  consentChannelFor,
  insideSendingWindow,
  nextSendingTime,
  whatsappWindowOpen,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { checkEntitlement } from "../billing/entitlements.ts";
import { canContact, contactRules, type DndRegistry } from "../crm/consent.ts";
import { emitEvent } from "../outbox.ts";
import { hubSettings } from "./settings.ts";
import { applyMessageStatus } from "./status.ts";

/** A message stuck in SENDING longer than this (worker crashed) may be claimed again. */
export const SENDING_STALE_MS = 10 * 60_000;

/**
 * Takes a message for sending. Only one worker can win: the status changes to SENDING in a
 * single guarded UPDATE. Returns null if the message is not due, already taken or finished.
 */
export async function claimMessage(
  tx: TenantTx,
  messageId: string,
  now: Date,
): Promise<Message | null> {
  const staleBefore = new Date(Date.now() - SENDING_STALE_MS);
  const rows = await tx.$queryRaw<Array<{ id: string; previous: string }>>`
    UPDATE messages m SET status = 'SENDING', attempts = m.attempts + 1, updated_at = now()
      FROM (SELECT id, status::text AS previous FROM messages WHERE id = ${messageId}::uuid FOR UPDATE) old
     WHERE m.id = old.id
       AND m.direction = 'OUTBOUND'
       AND (
         (m.status IN ('QUEUED', 'SCHEDULED')
            AND coalesce(m.next_attempt_at, m.scheduled_for, m.created_at) <= ${now})
         OR (m.status = 'SENDING' AND m.updated_at < ${staleBefore})
       )
    RETURNING m.id, old.previous`;
  if (rows.length === 0) return null;
  const message = await tx.message.findUniqueOrThrow({ where: { id: messageId } });
  await tx.messageStatusEvent.create({
    data: {
      organizationId: message.organizationId,
      messageId,
      status: "SENDING",
      detail:
        rows[0]!.previous === "SENDING"
          ? `attempt ${message.attempts} (stale claim)`
          : `attempt ${message.attempts}`,
      source: "worker",
    },
  });
  return message;
}

export type SendCheck =
  | { action: "SEND"; address: string | null }
  | { action: "RESCHEDULE"; at: Date; reason: string }
  | { action: "BLOCK"; reason: string };

/**
 * The second permission check, made right before the provider is called: consent may have
 * been withdrawn, the number suppressed or the 24-hour window closed while the message waited.
 */
export async function checkBeforeSend(
  tx: TenantTx,
  message: Message,
  now: Date,
  options: { dnd?: DndRegistry } = {},
): Promise<SendCheck> {
  if (message.recipientType !== "CONTACT" || !message.contactId || !message.channel) {
    return { action: "SEND", address: message.toAddress };
  }
  const consentChannel = consentChannelFor(message.channel);
  if (!consentChannel || message.channel === "VOICE")
    return { action: "BLOCK", reason: "VOICE_NOT_AVAILABLE" };
  const purpose = message.purpose as "SERVICE" | "MARKETING";
  // Billing, again right before sending: a company restricted or suspended while a marketing or
  // campaign message waited does not send it (its cost is given back).
  if ((purpose === "MARKETING" || message.priority === "BULK") && message.organizationId) {
    const billing = await checkEntitlement(
      tx,
      message.organizationId,
      message.priority === "BULK" ? "MESSAGE_BULK" : "MESSAGE_MARKETING",
      { now, alreadyPaid: true },
    );
    if (!billing.allowed) return { action: "BLOCK", reason: `BILLING_${billing.reason}` };
  }
  const rules = await contactRules(tx);
  const decision = await canContact(tx, message.contactId, consentChannel, purpose, now, options);
  if (!decision.allowed) {
    if (decision.reason === "QUIET_HOURS" || decision.reason === "AVOID_DAY") {
      return { action: "RESCHEDULE", at: nextSendingTime(now, rules), reason: decision.reason };
    }
    return { action: "BLOCK", reason: decision.reason };
  }
  if (purpose === "SERVICE" && !insideSendingWindow(now, rules)) {
    const settings = await hubSettings(tx);
    if (!(message.priority === "URGENT" && settings.allowUrgentInQuietHours)) {
      return { action: "RESCHEDULE", at: nextSendingTime(now, rules), reason: "QUIET_HOURS" };
    }
  }
  if (message.channel === "WHATSAPP" && !message.waCategory) {
    // Sent as normal text: allowed only inside the 24-hour window.
    const conversation = message.conversationId
      ? await tx.conversation.findUnique({ where: { id: message.conversationId } })
      : null;
    if (!whatsappWindowOpen(conversation?.lastInboundAt, now))
      return { action: "BLOCK", reason: "WINDOW_CLOSED" };
  }
  return { action: "SEND", address: decision.address };
}

const actorOf = (m: Message) => ({
  type: m.createdByUserId ? ("USER" as const) : ("SYSTEM" as const),
  userId: m.createdByUserId ?? undefined,
});

export async function markBlocked(
  tx: TenantTx,
  message: Message,
  reason: string,
  source = "worker",
) {
  const reasons = [
    ...((message.reasons as unknown[]) ?? []),
    { channel: message.channel, reason, at: "send" },
  ];
  const r = await applyMessageStatus(tx, message, "BLOCKED", {
    source,
    detail: reason,
    data: { reasons: reasons as Prisma.InputJsonValue },
  });
  if (r.applied && message.organizationId && message.recipientType === "CONTACT") {
    await emitEvent(tx, {
      type: "message.blocked",
      organizationId: message.organizationId,
      payload: { messageId: message.id, reasons: [reason] },
      actor: actorOf(message),
      entity: { type: "message", id: message.id },
    });
  }
  return r;
}

export async function reschedule(tx: TenantTx, message: Message, at: Date, reason: string) {
  return applyMessageStatus(tx, message, "SCHEDULED", {
    source: "worker",
    detail: `${reason}: until ${at.toISOString()}`,
    data: { scheduledFor: at, nextAttemptAt: at },
  });
}

/**
 * The provider accepted the message. Records SENT with the provider's id, the timeline
 * activity (counted for the weekly marketing limit), cost and the usage event for billing.
 */
export async function markSent(
  tx: TenantTx,
  message: Message,
  input: { providerMessageId: string | null; at: Date; toAddress?: string | null },
) {
  const r = await applyMessageStatus(tx, message, "SENT", {
    source: "worker",
    at: input.at,
    data: {
      providerMessageId: input.providerMessageId,
      nextAttemptAt: null,
      ...(input.toAddress ? { toAddress: input.toAddress } : {}),
    },
  });
  if (!r.applied || !message.organizationId) return r;
  const orgId = message.organizationId;
  if (message.recipientType === "CONTACT" && message.contactId && message.channel) {
    const consentChannel = consentChannelFor(message.channel);
    await tx.activity.create({
      data: {
        organizationId: orgId,
        type: "MESSAGE_SENT",
        contactId: message.contactId,
        dealId: message.dealId,
        enquiryId: message.enquiryId,
        channel: consentChannel,
        purpose: message.purpose === "ACCOUNT" ? null : message.purpose,
        metadata: { messageId: message.id, templateKey: message.templateKey },
        actorUserId: message.createdByUserId,
        occurredAt: input.at,
      },
    });
    if (message.conversationId) {
      await tx.conversation.update({
        where: { id: message.conversationId },
        data: { lastMessageAt: input.at },
      });
    }
    await emitEvent(tx, {
      type: "message.sent",
      organizationId: orgId,
      payload: { messageId: message.id, channel: message.channel },
      actor: actorOf(message),
      entity: { type: "message", id: message.id },
    });
  }
  if (message.channel) {
    await emitEvent(tx, {
      type: "usage.message_sent",
      organizationId: orgId,
      payload: {
        messageId: message.id,
        channel: message.channel,
        costMinor: message.costEstimateMinor.toString(),
        currency: message.currency,
        month: input.at.toISOString().slice(0, 7),
      },
      actor: { type: "SYSTEM" },
      entity: { type: "message", id: message.id },
      idempotencyKey: `usage:${message.id}`,
    });
  }
  return r;
}

/**
 * The provider refused or could not be reached. With `retryAt` the message goes back to the
 * queue (attempts are counted); otherwise it is FAILED.
 */
export async function markFailed(
  tx: TenantTx,
  message: Message,
  input: { reason: string; retryAt?: Date | null },
) {
  if (input.retryAt) {
    return applyMessageStatus(tx, message, "QUEUED", {
      source: "worker",
      detail: `retry at ${input.retryAt.toISOString()}: ${input.reason}`,
      data: { nextAttemptAt: input.retryAt },
    });
  }
  const r = await applyMessageStatus(tx, message, "FAILED", {
    source: "worker",
    detail: input.reason,
  });
  if (
    r.applied &&
    message.organizationId &&
    message.channel &&
    message.recipientType === "CONTACT"
  ) {
    await emitEvent(tx, {
      type: "message.failed",
      organizationId: message.organizationId,
      payload: {
        messageId: message.id,
        channel: message.channel,
        reason: input.reason.slice(0, 200),
      },
      actor: actorOf(message),
      entity: { type: "message", id: message.id },
    });
  }
  return r;
}

/** Retry delays: 1, 5, 15, 60 minutes, then FAILED. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const;
export const nextRetryAt = (attempts: number, now: Date): Date | null => {
  const delay = RETRY_DELAYS_MS[attempts - 1];
  return delay === undefined ? null : new Date(now.getTime() + delay);
};
