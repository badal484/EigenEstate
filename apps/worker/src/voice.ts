import { type AdvisorEngine, judgeCall, runAfterCall, type VoiceRooms } from "@eigen/agent";
import {
  canContact,
  checkEntitlement,
  emitEvent,
  endCall,
  getVoiceSettings,
  NOT_DIALLED,
  notifyUser,
  outboundCallBrief,
  outboundGate,
  type Db,
  voiceAfterCallDue,
  voiceRecordingsDue,
  voiceStaleCalls,
  voiceUnansweredCalls,
} from "@eigen/db";
import { purposeForCall, seriesFits } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import type { EventHandler } from "./handlers/types.ts";

export interface VoiceWorkerDeps {
  engine: AdvisorEngine;
  rooms: VoiceRooms;
  /** Deletes a stored file; null when file storage is not configured. */
  removeFile: ((key: string) => Promise<void>) | null;
  logger: Logger;
}

const SYSTEM = { type: "SYSTEM" as const, label: "voice worker" };
/** A call with no change for this long is over (calls last at most 60 minutes). */
export const STALE_CALL_MINUTES = 70;
/**
 * How long a call may ring before we give up. The clock starts when we dial, and Indian
 * networks take several seconds before the phone even rings: at 30 seconds people answered
 * just as we cancelled, and heard the call drop.
 */
export const RING_TIMEOUT_SECONDS = 45;
/**
 * A call nobody answered: we stop ringing after RING_TIMEOUT_SECONDS, so one still RINGING
 * after this long ended as no answer, even if that report never came.
 */
export const UNANSWERED_CALL_MINUTES = 2;

