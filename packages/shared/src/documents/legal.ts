import { addDaysTo, addMonthsClamped, endOfMonth } from "./dates.ts";

/**
 * Legal clocks as pure functions (Prompt 8). The rows live in `legal_rules` (platform data,
 * versioned, with sources); these functions turn a rule version and confirmed facts into due
 * dates. They never give advice and never calculate interest or penalties. docs/legal-rules.md
 * records the research and sources; every rule shows "pending legal review" until a lawyer
 * signs it off.
 */

export const LEGAL_RULE_CODES = [
  "RERA_S13_ADVANCE_10PCT",
  "RERA_S19_INSTALMENTS",
  "RERA_S18_POSSESSION",
  "REGISTRATION_S23_FOUR_MONTHS",
  "TDS_PROPERTY_1PCT",
  "LOAN_SANCTION_VALIDITY",
  "RENT_TERMS",
] as const;
export type LegalRuleCode = (typeof LEGAL_RULE_CODES)[number];

export interface LegalRuleVersion {
  code: string;
  version: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  parameters: Record<string, unknown>;
  names: Array<{ from?: string; until?: string; [k: string]: unknown }>;
}

/** The version of a rule in force on a date (the event date decides, never today). */
export function ruleVersionOn<T extends LegalRuleVersion>(
  versions: readonly T[],
  code: string,
  onDate: string,
): T | null {
  return (
    versions
      .filter(
        (v) =>
          v.code === code &&
          v.effectiveFrom <= onDate &&
          (!v.effectiveTo || onDate <= v.effectiveTo),
      )
      .sort((a, b) => b.version - a.version)[0] ?? null
  );
}

/** The names (section, forms) in force on a date, e.g. Form 26QB before 1 April 2026, Form 141 after. */
export function namesOn(
  rule: Pick<LegalRuleVersion, "names">,
  onDate: string,
): Record<string, unknown> | null {
  return (
    rule.names.find((n) => (!n.from || n.from <= onDate) && (!n.until || onDate <= n.until)) ?? null
  );
}

/** Registration Act s.23: present for registration within N months of execution (default 4). */
export function registrationDueDate(executionDate: string, months = 4): string {
  return addMonthsClamped(executionDate, months);
}

/** TDS on property: deposit within N days from the end of the payment month (default 30). */
export function tdsDepositDueDate(paymentDate: string, daysAfterMonthEnd = 30): string {
  return addDaysTo(endOfMonth(paymentDate), daysAfterMonthEnd);
}

/** TDS certificate to the seller: N days after the deposit due date (default 15). */
export function tdsCertificateDueDate(depositDueDate: string, daysAfter = 15): string {
  return addDaysTo(depositDueDate, daysAfter);
}

/** Does TDS on property apply? (consideration at or above the threshold, ₹50 lakh by default). */
export function tdsApplies(considerationMinor: bigint, thresholdMinor = 5_000_000_00n): boolean {
  return considerationMinor >= thresholdMinor;
}

/** RERA s.13: more than N% of the price recorded as paid (no agreement checks here). */
export function overAdvanceLimit(
  paidMinor: bigint,
  priceMinor: bigint,
  thresholdPercent = 10,
): boolean {
  if (priceMinor <= 0n) return false;
  return paidMinor * 100n > priceMinor * BigInt(thresholdPercent);
}

/** RERA s.18: confirmed possession date plus grace (months) has passed. */
export function possessionPassed(
  possessionDate: string,
  graceMonths: number,
  today: string,
): boolean {
  return addMonthsClamped(possessionDate, graceMonths) < today;
}

/** Rent: the last day to give notice before the end date. */
export function rentNoticeDate(endDate: string, noticeDays: number): string {
  return addDaysTo(endDate, -noticeDays);
}

/** Deadline status from its due date (calendar dates in India time). */
export function deadlineStatusOn(
  dueDate: string,
  today: string,
  dueSoonDays = 7,
): "UPCOMING" | "DUE_SOON" | "OVERDUE" {
  if (dueDate < today) return "OVERDUE";
  return addDaysTo(today, dueSoonDays) >= dueDate ? "DUE_SOON" : "UPCOMING";
}

/** Which reminder (days before the due date; 0 = on the day) is due today, if any. */
export function reminderDueToday(
  dueDate: string,
  today: string,
  reminderDays: readonly number[],
): number | null {
  for (const d of [...reminderDays].sort((a, b) => b - a)) {
    if (addDaysTo(dueDate, -d) === today) return d;
  }
  return null;
}
