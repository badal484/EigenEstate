import { type Db, emitEvent, type EventActor, type TenantTx } from "@eigen/db";
import { maskOutgoing } from "../guardrails/mask.ts";
import type { AdvisorChannel } from "../tools/types.ts";
import { channelMode, loadSettings } from "./turn.ts";

const ACTOR: EventActor = { type: "AI_ADVISOR", label: "AI advisor" };

async function started(tx: TenantTx, orgId: string, sessionId: string, channel: AdvisorChannel) {
  await emitEvent(tx, {
    type: "advisor.session_started",
    organizationId: orgId,
    payload: { sessionId, channel },
    actor: ACTOR,
    entity: { type: "advisor_session", id: sessionId },
  });
}

/**
 * The advisor session of a WhatsApp conversation (one per conversation). The customer's
 * number is matched to the contact by the hub, so the customer counts as verified.
 */
export async function ensureWhatsAppSession(
  tx: TenantTx,
  input: { orgId: string; conversationId: string; contactId: string; now?: Date },
) {
  const existing = await tx.advisorSession.findUnique({
    where: { conversationId: input.conversationId },
  });
  if (existing) return existing;
  await tx.advisorSession.createMany({
    data: [
      {
        organizationId: input.orgId,
        channel: "WHATSAPP",
        conversationId: input.conversationId,
        contactId: input.contactId,
        verifiedAt: input.now ?? new Date(),
        verifiedBy: "WHATSAPP_NUMBER",
      },
    ],
    skipDuplicates: true,
  });
  const session = await tx.advisorSession.findUniqueOrThrow({
    where: { conversationId: input.conversationId },
  });
  await started(tx, input.orgId, session.id, "WHATSAPP");
  return session;
}

/** A web chat or playground session. */
export async function createChatSession(
  tx: TenantTx,
  input: {
    orgId: string;
    channel: "WEB_CHAT" | "PLAYGROUND";
    widgetSessionId?: string | null;
    contactId?: string | null;
    testerUserId?: string | null;
    locale?: string | null;
  },
) {
  const session = await tx.advisorSession.create({
    data: {
      organizationId: input.orgId,
      channel: input.channel,
      widgetSessionId: input.widgetSessionId ?? null,
      contactId: input.contactId ?? null,
      testerUserId: input.testerUserId ?? null,
      locale: input.locale ?? null,
      // A playground test contact counts as verified so every tool can be tried.
      verifiedAt: input.channel === "PLAYGROUND" && input.contactId ? new Date() : null,
      verifiedBy: input.channel === "PLAYGROUND" && input.contactId ? "PLAYGROUND" : null,
    },
  });
  await started(tx, input.orgId, session.id, input.channel);
  return session;
}

/** Stores a customer message (sensitive numbers masked) and returns its id. */
export async function recordCustomerMessage(
  tx: TenantTx,
  input: {
    orgId: string;
    sessionId: string;
    text: string;
    hubMessageId?: string | null;
    media?: { key: string; type: string; name: string } | null;
    at?: Date;
  },
) {
  const message = await tx.advisorMessage.create({
    data: {
      organizationId: input.orgId,
      sessionId: input.sessionId,
      role: "CUSTOMER",
      text: maskOutgoing(input.text).slice(0, 4000),
      hubMessageId: input.hubMessageId ?? null,
      mediaKey: input.media?.key ?? null,
      mediaType: input.media?.type ?? null,
      mediaName: input.media?.name ?? null,
      createdAt: input.at,
    },
  });
  await tx.advisorSession.update({
    where: { id: input.sessionId },
    data: { lastCustomerAt: input.at ?? new Date() },
  });
  return message;
}

/**
 * A WhatsApp message arrived (worker handler for message.received). When the company turned
 * the advisor on for WhatsApp, the message joins the advisor transcript and, unless a person
 * owns the conversation, an AI turn is queued (one per message: safe to run twice).
 */
