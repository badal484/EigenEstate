import type { BillingPlan, Prisma } from "@prisma/client";
import type { Db } from "../client.ts";

/**
 * Platform staff (Eigen Estate) billing tools. Cross-company reads and writes go through narrow,
 * audited database functions; plan versions are written under the staff RLS policy.
 * Call with the staff member's user context (db.withUser).
 */
type Tx = Parameters<Parameters<Db["withUser"]>[1]>[0];

export interface PlatformBillingRow {
  organizationId: string;
  name: string;
  planCode: string;
  planVersion: number;
  status: string;
  unpaidCount: number;
  unpaidMinor: bigint;
  walletMinor: bigint;
  /** { "<locale>": "<name>" } */
  planName: Record<string, string>;
  trialEndsAt: Date | null;
}

export async function platformBillingAccounts(
  tx: Tx,
  input: { limit: number; offset: number },
): Promise<{ items: PlatformBillingRow[]; total: number }> {
  const rows = await tx.$queryRaw<
    Array<{
      organization_id: string;
      name: string;
      plan_code: string;
      plan_version: number;
      status: string;
      unpaid_count: bigint;
      unpaid_minor: bigint;
      wallet_minor: bigint;
      total: bigint;
      plan_name: Record<string, string>;
      trial_ends_at: Date | null;
    }>
  >`SELECT * FROM billing_platform_accounts(${input.limit}::int, ${input.offset}::int)`;
  return {
    items: rows.map((r) => ({
      organizationId: r.organization_id,
      name: r.name,
      planCode: r.plan_code,
      planVersion: r.plan_version,
      status: r.status,
      unpaidCount: Number(r.unpaid_count),
      unpaidMinor: r.unpaid_minor,
      walletMinor: r.wallet_minor,
      planName: r.plan_name,
      trialEndsAt: r.trial_ends_at,
    })),
    total: Number(rows[0]?.total ?? 0),
  };
}

export async function platformCreditWallet(
  tx: Tx,
  input: { organizationId: string; amountMinor: bigint; reason: string },
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT billing_staff_credit(${input.organizationId}::uuid, ${input.amountMinor}::bigint, ${input.reason}) AS id`;
  return rows[0]!.id;
}

export async function platformSetBillingSuspended(
  tx: Tx,
  input: { organizationId: string; suspended: boolean; reason: string | null },
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ changed: boolean }>>`
    SELECT billing_staff_set_suspended(${input.organizationId}::uuid, ${input.suspended}, ${input.reason}) AS changed`;
  return rows[0]?.changed ?? false;
}

export async function platformRecordPayment(
  tx: Tx,
  input: {
    organizationId: string;
    invoiceId: string;
    amountMinor: bigint;
    tdsMinor: bigint;
    reference: string;
  },
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT billing_staff_record_payment(${input.organizationId}::uuid, ${input.invoiceId}::uuid,
      ${input.amountMinor}::bigint, ${input.tdsMinor}::bigint, ${input.reference}) AS id`;
  return rows[0]!.id;
}

export interface PlanInput {
  code: string;
  name: Record<string, string>;
  monthlyPriceMinor: bigint;
  yearlyPriceMinor: bigint;
  includedSeats: number;
  extraSeatMinor: bigint;
  includedNumbers: number;
  extraNumberMinor: bigint;
  allowances: Record<string, number>;
  overageRates: Record<string, number>;
  features: Record<string, boolean>;
  trialDays: number;
  isPublic: boolean;
  sortOrder: number;
}

/**
 * Saves a plan as a NEW version (companies on older versions keep theirs until they change
 * plan). The previous version stops being offered.
 */
export async function platformSavePlan(tx: Tx, input: PlanInput): Promise<BillingPlan> {
  await tx.$executeRaw`SELECT billing_staff_audit('platform.billing.plan_saved', NULL,
    ${JSON.stringify({ code: input.code })}::jsonb)`;
  const latest = await tx.billingPlan.findFirst({
    where: { code: input.code },
    orderBy: { version: "desc" },
  });
  if (latest) {
    await tx.billingPlan.updateMany({ where: { code: input.code }, data: { isPublic: false } });
  }
  return tx.billingPlan.create({
    data: {
      code: input.code,
      version: (latest?.version ?? 0) + 1,
      name: input.name as Prisma.InputJsonValue,
      monthlyPriceMinor: input.monthlyPriceMinor,
      yearlyPriceMinor: input.yearlyPriceMinor,
      includedSeats: input.includedSeats,
      extraSeatMinor: input.extraSeatMinor,
      includedNumbers: input.includedNumbers,
      extraNumberMinor: input.extraNumberMinor,
      allowances: input.allowances as Prisma.InputJsonValue,
      overageRates: input.overageRates as Prisma.InputJsonValue,
      features: input.features as Prisma.InputJsonValue,
      trialDays: input.trialDays,
      isPublic: input.code === "TRIAL" ? false : input.isPublic,
      sortOrder: input.sortOrder,
    },
  });
}
