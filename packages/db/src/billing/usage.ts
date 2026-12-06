import { type Allowances, BILLING_METERS, type BillingMeter, usageLevel } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, SYSTEM_ACTOR } from "../outbox.ts";
import { clearEntitlementCache } from "./cache.ts";

/** "YYYY-MM" of an instant in India time. */
export function usagePeriod(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function usageForPeriod(
  tx: TenantTx,
  orgId: string,
  period: string,
): Promise<Record<BillingMeter, number>> {
  const rows = await tx.usageRecord.groupBy({
    by: ["meter"],
    where: { organizationId: orgId, period },
    _sum: { quantity: true },
  });
  const out = Object.fromEntries(BILLING_METERS.map((m) => [m, 0])) as Record<BillingMeter, number>;
  for (const r of rows) out[r.meter] = r._sum.quantity ?? 0;
  return out;
}

/**
 * Records one usage event (idempotent by its source event id and meter). When a meter reaches
 * 80% or 100% of the plan's allowance this month, `usage.limit_reached` is announced once.
 */
export async function recordUsage(
  tx: TenantTx,
  input: {
    orgId: string;
    meter: BillingMeter;
    quantity: number;
    costMinor?: bigint;
    sourceEventId: string;
    occurredAt: Date;
    allowances: Allowances;
  },
): Promise<boolean> {
  const period = usagePeriod(input.occurredAt);
  const created = await tx.usageRecord.createMany({
    data: {
      organizationId: input.orgId,
      meter: input.meter,
      quantity: Math.max(0, Math.round(input.quantity)),
      costMinor: input.costMinor ?? 0n,
      period,
      sourceEventId: input.sourceEventId,
      occurredAt: input.occurredAt,
    },
    skipDuplicates: true,
  });
  if (created.count === 0) return false;
  const used = (await usageForPeriod(tx, input.orgId, period))[input.meter];
  const level = usageLevel(used, input.allowances[input.meter]);
  if (level > 0) {
    await emitEvent(tx, {
      type: "usage.limit_reached",
      organizationId: input.orgId,
      payload: { meter: input.meter, level: level as 80 | 100, period },
      actor: SYSTEM_ACTOR,
      entity: { type: "usage", id: null },
      idempotencyKey: `usage.limit:${input.orgId}:${period}:${input.meter}:${level}`,
    });
    clearEntitlementCache(input.orgId);
  }
  return true;
}
