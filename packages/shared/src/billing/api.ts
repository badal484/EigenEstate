import { z } from "zod";
import { isValidGstin } from "../india.ts";
import { isGstStateCode } from "./gst.ts";
import {
  allowancesSchema,
  BILLING_INTERVALS,
  BILLING_METERS,
  BILLING_STATUSES,
  overageRatesSchema,
  planFeaturesSchema,
  planNameSchema,
} from "./plans.ts";

/** Amounts travel as strings of paise (never floats). */
const minor = z.string().regex(/^-?\d+$/);
/** A positive amount in paise sent by a person (a string, so it never becomes a float). */
export const paiseInputSchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}$/, "whole paise")
  .refine((v) => BigInt(v) > 0n, "must be more than zero");

const iso = z.string();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const billingPlanSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  version: z.number().int(),
  name: z.record(z.string(), z.string()),
  monthlyPriceMinor: minor,
  yearlyPriceMinor: minor,
  includedSeats: z.number().int(),
  extraSeatMinor: minor,
  includedNumbers: z.number().int(),
  extraNumberMinor: minor,
  allowances: allowancesSchema,
  overageRates: overageRatesSchema,
  features: planFeaturesSchema,
  trialDays: z.number().int(),
  isPublic: z.boolean(),
  active: z.boolean(),
});
export type BillingPlanView = z.infer<typeof billingPlanSchema>;

export const usageMeterSchema = z.object({
  meter: z.enum(BILLING_METERS),
  used: z.number().int(),
  allowance: z.number().int(),
  level: z.union([z.literal(0), z.literal(80), z.literal(100)]),
  overageRateMinor: z.number().int(),
  overageMinor: minor,
});

export const billingStatusSchema = z.object({
  status: z.enum(BILLING_STATUSES),
  planCode: z.string(),
  trialEndsAt: iso.nullable(),
  walletMinor: minor,
  lowBalance: z.boolean(),
  unpaidMinor: minor,
  /** The oldest unpaid invoice (for the "pay now" banner). */
  unpaidInvoiceId: z.uuid().nullable(),
  restrictedAt: iso.nullable(),
  /** Restriction starts on this day if nothing is paid (PAST_DUE only). */
  restrictsOn: date.nullable(),
});
export type BillingStatusView = z.infer<typeof billingStatusSchema>;

export const billingDetailsSchema = z.object({
  legalName: z.string().nullable(),
  gstin: z.string().nullable(),
  stateCode: z.string().nullable(),
  address: z.string().nullable(),
  billingEmail: z.string().nullable(),
});

export const billingDetailsBodySchema = z
  .object({
    legalName: z.string().trim().min(2).max(160),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine((v) => isValidGstin(v), "invalid GSTIN")
      .nullable()
      .default(null),
    stateCode: z
      .string()
      .trim()
      .refine((v) => isGstStateCode(v), "unknown state code"),
    address: z.string().trim().min(5).max(400),
    billingEmail: z.email().max(254),
  })
  .refine((v) => !v.gstin || v.gstin.slice(0, 2) === v.stateCode, {
    message: "the GSTIN's state must match the state",
    path: ["stateCode"],
  });

export const billingOverviewSchema = z.object({
  status: billingStatusSchema,
  plan: billingPlanSchema,
  interval: z.enum(BILLING_INTERVALS),
  nextPlan: billingPlanSchema.nullable(),
  nextInterval: z.enum(BILLING_INTERVALS).nullable(),
  periodStart: date.nullable(),
  periodEnd: date.nullable(),
  seats: z.number().int(),
  period: z.string(),
  usage: z.array(usageMeterSchema),
  details: billingDetailsSchema,
  provider: z.enum(["RAZORPAY", "FAKE"]),
});

export const choosePlanBodySchema = z.object({
  planId: z.uuid(),
  interval: z.enum(BILLING_INTERVALS),
});
export const choosePlanResultSchema = z.object({
  /** AFTER_PAYMENT: the first plan starts when its payment is made (ADR 0075). */
  effective: z.enum(["NOW", "NEXT_INVOICE", "AFTER_PAYMENT"]),
  invoiceId: z.uuid().nullable(),
  paymentId: z.uuid().nullable(),
});

export const walletEntrySchema = z.object({
  id: z.uuid(),
  kind: z.enum(["CREDIT", "DEBIT"]),
  amountMinor: minor,
  reason: z.string(),
  sourceType: z.string(),
  note: z.string().nullable(),
  createdAt: iso,
});
export const walletSchema = z.object({
  balanceMinor: minor,
  lowBalanceMinor: minor,
  graceCreditMinor: minor,
  entries: z.array(walletEntrySchema),
});

export const topupBodySchema = z.object({
  creditMinor: paiseInputSchema,
  requestId: z.uuid(),
});
export const topupQuoteSchema = z.object({
  creditMinor: minor,
  taxMinor: minor,
  totalMinor: minor,
});

export const billingPaymentSchema = z.object({
  id: z.uuid(),
  purpose: z.enum(["INVOICE", "TOPUP", "PLAN_START"]),
  status: z.enum(["CREATED", "PAID", "FAILED", "EXPIRED", "CANCELLED"]),
  amountMinor: minor,
  walletCreditMinor: minor,
  invoiceId: z.uuid().nullable(),
  /** The provider's payment page; null while the worker is creating the link. */
  linkUrl: z.string().nullable(),
  failureReason: z.string().nullable(),
  paidAt: iso.nullable(),
});

