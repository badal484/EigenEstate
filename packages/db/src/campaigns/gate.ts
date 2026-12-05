import {
  checkWindow,
  effectiveCallWindow,
  nextAllowedTime,
  type EffectiveWindow,
  type WindowVerdict,
} from "@eigen/shared";
import type { OutboundSettings } from "@prisma/client";
import type { TenantTx } from "../client.ts";
import { companyNowFor } from "../notify/settings.ts";

/**
 * The outbound gate for campaigns and journeys (Prompt 7). Checked right before every send
 * and dial, after the scheduler and the dialler already checked: the platform emergency stop,
 * the company's "stop all outbound" switch and (for calls and campaign messages) the calling
 * window from the stricter of the company setting and the law, in India time, on the server
 * clock. Anything unclear stops the send ("fail closed").
 */

export async function outboundSettings(tx: TenantTx, orgId: string): Promise<OutboundSettings> {
  const row = await tx.outboundSettings.findUnique({ where: { organizationId: orgId } });
  if (row) return row;
  await tx.outboundSettings.createMany({ data: [{ organizationId: orgId }], skipDuplicates: true });
  return tx.outboundSettings.findUniqueOrThrow({ where: { organizationId: orgId } });
}

export async function companyWindow(tx: TenantTx, orgId: string): Promise<EffectiveWindow> {
  const s = await outboundSettings(tx, orgId);
  const holidays = await tx.companyHoliday.findMany({ select: { date: true } });
  return effectiveCallWindow({
    startMinute: s.callStartMinute,
    endMinute: s.callEndMinute,
    days: s.callDays,
    holidays: holidays.map((h) => h.date.toISOString().slice(0, 10)),
  });
}

export async function emergencyStopOn(tx: TenantTx): Promise<boolean> {
  try {
    const rows = await tx.$queryRaw<{ stop: boolean }[]>`SELECT outbound_emergency_stop() AS stop`;
    return rows[0]?.stop !== false;
  } catch {
    return true; // cannot tell: stopped
  }
}

export type GateResult =
  | { open: true; now: Date }
  | { open: false; now: Date; reason: "EMERGENCY_STOP" | "STOP_ALL" | WindowReason };
type WindowReason = Extract<WindowVerdict, { allowed: false }>["reason"];

/**
 * May a campaign or journey message or call go out now? `kind` CALL and campaign messages
 * also need the calling window; journey messages follow the hub's own quiet hours.
 */
export async function outboundGate(
  tx: TenantTx,
  orgId: string,
  options: {
    window: boolean;
    extraDays?: readonly number[];
    base?: Date;
    /** The company's window, already loaded for this batch (the switches are always read fresh). */
    loadedWindow?: EffectiveWindow;
  },
): Promise<GateResult> {
  const now = await companyNowFor(tx, options.base);
  if (await emergencyStopOn(tx)) return { open: false, now, reason: "EMERGENCY_STOP" };
  const s = await outboundSettings(tx, orgId);
  if (s.stopAll) return { open: false, now, reason: "STOP_ALL" };
  if (options.window) {
    const w = options.loadedWindow ?? (await companyWindow(tx, orgId));
    const days = options.extraDays ? w.days.filter((d) => options.extraDays!.includes(d)) : w.days;
    const verdict = checkWindow(now, { ...w, days });
    if (!verdict.allowed) return { open: false, now, reason: verdict.reason };
  }
  return { open: true, now };
}

export type BulkVerdict =
  | { action: "SEND" }
  | { action: "CANCEL"; reason: string }
  | { action: "RESCHEDULE"; at: Date; reason: string };

/**
 * The last check before a campaign or journey message (hub priority BULK) goes to a provider:
 * the emergency stop and "stop all outbound" cancel it; a campaign that was stopped cancels
 * it; a paused campaign holds it; a campaign message outside the calling window waits for the
 * next allowed time. Anything unclear cancels it (fail closed).
 */
export async function bulkSendVerdict(
  tx: TenantTx,
  orgId: string,
  messageId: string,
): Promise<BulkVerdict> {
  try {
    const touch = await tx.outboundTouch.findFirst({ where: { messageId } });
    const campaign = touch?.campaignId
      ? await tx.campaign.findUnique({ where: { id: touch.campaignId } })
      : null;
    if (touch?.campaignId && !campaign) return { action: "CANCEL", reason: "CAMPAIGN_GONE" };
    if (campaign?.status === "STOPPED") return { action: "CANCEL", reason: "CAMPAIGN_STOPPED" };
    const gate = await outboundGate(tx, orgId, {
      window: Boolean(campaign),
      extraDays: campaign?.allowedDays,
    });
    if (!gate.open) {
      if (gate.reason === "EMERGENCY_STOP" || gate.reason === "STOP_ALL") {
        return { action: "CANCEL", reason: gate.reason };
      }
      const w = await companyWindow(tx, orgId);
      const days = campaign ? w.days.filter((d) => campaign.allowedDays.includes(d)) : w.days;
      const at = nextAllowedTime(gate.now, { ...w, days });
      return at
        ? { action: "RESCHEDULE", at, reason: gate.reason }
        : { action: "CANCEL", reason: gate.reason };
    }
    if (campaign?.status === "PAUSED") {
      return {
        action: "RESCHEDULE",
        at: new Date(gate.now.getTime() + 15 * 60_000),
        reason: "CAMPAIGN_PAUSED",
      };
    }
    return { action: "SEND" };
  } catch {
    return { action: "CANCEL", reason: "GATE_UNAVAILABLE" };
  }
}
