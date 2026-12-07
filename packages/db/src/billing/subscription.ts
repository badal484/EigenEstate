import type { BillingAccount, BillingInterval, BillingPlan } from "@prisma/client";
import {
  addDays,
  addMonths,
  allowancesSchema,
  BILLABLE_ROLES,
  BILLING_METERS,
  type BillingMeter,
  billingLabel,
  type CalendarDate,
  calendarDateFromDb,
  calendarDateToDb,
  daysBetween,
  formatCalendarDate,
  formatMoney,
  isSupportedLocale,
  overageRatesSchema,
  todayIn,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor, SYSTEM_ACTOR } from "../outbox.ts";
import { sendBillingAlert } from "./alerts.ts";
import { clearEntitlementCache } from "./cache.ts";
import { platformBillingConfig } from "./config.ts";
import { amountDue, type InvoiceLineInput, issueInvoice } from "./invoices.ts";

export class BillingError extends Error {
  constructor(
    readonly code:
      "PLAN_NOT_AVAILABLE" | "SAME_PLAN" | "INVOICE_NOT_OPEN" | "AMOUNT_INVALID" | "NO_ACCOUNT",
  ) {
    super(code);
    this.name = "BillingError";
  }
}

/** Seats that count: active members except viewers. */
export async function billableSeats(tx: TenantTx, orgId: string): Promise<number> {
  return tx.membership.count({
    where: { organizationId: orgId, status: "ACTIVE", role: { in: [...BILLABLE_ROLES] } },
  });
}

export async function billingAccount(tx: TenantTx, orgId: string): Promise<BillingAccount> {
  const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
  if (!account) throw new BillingError("NO_ACCOUNT");
  return account;
}

const periodEndFor = (start: CalendarDate, interval: BillingInterval) =>
  addMonths(start, interval === "MONTHLY" ? 1 : 12);

const planName = (plan: BillingPlan) => (plan.name as Record<string, string>).en ?? plan.code;

/** Lines for one paid period: the plan fee and any seats above the included ones. */
export function planLines(
  plan: BillingPlan,
  interval: BillingInterval,
  seats: number,
  period: { start: CalendarDate; end: CalendarDate },
): InvoiceLineInput[] {
  const months = interval === "MONTHLY" ? 1 : 12;
  const lines: InvoiceLineInput[] = [
    {
      description: `${planName(plan)} plan (${interval === "MONTHLY" ? "monthly" : "yearly"}), ${period.start} to ${addDays(period.end, -1)}`,
      quantity: 1,
      unitMinor: interval === "MONTHLY" ? plan.monthlyPriceMinor : plan.yearlyPriceMinor,
    },
  ];
  const extra = Math.max(0, seats - plan.includedSeats);
  if (extra > 0 && plan.extraSeatMinor > 0n) {
    lines.push({
      description: `Extra seats above ${plan.includedSeats} (${months} month${months > 1 ? "s" : ""})`,
      quantity: extra * months,
      unitMinor: plan.extraSeatMinor,
    });
  }
  return lines;
}

/** Overage lines for usage above the plan's allowances in a finished period. */
export async function overageLines(
  tx: TenantTx,
  orgId: string,
  plan: BillingPlan,
  period: { start: CalendarDate; end: CalendarDate },
): Promise<InvoiceLineInput[]> {
  const allowances = allowancesSchema.parse(plan.allowances);
  const rates = overageRatesSchema.parse(plan.overageRates);
  const months = Math.max(1, Math.round(daysBetween(period.start, period.end) / 30));
  const rows = await tx.usageRecord.groupBy({
    by: ["meter"],
    where: {
      organizationId: orgId,
      occurredAt: {
        gte: new Date(`${period.start}T00:00:00+05:30`),
        lt: new Date(`${period.end}T00:00:00+05:30`),
      },
    },
    _sum: { quantity: true },
  });
  const used = Object.fromEntries(BILLING_METERS.map((m) => [m, 0])) as Record<
    BillingMeter,
    number
  >;
  for (const r of rows) used[r.meter] = r._sum.quantity ?? 0;
  const lines: InvoiceLineInput[] = [];
  for (const meter of BILLING_METERS) {
    const allowance = allowances[meter] * months;
    const extra = Math.max(0, used[meter] - allowance);
    if (extra > 0 && rates[meter] > 0) {
      lines.push({
        description: `${billingLabel("en", meter)} above the allowance (${allowance})`,
        quantity: extra,
        unitMinor: BigInt(rates[meter]),
      });
    }
  }
  return lines;
}

