import {
  allowancesSchema,
  type BillingMeter,
  type BillingStatus,
  decideEntitlement,
  type EntitlementAction,
  type EntitlementDecision,
  overageRatesSchema,
  planFeaturesSchema,
  type Allowances,
  type OverageRates,
  type PlanFeatures,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, SYSTEM_ACTOR } from "../outbox.ts";
import { cacheGet, cacheSet } from "./cache.ts";
import { platformBillingConfig } from "./config.ts";
import { usageForPeriod, usagePeriod } from "./usage.ts";
import { walletBalance } from "./wallet.ts";

/** The billing facts the decision needs (cached briefly per company). */
export interface BillingFacts {
  status: BillingStatus;
  trialEnded: boolean;
  trialEndsAt: Date | null;
  planCode: string;
  features: PlanFeatures;
  allowances: Allowances;
  overageRates: OverageRates;
  used: Record<BillingMeter, number>;
  period: string;
  graceCreditMinor: bigint;
  lowBalanceMinor: bigint;
}

export async function loadBillingFacts(
  tx: TenantTx,
  orgId: string,
  now: Date,
): Promise<BillingFacts> {
  const period = usagePeriod(now);
  const cached = cacheGet<BillingFacts>(orgId);
  if (cached && cached.period === period) return cached;
  const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
  // No account (should not happen: the database creates one with every company): fail closed
  // for paid actions, keep human replies and service messages working.
  if (!account) {
    return {
      status: "RESTRICTED",
      trialEnded: false,
      trialEndsAt: null,
      planCode: "NONE",
      features: {
        voice: false,
        campaigns: false,
        documents: false,
        brokerage: false,
        serviceDesk: false,
      },
      allowances: { AI_TURNS: 0, VOICE_MINUTES: 0, DOCUMENT_PAGES: 0, CAMPAIGN_SENDS: 0 },
      overageRates: { AI_TURNS: 0, VOICE_MINUTES: 0, DOCUMENT_PAGES: 0, CAMPAIGN_SENDS: 0 },
      used: { AI_TURNS: 0, VOICE_MINUTES: 0, DOCUMENT_PAGES: 0, CAMPAIGN_SENDS: 0 },
      period,
      graceCreditMinor: 0n,
      lowBalanceMinor: 0n,
    };
  }
  const [plan, config, used] = await Promise.all([
    tx.billingPlan.findUniqueOrThrow({ where: { id: account.planId } }),
    platformBillingConfig(tx),
    usageForPeriod(tx, orgId, period),
  ]);
  const facts: BillingFacts = {
    status: account.status,
    trialEnded: account.status === "RESTRICTED" && account.statusReason === "TRIAL_ENDED",
    trialEndsAt: account.trialEndsAt,
    planCode: plan.code,
    features: planFeaturesSchema.parse(plan.features),
    allowances: allowancesSchema.parse(plan.allowances),
    overageRates: overageRatesSchema.parse(plan.overageRates),
    used,
    period,
    graceCreditMinor: config.graceCreditMinor,
    lowBalanceMinor: config.lowBalanceMinor,
  };
  cacheSet(orgId, facts);
  return facts;
}

/**
 * THE gate for paid actions (the entitlements service). The hub, the dialler and voice calls,
 * the document pipeline and the AI advisor call it before acting; a block is announced
 * (`entitlement.blocked`, at most once an hour per action and reason) so admins are told.
 * The wallet balance is read fresh every time (it is never cached).
 */
export async function checkEntitlement(
  tx: TenantTx,
  orgId: string,
  action: EntitlementAction,
  options: { now?: Date; costMinor?: bigint; announce?: boolean; alreadyPaid?: boolean } = {},
): Promise<EntitlementDecision> {
  const now = options.now ?? new Date();
  const facts = await loadBillingFacts(tx, orgId, now);
  const wallet = await walletBalance(tx, orgId);
  const trialEndsInDays =
    facts.status === "TRIALING" && facts.trialEndsAt
      ? Math.ceil((facts.trialEndsAt.getTime() - now.getTime()) / 86_400_000)
      : null;
  const decision = decideEntitlement({
    action,
    status: facts.status,
    trialEnded: facts.trialEnded,
    trialEndsInDays,
    features: facts.features,
    allowances: facts.allowances,
    overageRates: facts.overageRates,
    used: facts.used,
    walletMinor: wallet,
    graceCreditMinor: facts.graceCreditMinor,
    lowBalanceMinor: facts.lowBalanceMinor,
    costMinor: options.costMinor,
    alreadyPaid: options.alreadyPaid,
  });
  if (!decision.allowed && options.announce !== false) {
    const hour = now.toISOString().slice(0, 13);
    await emitEvent(tx, {
      type: "entitlement.blocked",
      organizationId: orgId,
      payload: { action, reason: decision.reason },
      actor: SYSTEM_ACTOR,
      entity: { type: "billing", id: null },
      idempotencyKey: `entitlement.blocked:${orgId}:${action}:${decision.reason}:${hour}`,
    });
  }
  return decision;
}
