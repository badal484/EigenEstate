import { z } from "zod";

/** What we meter each month (one allowance and one overage rate per meter). */
export const BILLING_METERS = [
  "AI_TURNS",
  "VOICE_MINUTES",
  "DOCUMENT_PAGES",
  "CAMPAIGN_SENDS",
] as const;
export type BillingMeter = (typeof BILLING_METERS)[number];

/** Features a plan switches on. */
export const PLAN_FEATURES = [
  "voice",
  "campaigns",
  "documents",
  "brokerage",
  "serviceDesk",
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

export const BILLING_STATUSES = [
  "TRIALING",
  "AWAITING_PAYMENT",
  "ACTIVE",
  "PAST_DUE",
  "RESTRICTED",
  "SUSPENDED",
] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];

export const BILLING_INTERVALS = ["MONTHLY", "YEARLY"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

const count = z.number().int().min(0).max(100_000_000);
const paise = z.number().int().min(0).max(100_000_000);

export const allowancesSchema = z.object(
  Object.fromEntries(BILLING_METERS.map((m) => [m, count])) as Record<BillingMeter, typeof count>,
);
export type Allowances = z.infer<typeof allowancesSchema>;

/** Paise per unit above the allowance (0 = the meter stops at the allowance). */
export const overageRatesSchema = z.object(
  Object.fromEntries(BILLING_METERS.map((m) => [m, paise])) as Record<BillingMeter, typeof paise>,
);
export type OverageRates = z.infer<typeof overageRatesSchema>;

export const planFeaturesSchema = z.object(
  Object.fromEntries(PLAN_FEATURES.map((f) => [f, z.boolean()])) as Record<
    PlanFeature,
    z.ZodBoolean
  >,
);
export type PlanFeatures = z.infer<typeof planFeaturesSchema>;

/** Translated plan names: English and Hindi at least. */
export const planNameSchema = z
  .record(z.string().min(2).max(5), z.string().trim().min(1).max(60))
  .refine((v) => Boolean(v.en) && Boolean(v.hi), { message: "en and hi names are required" });

/** Seats that count for billing: active members except viewers. */
export const BILLABLE_ROLES = ["OWNER", "ADMIN", "MANAGER", "AGENT", "CHANNEL_PARTNER"] as const;

/** Paise for the seats above the plan's included seats. */
export function extraSeatsMinor(seats: number, included: number, extraSeatMinor: bigint): bigint {
  return BigInt(Math.max(0, seats - included)) * extraSeatMinor;
}

/** Overage for one meter: units above the allowance times the rate (paise). */
export function overageMinor(used: number, allowance: number, ratePaise: number): bigint {
  return BigInt(Math.max(0, used - allowance)) * BigInt(ratePaise);
}

/** The usage level for alerts: 0, 80 (warning) or 100 (allowance used up). */
export function usageLevel(used: number, allowance: number): 0 | 80 | 100 {
  if (allowance <= 0) return used > 0 ? 100 : 0;
  if (used >= allowance) return 100;
  if (used * 100 >= allowance * 80) return 80;
  return 0;
}