/**
 * The one line charged when a company upgrades in the middle of a paid period: the difference
 * between the two plans' period prices (plan fee plus extra seats, today's seats), for the days
 * left in the period (today included, the period end excluded), rounded half up to a paisa.
 * GST is added per line by `issueInvoice`. Returns null when nothing is owed.
 */
export function upgradeLine(input: {
  from: BillingPlan;
  to: BillingPlan;
  interval: BillingInterval;
  seats: number;
  period: { start: CalendarDate; end: CalendarDate };
  today: CalendarDate;
}): InvoiceLineInput | null {
  const total = (plan: BillingPlan) =>
    planLines(plan, input.interval, input.seats, input.period).reduce(
      (sum, l) => sum + l.unitMinor * BigInt(l.quantity),
      0n,
    );
  const difference = total(input.to) - total(input.from);
  const periodDays = BigInt(daysBetween(input.period.start, input.period.end));
  const daysLeft = BigInt(daysBetween(input.today, input.period.end));
  if (difference <= 0n || periodDays <= 0n || daysLeft <= 0n) return null;
  const amount = (difference * daysLeft * 2n + periodDays) / (periodDays * 2n);
  if (amount <= 0n) return null;
  return {
    description: `Upgrade from ${planName(input.from)} to ${planName(input.to)} plan, ${input.today} to ${addDays(input.period.end, -1)} (${daysLeft} of ${periodDays} days)`,
    quantity: 1,
    unitMinor: amount,
  };
}

/**
 * The company chooses a plan. From the trial (or after it ended) the paid period starts today
 * with an invoice and a payment link. On an active paid plan, an upgrade (same interval, higher
 * period price for today's seats) starts today with an invoice for the rest of the period
 * (`upgradeLine`, ADR 0067); any other change starts at the next invoice.
 */
export async function choosePlan(
  tx: TenantTx,
  input: {
    orgId: string;
    planId: string;
    interval: BillingInterval;
    actor: EventActor;
    userId?: string | null;
    now?: Date;
  },
): Promise<{ effective: "NOW" | "NEXT_INVOICE"; invoiceId: string | null }> {
  const now = input.now ?? new Date();
  const account = await billingAccount(tx, input.orgId);
  const plan = await tx.billingPlan.findUnique({ where: { id: input.planId } });
  if (!plan || !plan.active || !plan.isPublic || plan.code === "TRIAL") {
    throw new BillingError("PLAN_NOT_AVAILABLE");
  }
  const startsNow =
    account.status === "TRIALING" ||
    (account.status === "RESTRICTED" && account.statusReason === "TRIAL_ENDED") ||
    !account.periodEnd;
  if (!startsNow) {
    if (account.planId === plan.id && account.interval === input.interval && !account.nextPlanId) {
      throw new BillingError("SAME_PLAN");
    }
    const upgraded = await upgradeNow(tx, { ...input, now, account, plan });
    if (upgraded) return upgraded;
    await tx.billingAccount.update({
      where: { organizationId: input.orgId },
      data: { nextPlanId: plan.id, nextInterval: input.interval },
    });
    await emitEvent(tx, {
      type: "subscription.changed",
      organizationId: input.orgId,
      payload: { planId: plan.id, interval: input.interval, effective: "NEXT_INVOICE" },
      actor: input.actor,
      entity: { type: "billing_account", id: account.id },
    });
    clearEntitlementCache(input.orgId);
    return { effective: "NEXT_INVOICE", invoiceId: null };
  }
  const today = todayIn("Asia/Kolkata", now);
  const end = periodEndFor(today, input.interval);
  const wasRestricted = account.status === "RESTRICTED";
  await tx.billingAccount.update({
    where: { organizationId: input.orgId },
    data: {
      planId: plan.id,
      interval: input.interval,
      nextPlanId: null,
      nextInterval: null,
      status: "ACTIVE",
      statusReason: null,
      restrictedAt: null,
      pastDueSince: null,
      periodStart: calendarDateToDb(today),
      periodEnd: calendarDateToDb(end),
    },
  });
  const invoice = await issueInvoice(tx, {
    orgId: input.orgId,
    purpose: "PLAN",
    lines: planLines(plan, input.interval, await billableSeats(tx, input.orgId), {
      start: today,
      end,
    }),
    issueDate: today,
    dueDate: today,
    periodStart: today,
    periodEnd: end,
    planId: plan.id,
    createdByUserId: input.userId ?? null,
    actor: input.actor,
  });
  await emitEvent(tx, {
    type: "subscription.started",
    organizationId: input.orgId,
    payload: { planId: plan.id, interval: input.interval, invoiceId: invoice.id },
    actor: input.actor,
    entity: { type: "billing_account", id: account.id },
  });
  if (wasRestricted) {
    await emitEvent(tx, {
      type: "account.restored",
      organizationId: input.orgId,
      payload: { status: "ACTIVE", reason: "PLAN_CHOSEN" },
      actor: input.actor,
      entity: { type: "billing_account", id: account.id },
    });
  }
  clearEntitlementCache(input.orgId);
  return { effective: "NOW", invoiceId: invoice.id };
}

