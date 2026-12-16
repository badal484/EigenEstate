import {
  amountDue,
  BillingError,
  platformBillingConfig,
  type TenantTx,
  usageForPeriod,
  usagePeriod,
  walletBalance,
} from "@eigen/db";
import {
  AppError,
  type BillingStatusView,
  calendarDateFromDb,
  ErrorCode,
  overageMinor,
  usageLevel,
  type Allowances,
  type OverageRates,
  BILLING_METERS,
} from "@eigen/shared";
import type { BillingPlan, Invoice } from "@prisma/client";

/** BillingError (from @eigen/db) → API error code. */
export function billingErrorToApp(err: unknown): never {
  if (err instanceof BillingError) {
    const code = {
      PLAN_NOT_AVAILABLE: ErrorCode.PLAN_NOT_AVAILABLE,
      SAME_PLAN: ErrorCode.SAME_PLAN,
      INVOICE_NOT_OPEN: ErrorCode.INVOICE_NOT_OPEN,
      AMOUNT_INVALID: ErrorCode.BILLING_AMOUNT_INVALID,
      NO_ACCOUNT: ErrorCode.NOT_FOUND,
    }[err.code];
    throw new AppError(code, { cause: err });
  }
  throw err;
}

export const planView = (p: BillingPlan) => ({
  id: p.id,
  code: p.code,
  version: p.version,
  name: p.name as Record<string, string>,
  monthlyPriceMinor: p.monthlyPriceMinor.toString(),
  yearlyPriceMinor: p.yearlyPriceMinor.toString(),
  includedSeats: p.includedSeats,
  extraSeatMinor: p.extraSeatMinor.toString(),
  includedNumbers: p.includedNumbers,
  extraNumberMinor: p.extraNumberMinor.toString(),
  allowances: p.allowances as Allowances,
  overageRates: p.overageRates as OverageRates,
  features: p.features as BillingPlanFeatures,
  trialDays: p.trialDays,
  isPublic: p.isPublic,
  active: p.active,
});
type BillingPlanFeatures = {
  voice: boolean;
  campaigns: boolean;
  documents: boolean;
  brokerage: boolean;
  serviceDesk: boolean;
};

const day = (d: Date | null) => (d ? calendarDateFromDb(d) : null);

export const invoiceSummary = (i: Invoice) => ({
  id: i.id,
  kind: i.kind,
  purpose: i.purpose,
  status: i.status,
  number: i.number,
  issueDate: calendarDateFromDb(i.issueDate),
  dueDate: calendarDateFromDb(i.dueDate),
  totalMinor: i.totalMinor.toString(),
  dueMinor: (i.kind === "INVOICE" && i.status === "ISSUED" ? amountDue(i) : 0n).toString(),
  pdfReady: Boolean(i.pdfKey),
});

export const invoiceDetail = (i: Invoice, creditNotes: Invoice[]) => ({
  ...invoiceSummary(i),
  financialYear: i.financialYear,
  periodStart: day(i.periodStart),
  periodEnd: day(i.periodEnd),
  supplier: i.supplier as Record<string, unknown>,
  customer: i.customer as Record<string, unknown>,
  placeOfSupply: i.placeOfSupply,
  b2b: i.b2b,
  lines: i.lines as Array<{
    description: string;
    quantity: number;
    unitMinor: string;
    amountMinor: string;
    sac: string;
  }>,
  subtotalMinor: i.subtotalMinor.toString(),
  cgstMinor: i.cgstMinor.toString(),
  sgstMinor: i.sgstMinor.toString(),
  igstMinor: i.igstMinor.toString(),
  amountInWords: i.amountInWords,
  paidMinor: i.paidMinor.toString(),
  tdsMinor: i.tdsMinor.toString(),
  creditedMinor: i.creditedMinor.toString(),
  creditNoteForId: i.creditNoteForId,
  reason: i.reason,
  creditNotes: creditNotes.map(invoiceSummary),
});

/** The small status every screen needs (banner, home checklist, restricted screen). */
export async function billingStatusView(tx: TenantTx, orgId: string): Promise<BillingStatusView> {
  const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
  if (!account) throw new AppError(ErrorCode.NOT_FOUND);
  const [plan, config, balance, unpaid] = await Promise.all([
    tx.billingPlan.findUniqueOrThrow({ where: { id: account.planId } }),
    platformBillingConfig(tx),
    walletBalance(tx, orgId),
    tx.invoice.findMany({
      where: { organizationId: orgId, kind: "INVOICE", status: "ISSUED" },
      orderBy: { dueDate: "asc" },
    }),
  ]);
  const open = unpaid.filter((i) => amountDue(i) > 0n);
  const restrictsOn =
    account.status === "PAST_DUE" && account.pastDueSince
      ? addDays(calendarDateFromDb(account.pastDueSince), config.graceDays)
      : null;
  return {
    status: account.status,
    planCode: plan.code,
    trialEndsAt: account.trialEndsAt?.toISOString() ?? null,
    walletMinor: balance.toString(),
    lowBalance: balance < config.lowBalanceMinor,
    unpaidMinor: open.reduce((sum, i) => sum + amountDue(i), 0n).toString(),
    unpaidInvoiceId: open[0]?.id ?? null,
    restrictedAt: account.restrictedAt?.toISOString() ?? null,
    restrictsOn,
  };
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** This month's usage against the plan (and the overage it would bill). */
export async function usageView(tx: TenantTx, orgId: string, plan: BillingPlan, now = new Date()) {
  const period = usagePeriod(now);
  const used = await usageForPeriod(tx, orgId, period);
  const allowances = plan.allowances as Allowances;
  const rates = plan.overageRates as OverageRates;
  return {
    period,
    usage: BILLING_METERS.map((meter) => ({
      meter,
      used: used[meter],
      allowance: allowances[meter],
      level: usageLevel(used[meter], allowances[meter]),
      overageRateMinor: rates[meter],
      overageMinor: overageMinor(used[meter], allowances[meter], rates[meter]).toString(),
    })),
  };
}
