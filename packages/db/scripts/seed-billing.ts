/**
 * Demo billing (local only): each demo company chooses a plan (its plan invoice is paid), tops up
 * its wallet (a second invoice), gets a small goodwill credit note and some usage this month, so
 * the billing screens have something to show. Payments are applied with the same function the
 * verified-webhook processor calls, as a FAKE provider event; nothing reaches Razorpay.
 * Safe to run again: skips a company that has already left its trial.
 */
import { createHash } from "node:crypto";
import { calendarDateFromDb, todayIn } from "@eigen/shared";
import type { Db } from "../src/client.ts";
import {
  applyPaymentEvent,
  choosePlan,
  issueCreditNote,
  loadBillingFacts,
  recordUsage,
  requestTopup,
} from "../src/billing/index.ts";
import { SYSTEM_ACTOR } from "../src/outbox.ts";

interface DemoCompany {
  id: string;
  slug: string;
  owner: { id: string };
}

const PLANS = ["STARTER", "GROWTH"] as const;
const USAGE = [
  { AI_TURNS: 240, VOICE_MINUTES: 35, DOCUMENT_PAGES: 60, CAMPAIGN_SENDS: 120 },
  { AI_TURNS: 820, VOICE_MINUTES: 140, DOCUMENT_PAGES: 310, CAMPAIGN_SENDS: 900 },
] as const;

/** A stable UUID from a name, so a re-run finds the same usage source. */
function stableUuid(name: string): string {
  const h = createHash("sha256").update(name).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function pay(db: Db, orgId: string, paymentId: string) {
  await db.withOrg(orgId, async (tx) => {
    const payment = await tx.billingPayment.findUniqueOrThrow({ where: { id: paymentId } });
    await applyPaymentEvent(tx, orgId, {
      provider: "FAKE",
      kind: "PAID",
      linkId: payment.providerLinkId,
      providerPaymentId: `pay_seed_${paymentId.slice(0, 8)}`,
      ourPaymentId: paymentId,
      amountMinor: payment.amountMinor,
      occurredAt: new Date(),
    });
  });
}

export async function seedBilling(db: Db, company: DemoCompany, index: number): Promise<string> {
  const orgId = company.id;
  const actor = { type: "USER" as const, userId: company.owner.id };
  const account = await db.withOrg(orgId, (tx) =>
    tx.billingAccount.findUnique({ where: { organizationId: orgId } }),
  );
  // A new company waits for its first payment (or is on the trial when staff turned it on).
  if (!account || !["TRIALING", "AWAITING_PAYMENT"].includes(account.status)) {
    return "already set up";
  }

  const planCode = PLANS[index % PLANS.length]!;
  // The plan starts when its first payment is made (ADR 0075); its invoice is issued then.
  const planPaymentId = await db.withOrg(orgId, async (tx) => {
    const plan = await tx.billingPlan.findFirstOrThrow({
      where: { code: planCode, active: true },
      orderBy: { version: "desc" },
    });
    const chosen = await choosePlan(tx, {
      orgId,
      planId: plan.id,
      interval: "MONTHLY",
      actor,
      userId: company.owner.id,
    });
    return chosen.paymentId!;
  });
  await pay(db, orgId, planPaymentId);
  const planInvoiceId = await db.withOrg(orgId, async (tx) => {
    const payment = await tx.billingPayment.findUniqueOrThrow({ where: { id: planPaymentId } });
    return payment.invoiceId!;
  });

  const topup = await db.withOrg(orgId, (tx) =>
    requestTopup(tx, {
      orgId,
      creditMinor: 200_000n,
      actor,
      userId: company.owner.id,
      requestId: `seed-topup-${orgId}`,
    }),
  );
  await pay(db, orgId, topup.id);

  await db.withOrg(orgId, async (tx) => {
    await issueCreditNote(tx, {
      orgId,
      invoiceId: planInvoiceId,
      taxableMinor: 50_000n,
      reason: "Goodwill credit for a demo setup delay",
      issueDate: todayIn("Asia/Kolkata"),
      actor: SYSTEM_ACTOR,
    });
    const now = new Date();
    const facts = await loadBillingFacts(tx, orgId, now);
    for (const [meter, quantity] of Object.entries(USAGE[index % USAGE.length]!)) {
      await recordUsage(tx, {
        orgId,
        meter: meter as keyof (typeof USAGE)[0],
        quantity,
        sourceEventId: stableUuid(`seed-usage-${orgId}-${meter}`),
        occurredAt: now,
        allowances: facts.allowances,
      });
    }
  });
  const after = await db.withOrg(orgId, (tx) =>
    tx.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId } }),
  );
  const until = after.periodEnd ? calendarDateFromDb(after.periodEnd) : "-";
  return `plan ${planCode} until ${until}, 2 invoices paid, 1 credit note, usage recorded`;
}