/**
 * An upgrade on an active paid plan starts today: the account moves to the new plan for the rest
 * of the same period, and an invoice for the difference is due today. Returns null when the
 * change is not an upgrade (a cheaper plan, another interval, or an account that is not ACTIVE),
 * so it waits for the next invoice.
 */
async function upgradeNow(
  tx: TenantTx,
  input: {
    orgId: string;
    interval: BillingInterval;
    actor: EventActor;
    userId?: string | null;
    now: Date;
    account: BillingAccount;
    plan: BillingPlan;
  },
): Promise<{ effective: "NOW"; invoiceId: string | null } | null> {
  const { account, plan } = input;
  if (account.status !== "ACTIVE" || !account.periodStart || !account.periodEnd) return null;
  if (account.interval !== input.interval || account.planId === plan.id) return null;
  const current = await tx.billingPlan.findUnique({ where: { id: account.planId } });
  if (!current) return null;
  const today = todayIn("Asia/Kolkata", input.now);
  const period = {
    start: calendarDateFromDb(account.periodStart),
    end: calendarDateFromDb(account.periodEnd),
  };
  if (today < period.start || today >= period.end) return null;
  const line = upgradeLine({
    from: current,
    to: plan,
    interval: input.interval,
    seats: await billableSeats(tx, input.orgId),
    period,
    today,
  });
  if (!line) return null;
  await tx.billingAccount.update({
    where: { organizationId: input.orgId },
    data: { planId: plan.id, nextPlanId: null, nextInterval: null },
  });
  const invoice = await issueInvoice(tx, {
    orgId: input.orgId,
    purpose: "PLAN",
    lines: [line],
    issueDate: today,
    dueDate: today,
    periodStart: today,
    periodEnd: period.end,
    planId: plan.id,
    createdByUserId: input.userId ?? null,
    actor: input.actor,
  });
  await emitEvent(tx, {
    type: "subscription.changed",
    organizationId: input.orgId,
    payload: { planId: plan.id, interval: input.interval, effective: "NOW" },
    actor: input.actor,
    entity: { type: "billing_account", id: account.id },
  });
  clearEntitlementCache(input.orgId);
  return { effective: "NOW", invoiceId: invoice.id };
}