export const invoiceLineSchema = z.object({
  description: z.string(),
  quantity: z.number(),
  unitMinor: minor,
  amountMinor: minor,
  sac: z.string(),
});

export const invoiceSummarySchema = z.object({
  id: z.uuid(),
  kind: z.enum(["INVOICE", "CREDIT_NOTE"]),
  purpose: z.string(),
  status: z.string(),
  number: z.string(),
  issueDate: date,
  dueDate: date,
  totalMinor: minor,
  dueMinor: minor,
  pdfReady: z.boolean(),
});

export const invoiceDetailSchema = invoiceSummarySchema.extend({
  financialYear: z.string(),
  periodStart: date.nullable(),
  periodEnd: date.nullable(),
  supplier: z.record(z.string(), z.unknown()),
  customer: z.record(z.string(), z.unknown()),
  placeOfSupply: z.string(),
  b2b: z.boolean(),
  lines: z.array(invoiceLineSchema),
  subtotalMinor: minor,
  cgstMinor: minor,
  sgstMinor: minor,
  igstMinor: minor,
  amountInWords: z.string(),
  paidMinor: minor,
  tdsMinor: minor,
  creditedMinor: minor,
  creditNoteForId: z.uuid().nullable(),
  reason: z.string().nullable(),
  creditNotes: z.array(invoiceSummarySchema),
});

// Platform (staff) -------------------------------------------------------------------------

export const platformBillingRowSchema = z.object({
  organizationId: z.uuid(),
  name: z.string(),
  planCode: z.string(),
  planVersion: z.number().int(),
  status: z.string(),
  unpaidCount: z.number().int(),
  unpaidMinor: minor,
  walletMinor: minor,
  planName: z.record(z.string(), z.string()),
  trialEndsAt: z.iso.datetime().nullable(),
});
export const platformBillingListSchema = z.object({
  total: z.number().int(),
  items: z.array(platformBillingRowSchema),
});

export const reasonSchema = z.string().trim().min(5).max(300);

export const platformCreditBodySchema = z.object({
  amountMinor: paiseInputSchema,
  reason: reasonSchema,
});
export const platformSuspendBodySchema = z.object({
  suspended: z.boolean(),
  reason: reasonSchema.nullable().default(null),
});
export const platformRecordPaymentBodySchema = z.object({
  invoiceId: z.uuid(),
  amountMinor: z.string().regex(/^\d{1,12}$/),
  tdsMinor: z
    .string()
    .regex(/^\d{1,12}$/)
    .default("0"),
  reference: z.string().trim().min(3).max(120),
});
export const platformCreditNoteBodySchema = z.object({
  invoiceId: z.uuid(),
  taxableMinor: paiseInputSchema,
  reason: reasonSchema,
});

export const planBodySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{1,23}$/),
  name: planNameSchema,
  monthlyPriceMinor: z.string().regex(/^\d{1,12}$/),
  yearlyPriceMinor: z.string().regex(/^\d{1,12}$/),
  includedSeats: z.number().int().min(1).max(10_000),
  extraSeatMinor: z.string().regex(/^\d{1,12}$/),
  includedNumbers: z.number().int().min(0).max(1000),
  extraNumberMinor: z.string().regex(/^\d{1,12}$/),
  allowances: allowancesSchema,
  overageRates: overageRatesSchema,
  features: planFeaturesSchema,
  trialDays: z.number().int().min(0).max(90),
  isPublic: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
});

export const platformBillingConfigSchema = z.object({
  legalName: z.string(),
  gstin: z.string().nullable(),
  stateCode: z.string(),
  address: z.string(),
  email: z.string(),
  sac: z.string(),
  gstRateBp: z.number().int(),
  provider: z.enum(["RAZORPAY", "FAKE"]),
  razorpayKeyId: z.string().nullable(),
  /** Last 4 characters only; the secrets themselves are never returned. */
  razorpayKeySecretHint: z.string().nullable(),
  razorpayWebhookSecretHint: z.string().nullable(),
  lowBalanceMinor: minor,
  graceCreditMinor: minor,
  graceDays: z.number().int(),
  trialCreditMinor: minor,
  /** New companies get the free trial; off means they choose a plan and pay first (ADR 0075). */
  newCompanyTrial: z.boolean(),
});

export const platformBillingConfigBodySchema = z.object({
  legalName: z.string().trim().min(2).max(160),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => isValidGstin(v), "invalid GSTIN")
    .nullable(),
  stateCode: z
    .string()
    .trim()
    .refine((v) => isGstStateCode(v), "unknown state code"),
  address: z.string().trim().min(5).max(400),
  email: z.email(),
  provider: z.enum(["RAZORPAY", "FAKE"]),
  razorpayKeyId: z
    .string()
    .trim()
    .regex(/^rzp_(test|live)_[A-Za-z0-9]{6,32}$/)
    .nullable(),
  /** Sent only when changed (empty: keep the stored secret). */
  razorpayKeySecret: z.string().trim().min(8).max(200).optional(),
  razorpayWebhookSecret: z.string().trim().min(8).max(200).optional(),
  lowBalanceMinor: z.string().regex(/^\d{1,12}$/),
  graceCreditMinor: z.string().regex(/^\d{1,12}$/),
  graceDays: z.number().int().min(1).max(30),
  trialCreditMinor: z.string().regex(/^\d{1,12}$/),
  newCompanyTrial: z.boolean().optional(),
});