/** Plivo reports cost in the account's currency (rupees for Indian accounts): "0.12500" → 13 paise. */
export function rupeesToPaise(value: string | undefined): bigint | null {
  if (!value || !/^\d+(\.\d+)?$/.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  const paise = BigInt(whole!) * 100n + BigInt((frac + "00").slice(0, 2));
  // Round half up on the third decimal.
  return frac.length > 2 && Number(frac[2]) >= 5 ? paise + 1n : paise;
}

const PLIVO_FINAL: Record<string, "COMPLETED" | "NO_ANSWER" | "BUSY" | "FAILED"> = {
  completed: "COMPLETED",
  "no-answer": "NO_ANSWER",
  busy: "BUSY",
  failed: "FAILED",
  cancel: "NO_ANSWER",
  timeout: "NO_ANSWER",
};

/** Voice event handlers (each idempotent). */
export function createVoiceHandlers(deps: VoiceWorkerDeps): EventHandler[] {
  /**
   * "Call with AI": dials once. The call is claimed first (a retry finds it claimed), and the
   * contact permission and number series are checked again right before dialling.
   */
  const dial: EventHandler<"call.requested"> = {
    name: "voice.dial",
    eventType: "call.requested",
    async handle({ tx, event, payload, logger }) {
      const orgId = event.organizationId!;
      const call = await tx.call.findUnique({ where: { id: payload.callId } });
      if (!call || call.endedAt || call.providerCallId || call.direction !== "OUTBOUND") return;
      const claimed = await tx.call.updateMany({
        where: { id: call.id, providerCallId: null },
        data: { providerCallId: `dialling:${call.id}` },
      });
      if (!claimed.count) return;
      const fail = async (reason: string) => {
        await endCall(tx, call.id, "FAILED", { failureReason: reason, actor: SYSTEM });
        if (call.requestedByUserId) {
          const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
          const user = await tx.user.findUnique({ where: { id: call.requestedByUserId } });
          await notifyUser(tx, {
            organizationId: orgId,
            userId: call.requestedByUserId,
            kind: "SYSTEM_ALERT",
            title: user?.locale === "hi" ? "AI कॉल नहीं हो सकी" : "The AI call could not be made",
            body: reason,
            link: `/voice/calls/${call.id}`,
            dedupeKey: `voice-dial-failed:${call.id}`,
            locale: user?.locale ?? "en",
            companyName: org.name,
          });
        }
      };
      if (!call.contactId) return fail("NO_CONTACT");
      // Right before dialling (the THIRD window check for campaign and journey calls): the
      // platform emergency stop, the company's "stop all outbound" switch and, for automated
      // calls, the calling window on the server clock. Closed: not dialled, nothing is said.
      const brief = await outboundCallBrief(tx, call.id);
      const gate = await outboundGate(tx, orgId, {
        window: Boolean(brief),
        extraDays: brief?.allowedDays ?? undefined,
      });
      if (!gate.open) return fail(`${NOT_DIALLED}:${gate.reason}`);
      // Billing (the entitlements service): new AI calls stop when the account is restricted,
      // the plan has no voice, the minutes are used up or the wallet is empty.
      const billing = await checkEntitlement(tx, orgId, "AI_OUTBOUND_CALL", { now: gate.now });
      if (!billing.allowed) return fail(`${NOT_DIALLED}:BILLING_${billing.reason}`);
      const purpose = call.purpose ?? "SERVICE";
      const decision = await canContact(tx, call.contactId, "CALL", purpose, gate.now);
      if (!decision.allowed || !decision.address) return fail(`BLOCKED:${decision.reason}`);
      const number = call.phoneNumberId
        ? await tx.phoneNumber.findUnique({ where: { id: call.phoneNumberId } })
        : null;
      const numberPurpose = purposeForCall(purpose);
      // A test number never goes out on the real phone network: no fallback to another number.
      if (
        !number ||
        number.status !== "ACTIVE" ||
        number.purpose !== numberPurpose ||
        (number.provider === "FAKE" && deps.rooms.dialsRealPhones)
      ) {
        return fail("NO_CALLING_NUMBER");
      }
      if (!seriesFits(numberPurpose, number.series)) return fail("NUMBER_SERIES_MISMATCH");
      if (!number.a2pDeclaredAt) return fail("A2P_NOT_DECLARED");
      if (!deps.rooms.configured) return fail("VOICE_NOT_CONFIGURED");
      // The agent hangs up at once when the voice advisor is off: do not ring the person.
      const advisor = await tx.advisorSettings.findUnique({
        where: { organizationId: orgId },
        select: { voiceMode: true },
      });
      if ((advisor?.voiceMode ?? "OFF") === "OFF" && !call.testMode) {
        return fail(`${NOT_DIALLED}:VOICE_OFF`);
      }
      const settings = await getVoiceSettings(tx, orgId);
      try {
        await deps.rooms.startRoom({
          room: call.roomName,
          callId: call.id,
          maxMinutes: settings.maxCallMinutes,
        });
        const dialled = await deps.rooms.dialOut({
          room: call.roomName,
          to: decision.address,
          from: number.e164,
          identity: `caller-${call.id}`,
          ringingTimeoutSeconds: RING_TIMEOUT_SECONDS,
          maxCallSeconds: settings.maxCallMinutes * 60 + 60,
        });
        await tx.call.update({
          where: { id: call.id },
          data: {
            providerCallId: dialled.sipCallId ?? `sip:${call.id}`,
            toNumber: decision.address,
          },
        });
      } catch (err) {
        logger.warn({ err, callId: call.id }, "voice: dialling failed");
        await deps.rooms.closeRoom(call.roomName).catch(() => undefined);
        await fail("DIAL_FAILED");
      }
    },
  };

  /** LiveKit and Plivo webhooks: end dropped calls, record telephony cost. */
  const webhook: EventHandler<"call.webhook_received"> = {
    name: "voice.webhook",
    eventType: "call.webhook_received",
    async handle({ tx, payload }) {
      const row = await tx.callWebhookEvent.findUnique({ where: { id: payload.webhookId } });
      if (!row || row.status !== "RECEIVED") return;
      const call = row.callId ? await tx.call.findUnique({ where: { id: row.callId } }) : null;
      const body = row.payload as Record<string, unknown>;
      if (call && row.source === "LIVEKIT") {
        const kind = String(body.participantKind ?? "");
        const callerLeft =
          body.event === "participant_left" &&
          (kind === "3" ||
            kind === "SIP" ||
            String(body.participantIdentity ?? "").startsWith("caller-"));
        if ((callerLeft || body.event === "room_finished") && !call.endedAt) {
          // The caller hung up or the room closed before the agent reported the end. After a
          // warm transfer the agent leaves without reporting: the call ends as TRANSFERRED.
          const connected = (call.handover as { result?: string } | null)?.result === "CONNECTED";
          const status = connected ? "TRANSFERRED" : call.answeredAt ? "COMPLETED" : "NO_ANSWER";
          await endCall(tx, call.id, status, {
            failureReason: call.answeredAt ? null : "NOT_ANSWERED",
            actor: SYSTEM,
          });
        }
      }
      if (call && row.source === "PLIVO") {
        const cost = rupeesToPaise(String(body.TotalCost ?? ""));
        if (cost !== null) {
          await tx.call.update({ where: { id: call.id }, data: { telephonyMinor: cost } });
        }
        const final = PLIVO_FINAL[String(body.CallStatus ?? "").toLowerCase()];
        if (final && !call.endedAt) {
          await endCall(
            tx,
            call.id,
            call.answeredAt && final === "COMPLETED" ? "COMPLETED" : final,
            {
              actor: SYSTEM,
            },
          );
        }
      }
      await tx.callWebhookEvent.update({
        where: { id: row.id },
        data: { status: "PROCESSED", processedAt: new Date() },
      });
    },
  };

  return [dial, webhook] as EventHandler[];
}

/**
 * One pass of the voice worker: ends calls that went silent (network or agent dropped), runs
 * the after-call work for ended calls, and deletes recordings past their retention date.
 */
export async function runVoiceTick(
  deps: VoiceWorkerDeps,
): Promise<{ stale: number; afterCall: number; recordingsDeleted: number }> {
  const db: Db = deps.engine.db;
  let stale = 0;
  for (const r of await voiceUnansweredCalls(db, UNANSWERED_CALL_MINUTES)) {
    const ended = await db.withOrg(r.organization_id, (tx) =>
      endCall(tx, r.call_id, "NO_ANSWER", { failureReason: "RING_TIMEOUT", actor: SYSTEM }),
    );
    if (ended) {
      stale += 1;
      await deps.rooms.closeRoom(ended.roomName).catch(() => undefined);
    }
  }
  for (const r of await voiceStaleCalls(db, STALE_CALL_MINUTES)) {
    const ended = await db.withOrg(r.organization_id, async (tx) => {
      const call = await tx.call.findUniqueOrThrow({ where: { id: r.call_id } });
      return endCall(tx, r.call_id, call.answeredAt ? "COMPLETED" : "FAILED", {
        failureReason: "STALE",
        actor: SYSTEM,
      });
    });
    if (ended) {
      stale += 1;
      await deps.rooms.closeRoom(ended.roomName).catch(() => undefined);
    }
  }
  let afterCall = 0;
  for (const r of await voiceAfterCallDue(db, 10)) {
    try {
      if ((await runAfterCall(deps.engine, r.organization_id, r.call_id)) !== "DONE") continue;
      afterCall += 1;
    } catch (err) {
      deps.logger.error({ err, callId: r.call_id }, "voice: after-call work failed");
      continue;
    }
    // The call judge (ADR 0087): once, after the record. A failure only loses the review.
    try {
      await judgeCall(deps.engine, r.organization_id, r.call_id);
    } catch (err) {
      deps.logger.warn({ err, callId: r.call_id }, "voice: call judge failed");
    }
  }
  let recordingsDeleted = 0;
  for (const r of await voiceRecordingsDue(db, 20)) {
    const key = await db.withOrg(r.organization_id, async (tx) => {
      const call = await tx.call.findUniqueOrThrow({ where: { id: r.call_id } });
      return call.recordingKey;
    });
    if (!key) continue;
    if (deps.removeFile) {
      try {
        await deps.removeFile(key);
      } catch (err) {
        deps.logger.error({ err, callId: r.call_id }, "voice: recording could not be deleted");
        continue;
      }
    }
    await db.withOrg(r.organization_id, async (tx) => {
      const done = await tx.call.updateMany({
        where: { id: r.call_id, recordingKey: key },
        data: { recordingKey: null, recordingState: "DELETED", recordingDeleteAt: null },
      });
      if (done.count) {
        await emitEvent(tx, {
          type: "call.recording_deleted",
          organizationId: r.organization_id,
          payload: { callId: r.call_id },
          actor: SYSTEM,
        });
      }
    });
    recordingsDeleted += 1;
  }
  return { stale, afterCall, recordingsDeleted };
}
