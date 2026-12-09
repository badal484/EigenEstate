import {
  type Allowances,
  type BillingMeter,
  type BillingStatus,
  type OverageRates,
  type PlanFeature,
  type PlanFeatures,
  usageLevel,
} from "./plans.ts";

/**
 * Paid actions. The entitlements service is the ONE gate for them: the notification hub, the
 * dialler and voice calls, the document pipeline and the AI advisor ask it before acting.
 */
export const ENTITLEMENT_ACTIONS = [
  /** A marketing message to a customer (one-to-one). */
  "MESSAGE_MARKETING",
  /** A campaign or journey message (priority BULK). */
  "MESSAGE_BULK",
  /** A one-to-one SERVICE message to a customer (automatic). */
  "MESSAGE_SERVICE",
  /** A reply typed by a person in the inbox. */
  "HUMAN_REPLY",
  /** The AI advisor answers a customer. */
  "AI_REPLY",
  /** A new AI phone call we place (one-to-one, campaign or journey). */
  "AI_OUTBOUND_CALL",
  /** New document processing (reading and extraction). */
  "DOCUMENT_PROCESS",
  /** A campaign picks its next contacts. */
  "CAMPAIGN_RUN",
  /** A buyer service request (Prompt 10): needs the plan's service desk; never blocked for late payment. */
  "SERVICE_DESK",
] as const;
export type EntitlementAction = (typeof ENTITLEMENT_ACTIONS)[number];

export const ENTITLEMENT_REASONS = [
  "SUSPENDED",
  "PAYMENT_REQUIRED",
  "RESTRICTED",
  "TRIAL_ENDED",
  "FEATURE_NOT_IN_PLAN",
  "ALLOWANCE_USED_UP",
  "WALLET_EMPTY",
] as const;
export type EntitlementBlockReason = (typeof ENTITLEMENT_REASONS)[number];

export const ENTITLEMENT_WARNINGS = [
  "PAYMENT_OVERDUE",
  "TRIAL_ENDING",
  "ALLOWANCE_80",
  "OVERAGE",
  "WALLET_LOW",
  "WALLET_GRACE",
] as const;
export type EntitlementWarning = (typeof ENTITLEMENT_WARNINGS)[number];

export type EntitlementDecision =
  | { allowed: true; warnings: EntitlementWarning[] }
  | { allowed: false; reason: EntitlementBlockReason; warnings: EntitlementWarning[] };

export interface EntitlementInput {
  action: EntitlementAction;
  status: BillingStatus;
  /** RESTRICTED because the trial ended without a plan (shown differently). */
  trialEnded: boolean;
  trialEndsInDays: number | null;
  features: PlanFeatures;
  allowances: Allowances;
  overageRates: OverageRates;
  /** Usage this month per meter. */
  used: Record<BillingMeter, number>;
  walletMinor: bigint;
  /** How far below zero one-to-one service messages may take the wallet. */
  graceCreditMinor: bigint;
  lowBalanceMinor: bigint;
  /** Pass-through cost of this action, if known (e.g. the message's estimated cost). */
  costMinor?: bigint;
  /** The cost was already taken from the wallet (the check right before sending). */
  alreadyPaid?: boolean;
}

/** Which meter and feature each action uses. */
const ACTION_METER: Partial<Record<EntitlementAction, BillingMeter>> = {
  AI_REPLY: "AI_TURNS",
  AI_OUTBOUND_CALL: "VOICE_MINUTES",
  DOCUMENT_PROCESS: "DOCUMENT_PAGES",
  CAMPAIGN_RUN: "CAMPAIGN_SENDS",
  MESSAGE_BULK: "CAMPAIGN_SENDS",
};
const ACTION_FEATURE: Partial<Record<EntitlementAction, PlanFeature>> = {
  AI_OUTBOUND_CALL: "voice",
  DOCUMENT_PROCESS: "documents",
  CAMPAIGN_RUN: "campaigns",
  MESSAGE_BULK: "campaigns",
  SERVICE_DESK: "serviceDesk",
};

/** Kept working while restricted: people can still talk to their customers. */
const KEEPS_WORKING_WHEN_RESTRICTED: ReadonlySet<EntitlementAction> = new Set([
  "MESSAGE_SERVICE",
  "HUMAN_REPLY",
  "SERVICE_DESK",
]);
/** Actions that cost pass-through money and may use the small grace credit below zero. */
const SERVICE_ACTIONS: ReadonlySet<EntitlementAction> = new Set(["MESSAGE_SERVICE", "HUMAN_REPLY"]);
/** Actions that need a positive wallet (paused first when it runs out). */
const PREPAID_ACTIONS: ReadonlySet<EntitlementAction> = new Set([
  "MESSAGE_MARKETING",
  "MESSAGE_BULK",
  "CAMPAIGN_RUN",
  "AI_OUTBOUND_CALL",
]);

/**
 * The decision, in order: suspension; restriction (marketing, campaigns, AI calls, new document
 * processing and AI answers stop; one-to-one service messages and human replies keep working);
 * plan features; allowances (only where the plan has no overage rate); the wallet (marketing and
 * campaigns pause at zero; service messages continue on the grace credit and are blocked only
 * when it is used up; the floor is never crossed). Payment overdue (grace) only warns.
 */
export function decideEntitlement(input: EntitlementInput): EntitlementDecision {
  const warnings: EntitlementWarning[] = [];
  const block = (reason: EntitlementBlockReason): EntitlementDecision => ({
    allowed: false,
    reason,
    warnings,
  });
  const { action } = input;

  // A company that has not paid for a plan yet (ADR 0075) has no customers to answer: nothing runs.
  if (input.status === "AWAITING_PAYMENT") return block("PAYMENT_REQUIRED");
  if (input.status === "SUSPENDED") {
    return action === "HUMAN_REPLY" ? { allowed: true, warnings } : block("SUSPENDED");
  }
  if (input.status === "RESTRICTED" && !KEEPS_WORKING_WHEN_RESTRICTED.has(action)) {
    return block(input.trialEnded ? "TRIAL_ENDED" : "RESTRICTED");
  }
  if (input.status === "PAST_DUE") warnings.push("PAYMENT_OVERDUE");
  if (input.status === "TRIALING" && input.trialEndsInDays !== null && input.trialEndsInDays <= 3) {
    warnings.push("TRIAL_ENDING");
  }

  const feature = ACTION_FEATURE[action];
  if (feature && !input.features[feature]) return block("FEATURE_NOT_IN_PLAN");

  const meter = ACTION_METER[action];
  if (meter) {
    const used = input.used[meter] ?? 0;
    const allowance = input.allowances[meter] ?? 0;
    const level = usageLevel(used, allowance);
    if (level === 100) {
      if ((input.overageRates[meter] ?? 0) <= 0) return block("ALLOWANCE_USED_UP");
      warnings.push("OVERAGE");
    } else if (level === 80) {
      warnings.push("ALLOWANCE_80");
    }
  }

  if (input.alreadyPaid) return { allowed: true, warnings };
  const cost = input.costMinor ?? 0n;
  const after = input.walletMinor - cost;
  if (PREPAID_ACTIONS.has(action) && (input.walletMinor <= 0n || after < 0n)) {
    return block("WALLET_EMPTY");
  }
  if (SERVICE_ACTIONS.has(action)) {
    if (after < -input.graceCreditMinor) return block("WALLET_EMPTY");
    if (after < 0n) warnings.push("WALLET_GRACE");
  }
  if (input.walletMinor < input.lowBalanceMinor) warnings.push("WALLET_LOW");
  return { allowed: true, warnings };
}