/** Open plan invoices that are overdue on `today`, oldest first. */
async function overduePlanInvoices(tx: TenantTx, orgId: string, today: CalendarDate) {
  return tx.invoice.findMany({
    where: {
      organizationId: orgId,
      kind: "INVOICE",
      purpose: "PLAN",
      status: "ISSUED",
      dueDate: { lt: calendarDateToDb(today) },
    },
    orderBy: { dueDate: "asc" },
  });
}

/**
 * Back to normal when no plan invoice is overdue any more (called right after a verified
 * payment, and every night). Restores PAST_DUE and payment-RESTRICTED accounts at once.
 */
export async function restoreIfSettled(
  tx: TenantTx,
  orgId: string,
  options: { now?: Date; actor?: EventActor } = {},
): Promise<boolean> {
  const account = await billingAccount(tx, orgId);
  const paymentRelated =
    account.status === "PAST_DUE" ||
    (account.status === "RESTRICTED" && account.statusReason === "PAYMENT_OVERDUE");
  if (!paymentRelated) return false;
  const today = todayIn("Asia/Kolkata", options.now ?? new Date());
  if ((await overduePlanInvoices(tx, orgId, today)).length > 0) return false;
  await tx.billingAccount.update({
    where: { organizationId: orgId },
    data: { status: "ACTIVE", statusReason: null, pastDueSince: null, restrictedAt: null },
  });
  if (account.status === "RESTRICTED") {
    await emitEvent(tx, {
      type: "account.restored",
      organizationId: orgId,
      payload: { status: "ACTIVE", reason: "PAID" },
      actor: options.actor ?? SYSTEM_ACTOR,
      entity: { type: "billing_account", id: account.id },
    });
  }
  clearEntitlementCache(orgId);
  return true;
}

const REMINDER_DAYS = [1, 3, 5] as const;

export interface BillingDayResult {
  trialEnded: boolean;
  renewedInvoiceId: string | null;
  remindersSent: number;
  restricted: boolean;
  restored: boolean;
}

/**
 * The nightly billing look for one company (also run with a moved clock in tests):
 * trial end, renewal (next plan, extra seats, last period's overage), reminders on days 1, 3
 * and 5 after the due date, PAST_DUE during the grace period, RESTRICTED after it, and
 * restoring once nothing is overdue. Idempotent: running it twice on a day changes nothing more.
 */
