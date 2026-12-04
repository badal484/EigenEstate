import type { MilestoneDueRule } from "./enums.ts";
import { addDays, type CalendarDate } from "../time.ts";

/** Percentages are in basis points: 10000 = 100%. They must add up to exactly 10000. */
export const FULL_PERCENT_BPS = 10_000;

export interface MilestoneTerms {
  name: Partial<Record<string, string>>;
  percentBps: number;
  dueRule: MilestoneDueRule;
  dueDays?: number | null;
  dueDate?: CalendarDate | null;
  stageName?: string | null;
}

export type PaymentPlanProblem =
  | "EMPTY"
  | "TOTAL_NOT_100"
  | "NON_POSITIVE_PERCENT"
  | "DUE_DAYS_MISSING"
  | "DUE_DATE_MISSING"
  | "STAGE_MISSING"
  | "NAME_MISSING";

/** Problems with a payment plan's milestones (empty list = valid). */
export function checkPaymentPlan(milestones: readonly MilestoneTerms[]): PaymentPlanProblem[] {
  const problems = new Set<PaymentPlanProblem>();
  if (milestones.length === 0) problems.add("EMPTY");
  let total = 0;
  for (const m of milestones) {
    if (!Number.isInteger(m.percentBps) || m.percentBps <= 0) problems.add("NON_POSITIVE_PERCENT");
    total += m.percentBps;
    if (!Object.values(m.name).some((n) => n && n.trim())) problems.add("NAME_MISSING");
    if (m.dueRule === "DAYS_AFTER_BOOKING" && !(Number.isInteger(m.dueDays) && m.dueDays! >= 0)) {
      problems.add("DUE_DAYS_MISSING");
    }
    if (m.dueRule === "FIXED_DATE" && !m.dueDate) problems.add("DUE_DATE_MISSING");
    if (m.dueRule === "ON_CONSTRUCTION_STAGE" && !m.stageName?.trim())
      problems.add("STAGE_MISSING");
  }
  if (milestones.length > 0 && total !== FULL_PERCENT_BPS) problems.add("TOTAL_NOT_100");
  return [...problems];
}

export interface ScheduledInstalment {
  position: number;
  name: Partial<Record<string, string>>;
  percentBps: number;
  amountMinor: bigint;
  dueRule: MilestoneDueRule;
  /** Known date (on booking, N days after, fixed date); null when it depends on construction. */
  dueDate: CalendarDate | null;
  stageName: string | null;
}

/**
 * Splits a total over the milestones. Rounding differences go to the last instalment,
 * so the instalments always add up to exactly the total.
 */
export function buildPaymentSchedule(
  milestones: readonly MilestoneTerms[],
  totalMinor: bigint,
  bookingDate: CalendarDate,
): ScheduledInstalment[] {
  const problems = checkPaymentPlan(milestones);
  if (problems.length) throw new RangeError(`Invalid payment plan: ${problems.join(", ")}`);
  let allocated = 0n;
  return milestones.map((m, i) => {
    const last = i === milestones.length - 1;
    const amountMinor = last
      ? totalMinor - allocated
      : (totalMinor * BigInt(m.percentBps)) / BigInt(FULL_PERCENT_BPS);
    allocated += amountMinor;
    const dueDate =
      m.dueRule === "ON_BOOKING"
        ? bookingDate
        : m.dueRule === "DAYS_AFTER_BOOKING"
          ? addDays(bookingDate, m.dueDays ?? 0)
          : m.dueRule === "FIXED_DATE"
            ? (m.dueDate ?? null)
            : null;
    return {
      position: i + 1,
      name: m.name,
      percentBps: m.percentBps,
      amountMinor,
      dueRule: m.dueRule,
      dueDate,
      stageName: m.stageName ?? null,
    };
  });
}
