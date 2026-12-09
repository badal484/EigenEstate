import type { Call, CallStatus, Prisma, VoiceSettings } from "@prisma/client";
import { CALL_FINAL_STATUSES } from "@eigen/shared";
import type { Db, TenantTx } from "../client.ts";
import { pickAssignee } from "../crm/assignment.ts";
import { createContact, findDuplicateContact } from "../crm/contacts.ts";
import { createEnquiry } from "../crm/enquiries.ts";
import { emitEvent, type EventActor } from "../outbox.ts";

/** Voice settings for the company; created with the defaults on first use. */
export async function getVoiceSettings(tx: TenantTx, orgId: string): Promise<VoiceSettings> {
  const found = await tx.voiceSettings.findUnique({ where: { organizationId: orgId } });
  if (found) return found;
  await tx.voiceSettings.createMany({ data: [{ organizationId: orgId }], skipDuplicates: true });
  return tx.voiceSettings.findUniqueOrThrow({ where: { organizationId: orgId } });
}

/**
 * The contact for a caller: matched by phone across the company, or created as a new
 * contact with source CALL plus an open enquiry (same rules as an incoming WhatsApp lead).
 */
export async function contactForCaller(
  tx: TenantTx,
  orgId: string,
  phone: string,
  actor: EventActor,
): Promise<{ contactId: string; enquiryId: string | null; created: boolean }> {
  const match = await findDuplicateContact(tx, [phone]);
  if (match) {
    let contactId = match.contactId;
    const c = await tx.contact.findUnique({ where: { id: contactId } });
    if (c?.mergedIntoId) contactId = c.mergedIntoId;
    const enquiry = await tx.enquiry.findFirst({
      where: { contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
      orderBy: { createdAt: "desc" },
    });
    return { contactId, enquiryId: enquiry?.id ?? null, created: false };
  }
  const organization = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
  const owner = await pickAssignee(tx, { locale: organization.defaultLocale });
  const contact = await createContact(
    tx,
    orgId,
    {
      name: phone,
      phones: [{ e164: phone, isPrimary: true }],
      preferredLocale: organization.defaultLocale,
      preferredLocaleSource: "DEFAULT",
      source: "CALL",
      sourceDetail: "AI voice advisor",
      ownerUserId: owner,
    },
    actor,
  );
  const enquiry = await createEnquiry(
    tx,
    orgId,
    {
      contactId: contact.id,
      purpose: "BUY_SELF_USE",
      purposeConfirmed: false,
      source: "CALL",
      sourceDetail: "AI voice advisor",
      ownerUserId: owner,
      channelPartnerFirmId: null,
      requirement: {},
      projectIds: [],
      listingIds: [],
    },
    actor,
  );
  return { contactId: contact.id, enquiryId: enquiry.id, created: true };
}

export const isFinalCallStatus = (s: CallStatus) =>
  (CALL_FINAL_STATUSES as readonly string[]).includes(s);

/** Appends a transcript line; returns its sequence number. */
export async function appendCallTurn(
  tx: TenantTx,
  call: Pick<Call, "id" | "organizationId" | "startedAt">,
  line: Omit<Prisma.CallTurnUncheckedCreateInput, "organizationId" | "callId" | "seq" | "atMs"> & {
    at?: Date;
  },
): Promise<number> {
  // Serialise per call so two lines never get the same number.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`call-turn:${call.id}`}))`;
  const last = await tx.callTurn.findFirst({
    where: { callId: call.id },
    orderBy: { seq: "desc" },
    select: { seq: true },
  });
  const seq = (last?.seq ?? 0) + 1;
  const { at, ...rest } = line;
  await tx.callTurn.create({
    data: {
      ...rest,
      organizationId: call.organizationId,
      callId: call.id,
      seq,
      atMs: Math.max(0, (at ?? new Date()).getTime() - call.startedAt.getTime()),
    },
  });
  return seq;
}

/**
 * Ends a call once: final status, end time, duration; erases the sealed placeholder values;
 * announces call.ended (the worker then does the after-call work). Calling it again for an
 * ended call changes nothing.
 */
export async function endCall(
  tx: TenantTx,
  callId: string,
  status: CallStatus,
  options: { at?: Date; failureReason?: string | null; actor?: EventActor } = {},
): Promise<Call | null> {
  const at = options.at ?? new Date();
  const call = await tx.call.findUnique({ where: { id: callId } });
  if (!call || call.endedAt) return null;
  const from = call.answeredAt ?? call.startedAt;
  const updated = await tx.call.updateMany({
    where: { id: callId, endedAt: null },
    data: {
      status,
      endedAt: at,
      durationSeconds: Math.max(0, Math.round((at.getTime() - from.getTime()) / 1000)),
      sealedVault: null,
      failureReason: options.failureReason ?? call.failureReason,
      recordingState: call.recordingState === "RECORDING" ? "OFF" : call.recordingState,
    },
  });
  if (updated.count !== 1) return null;
  if (call.advisorSessionId) {
    await tx.advisorSession.updateMany({
      where: { id: call.advisorSessionId, status: { not: "HUMAN" } },
      data: { status: "CLOSED" },
    });
  }
  await emitEvent(tx, {
    type: "call.ended",
    organizationId: call.organizationId,
    payload: { callId, status },
    actor: options.actor ?? { type: "SYSTEM", label: "voice" },
  });
  return tx.call.findUniqueOrThrow({ where: { id: callId } });
}

/** Total cost of a call in paise. */
export const callCostMinor = (
  c: Pick<Call, "telephonyMinor" | "sttMinor" | "ttsMinor" | "modelMinor">,
) => c.telephonyMinor + c.sttMinor + c.ttsMinor + c.modelMinor;

type CallRef = { organization_id: string; call_id: string };

/** Ended calls whose after-call work has not run (ids only, across companies). */
export function voiceAfterCallDue(db: Db, limit = 20) {
  return db.prisma.$queryRaw<
    CallRef[]
  >`SELECT organization_id, call_id FROM voice_after_call_due(${limit}::int)`;
}
/** Calls still open with no change for this many minutes (the agent or network dropped). */
export function voiceStaleCalls(db: Db, minutes: number, limit = 50) {
  return db.prisma.$queryRaw<
    CallRef[]
  >`SELECT organization_id, call_id FROM voice_stale_calls(${minutes}::int, ${limit}::int)`;
}
/** Calls still ringing, never answered, started more than this many minutes ago. */
export function voiceUnansweredCalls(db: Db, minutes: number, limit = 50) {
  return db.prisma.$queryRaw<
    CallRef[]
  >`SELECT organization_id, call_id FROM voice_unanswered_calls(${minutes}::int, ${limit}::int)`;
}
/** Recordings past their retention date. */
export function voiceRecordingsDue(db: Db, limit = 50) {
  return db.prisma.$queryRaw<
    CallRef[]
  >`SELECT organization_id, call_id FROM voice_recordings_due(${limit}::int)`;
}
/** Nightly reconciliation: after-call work missing, recordings kept too long. */
export function voiceReconciliationReport(db: Db, limit = 50) {
  return db.prisma.$queryRaw<Array<CallRef & { problem: string }>>`
    SELECT organization_id, call_id, problem FROM voice_reconciliation_report(${limit}::int)`;
}