export async function runBillingDay(
  tx: TenantTx,
  orgId: string,
  options: { now?: Date; appBaseUrl: string },
): Promise<BillingDayResult> {
  const now = options.now ?? new Date();
  const today = todayIn("Asia/Kolkata", now);
  const result: BillingDayResult = {
    trialEnded: false,
    renewedInvoiceId: null,
    remindersSent: 0,
    restricted: false,
    restored: false,
  };
  let account = await billingAccount(tx, orgId);
  if (account.status === "SUSPENDED") return result;
  const config = await platformBillingConfig(tx);
  const link = (path: string) => `${options.appBaseUrl}${path}`;

  // 1. The trial ends without a plan: restricted (people keep working with their customers).
  if (account.status === "TRIALING" && account.trialEndsAt && account.trialEndsAt <= now) {
    account = await tx.billingAccount.update({
      where: { organizationId: orgId },
      data: { status: "RESTRICTED", statusReason: "TRIAL_ENDED", restrictedAt: now },
    });
    await emitEvent(tx, {
      type: "account.restricted",
      organizationId: orgId,
      payload: { status: "RESTRICTED", reason: "TRIAL_ENDED" },
      actor: SYSTEM_ACTOR,
      entity: { type: "billing_account", id: account.id },
      idempotencyKey: `account.restricted:trial:${orgId}`,
    });
    clearEntitlementCache(orgId);
    result.trialEnded = true;
    return result;
  }

  // 2. Renewal: a new paid period with its invoice (the next plan, if one was chosen, starts now).
  if (account.periodEnd && account.periodStart && account.statusReason !== "TRIAL_ENDED") {
    const periodEnd = calendarDateFromDb(account.periodEnd);
    if (periodEnd <= today) {
      const oldPlan = await tx.billingPlan.findUniqueOrThrow({ where: { id: account.planId } });
      const planId = account.nextPlanId ?? account.planId;
      const interval = account.nextInterval ?? account.interval;
      const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id: planId } });
      const start = periodEnd;
      const end = periodEndFor(start, interval);
      const lines = [
        ...planLines(plan, interval, await billableSeats(tx, orgId), { start, end }),
        ...(await overageLines(tx, orgId, oldPlan, {
          start: calendarDateFromDb(account.periodStart),
          end: periodEnd,
        })),
      ];
      account = await tx.billingAccount.update({
        where: { organizationId: orgId },
        data: {
          planId,
          interval,
          nextPlanId: null,
          nextInterval: null,
          periodStart: calendarDateToDb(start),
          periodEnd: calendarDateToDb(end),
        },
      });
      const invoice = await issueInvoice(tx, {
        orgId,
        purpose: "PLAN",
        lines,
        issueDate: today,
        dueDate: today,
        periodStart: start,
        periodEnd: end,
        planId,
      });
      if (planId !== oldPlan.id) {
        await emitEvent(tx, {
          type: "subscription.changed",
          organizationId: orgId,
          payload: { planId, interval, effective: "NOW" },
          actor: SYSTEM_ACTOR,
          entity: { type: "billing_account", id: account.id },
        });
      }
      result.renewedInvoiceId = invoice.id;
    }
  }

  // 3. Overdue plan invoices: reminders, grace (PAST_DUE), then RESTRICTED.
  const overdue = await overduePlanInvoices(tx, orgId, today);
  const oldest = overdue[0];
  if (oldest) {
    const due = calendarDateFromDb(oldest.dueDate);
    const days = daysBetween(due, today);
    const graceEnds = addDays(due, config.graceDays);
    for (const invoice of overdue) {
      const invoiceDays = daysBetween(calendarDateFromDb(invoice.dueDate), today);
      const owed = REMINDER_DAYS.filter((d) => invoiceDays >= d).length;
      if (owed > invoice.remindersSent) {
        await tx.invoice.update({ where: { id: invoice.id }, data: { remindersSent: owed } });
        await sendBillingAlert(tx, {
          orgId,
          text: "payment_reminder",
          key: `reminder:${invoice.id}:${owed}`,
          link: link(`/billing/invoices/${invoice.id}`),
          vars: (locale) => ({
            number: invoice.number,
            amount: formatMoney(
              { amountMinor: amountDue(invoice), currency: "INR" },
              { locale: locale as "en" },
            ),
            due: formatCalendarDate(
              calendarDateFromDb(invoice.dueDate),
              isSupportedLocale(locale) ? locale : "en",
            ),
            graceEnds: formatCalendarDate(
              addDays(calendarDateFromDb(invoice.dueDate), config.graceDays),
              isSupportedLocale(locale) ? locale : "en",
            ),
            link: link(`/billing/invoices/${invoice.id}`),
          }),
        });
        result.remindersSent++;
      }
    }
    if (account.status === "ACTIVE") {
      account = await tx.billingAccount.update({
        where: { organizationId: orgId },
        data: { status: "PAST_DUE", pastDueSince: calendarDateToDb(addDays(due, 1)) },
      });
      clearEntitlementCache(orgId);
    }
    if (account.status === "PAST_DUE" && today > graceEnds && days > config.graceDays) {
      account = await tx.billingAccount.update({
        where: { organizationId: orgId },
        data: { status: "RESTRICTED", statusReason: "PAYMENT_OVERDUE", restrictedAt: now },
      });
      await emitEvent(tx, {
        type: "account.restricted",
        organizationId: orgId,
        payload: { status: "RESTRICTED", reason: "PAYMENT_OVERDUE" },
        actor: SYSTEM_ACTOR,
        entity: { type: "billing_account", id: account.id },
        idempotencyKey: `account.restricted:${oldest.id}`,
      });
      clearEntitlementCache(orgId);
      result.restricted = true;
    }
  } else {
    result.restored = await restoreIfSettled(tx, orgId, { now });
  }
  return result;
}