export async function queueWhatsAppTurn(
  tx: TenantTx,
  input: { orgId: string; messageId: string; conversationId: string; contactId: string },
): Promise<{ queued: boolean; reason: string }> {
  const settings = await loadSettings(tx, input.orgId);
  if (channelMode(settings, "WHATSAPP") === "OFF") return { queued: false, reason: "OFF" };
  const hub = await tx.message.findUnique({ where: { id: input.messageId } });
  if (!hub || hub.channel !== "WHATSAPP" || hub.direction !== "INBOUND") {
    return { queued: false, reason: "NOT_WHATSAPP" };
  }
  const session = await ensureWhatsAppSession(tx, {
    orgId: input.orgId,
    conversationId: input.conversationId,
    contactId: input.contactId,
  });
  const already = await tx.advisorMessage.findFirst({
    where: { sessionId: session.id, hubMessageId: hub.id, role: "CUSTOMER" },
  });
  if (already) return { queued: false, reason: "DUPLICATE" };
  const customer = await recordCustomerMessage(tx, {
    orgId: input.orgId,
    sessionId: session.id,
    text: hub.bodyText ?? (hub.mediaKey ? "[attachment]" : ""),
    hubMessageId: hub.id,
    media: hub.mediaKey
      ? { key: hub.mediaKey, type: hub.mediaType ?? "", name: "attachment" }
      : null,
    at: hub.createdAt,
  });
  if (session.status !== "AI_ACTIVE") return { queued: false, reason: "HUMAN" };
  await tx.advisorTurn.createMany({
    data: [{ organizationId: input.orgId, sessionId: session.id, customerMessageId: customer.id }],
    skipDuplicates: true,
  });
  return { queued: true, reason: "QUEUED" };
}

/** Turns waiting to run, across companies (narrow SECURITY DEFINER function). */
export async function pendingTurns(db: Db, limit = 10) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; turn_id: string }>>`
    SELECT organization_id, turn_id FROM advisor_pending_turns(${limit}::int)`;
}

/** The raw text a queued turn answers (from the hub message: it is never copied unmasked). */
export async function turnInput(db: Db, orgId: string, turnId: string) {
  return db.withOrg(orgId, async (tx) => {
    const turn = await tx.advisorTurn.findUnique({ where: { id: turnId } });
    if (!turn) return null;
    const message = await tx.advisorMessage.findUnique({ where: { id: turn.customerMessageId } });
    if (!message) return null;
    const hub = message.hubMessageId
      ? await tx.message.findUnique({ where: { id: message.hubMessageId } })
      : null;
    return {
      orgId,
      sessionId: turn.sessionId,
      customerMessageId: message.id,
      rawText: hub?.bodyText ?? message.text,
    };
  });
}

/** A person gives the conversation back to the AI. */
export async function giveBackToAi(
  tx: TenantTx,
  input: { orgId: string; sessionId: string; userId: string },
) {
  const updated = await tx.advisorSession.updateMany({
    where: { id: input.sessionId, status: "HUMAN" },
    data: { status: "AI_ACTIVE", humanUserId: null, unsureStreak: 0, abuseWarnings: 0 },
  });
  if (updated.count === 1) {
    await emitEvent(tx, {
      type: "advisor.handed_back",
      organizationId: input.orgId,
      payload: { sessionId: input.sessionId, byUserId: input.userId },
      actor: { type: "USER", userId: input.userId },
      entity: { type: "advisor_session", id: input.sessionId },
    });
  }
  return updated.count === 1;
}

/** A person takes over: the AI stays silent from now on. */
export async function takeOver(
  tx: TenantTx,
  input: { orgId: string; sessionId: string; userId: string },
) {
  const updated = await tx.advisorSession.updateMany({
    where: { id: input.sessionId, status: "AI_ACTIVE" },
    data: {
      status: "HUMAN",
      humanUserId: input.userId,
      handoverReason: "TAKEN_OVER",
      handedOverAt: new Date(),
    },
  });
  if (updated.count === 1) {
    await emitEvent(tx, {
      type: "advisor.handover",
      organizationId: input.orgId,
      payload: { sessionId: input.sessionId, toUserId: input.userId, reason: "TAKEN_OVER" },
      actor: { type: "USER", userId: input.userId },
      entity: { type: "advisor_session", id: input.sessionId },
    });
  }
  return updated.count === 1;
}

/** Advisor problems for the nightly reconciliation (ids only, across companies). */
export async function advisorReconciliationReport(db: Db, limit = 50) {
  return db.prisma.$queryRaw<Array<{ check: string; organization_id: string; entity_id: string }>>`
    SELECT "check", organization_id, entity_id FROM advisor_reconciliation_report(${limit}::int)`;
}
