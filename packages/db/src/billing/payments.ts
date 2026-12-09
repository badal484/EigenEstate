import type { BillingPayment, BillingProvider } from "@prisma/client";
import { splitGst, todayIn } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor, SYSTEM_ACTOR } from "../outbox.ts";
import { clearEntitlementCache } from "./cache.ts";
import { platformBillingConfig } from "./config.ts";
import { amountDue, invoiceParties, issueInvoice } from "./invoices.ts";
import {
  BillingError,
  planStartQuote,
  restoreIfSettled,
  startPlanFromPayment,
} from "./subscription.ts";
import { creditWallet } from "./wallet.ts";

/** Smallest and largest wallet top-up (paise, before GST). */
export const TOPUP_MIN_MINOR = 50_000n;
export const TOPUP_MAX_MINOR = 50_000_000n;

/**
 * Asks for a payment link for an open invoice. The worker creates the link with the provider
 * (payment.requested). An open request with a link is reused.
 */
export async function requestInvoicePayment(
  tx: TenantTx,
  input: { orgId: string; invoiceId: string; actor: EventActor; userId?: string | null },
): Promise<BillingPayment> {
  const invoice = await tx.invoice.findUnique({ where: { id: input.invoiceId } });
  if (!invoice || invoice.kind !== "INVOICE" || invoice.status !== "ISSUED") {
    throw new BillingError("INVOICE_NOT_OPEN");
  }
  const due = amountDue(invoice);
  if (due <= 0n) throw new BillingError("INVOICE_NOT_OPEN");
  const open = await tx.billingPayment.findFirst({
    where: {
      invoiceId: invoice.id,
      status: { in: ["CREATED", "FAILED"] },
      amountMinor: due,
      manual: false,
    },
    orderBy: { createdAt: "desc" },
  });
  if (open) return open;
  const config = await platformBillingConfig(tx);
  const count = await tx.billingPayment.count({ where: { invoiceId: invoice.id } });
  const payment = await tx.billingPayment.create({
    data: {
      organizationId: input.orgId,
      invoiceId: invoice.id,
      purpose: "INVOICE",
      provider: config.provider,
      amountMinor: due,
      idempotencyKey: `invoice:${invoice.id}:${count + 1}`,
      createdByUserId: input.userId ?? null,
    },
  });
  await emitEvent(tx, {
    type: "payment.requested",
    organizationId: input.orgId,
    payload: { paymentId: payment.id, purpose: "INVOICE" },
    actor: input.actor,
    entity: { type: "billing_payment", id: payment.id },
  });
  return payment;
}

/** The GST-inclusive amount to pay for a wallet top-up of `creditMinor`. */
export async function topupQuote(tx: TenantTx, orgId: string, creditMinor: bigint) {
  const { config, place } = await invoiceParties(tx, orgId);
  const gst = splitGst({
    taxableMinor: creditMinor,
    rateBp: config.gstRateBp,
    supplierStateCode: config.stateCode,
    placeOfSupply: place.stateCode,
  });
  return { creditMinor, taxMinor: gst.taxMinor, totalMinor: gst.totalMinor };
}

/**
 * Asks for a wallet top-up. GST is charged on the top-up (treated as an advance for our
 * service, to be confirmed by a CA); the wallet receives the amount before GST, and only after
 * the provider's verified webhook says it was paid.
 */
export async function requestTopup(
  tx: TenantTx,
  input: {
    orgId: string;
    creditMinor: bigint;
    actor: EventActor;
    userId?: string | null;
    requestId: string;
  },
): Promise<BillingPayment> {
  if (input.creditMinor < TOPUP_MIN_MINOR || input.creditMinor > TOPUP_MAX_MINOR) {
    throw new BillingError("AMOUNT_INVALID");
  }
  const existing = await tx.billingPayment.findUnique({
    where: { idempotencyKey: `topup:${input.orgId}:${input.requestId}` },
  });
  if (existing) return existing;
  const quote = await topupQuote(tx, input.orgId, input.creditMinor);
  const config = await platformBillingConfig(tx);
  const payment = await tx.billingPayment.create({
    data: {
      organizationId: input.orgId,
      purpose: "TOPUP",
      provider: config.provider,
      amountMinor: quote.totalMinor,
      walletCreditMinor: quote.creditMinor,
      idempotencyKey: `topup:${input.orgId}:${input.requestId}`,
      createdByUserId: input.userId ?? null,
    },
  });
  await emitEvent(tx, {
    type: "payment.requested",
    organizationId: input.orgId,
    payload: { paymentId: payment.id, purpose: "TOPUP" },
    actor: input.actor,
    entity: { type: "billing_payment", id: payment.id },
  });
  return payment;
}

/** The worker stores the provider's payment link on the request. */
export async function attachPaymentLink(
  tx: TenantTx,
  input: { paymentId: string; linkId: string; url: string },
): Promise<BillingPayment> {
  const payment = await tx.billingPayment.findUniqueOrThrow({ where: { id: input.paymentId } });
  if (payment.providerLinkId) return payment;
  return tx.billingPayment.update({
    where: { id: payment.id },
    data: { providerLinkId: input.linkId, linkUrl: input.url },
  });
}

/** A provider event after its signature was verified, in our own words. */
export interface PaymentEvent {
  provider: BillingProvider;
  kind: "PAID" | "FAILED" | "EXPIRED";
  linkId: string | null;
  providerPaymentId: string | null;
  /** Our own payment id, when the provider echoes it back (notes). */
  ourPaymentId?: string | null;
  amountMinor: bigint | null;
  /** When the provider says it happened (orders events that arrive out of order). */
  occurredAt: Date;
  reason?: string | null;
}

export type PaymentEventResult =
  "PAID" | "FAILED" | "EXPIRED" | "ALREADY_PAID" | "STALE" | "UNKNOWN" | "AMOUNT_MISMATCH";

/**
 * Applies one verified provider event. Paid is final: a late "failed" or "expired" never undoes
 * it, and an older event never overrides a newer one. An invoice payment settles the invoice and
 * restores a restricted account at once; a first plan payment starts the plan and issues its
 * paid invoice (ADR 0075); a top-up credits the wallet (the ONLY way money enters it from a
 * payment) and issues its tax invoice.
 */
export async function applyPaymentEvent(
  tx: TenantTx,
  orgId: string,
  event: PaymentEvent,
  options: { now?: Date; actor?: EventActor } = {},
): Promise<PaymentEventResult> {
  const now = options.now ?? new Date();
  const payment = await tx.billingPayment.findFirst({
    where: {
      organizationId: orgId,
      OR: [
        ...(event.linkId ? [{ providerLinkId: event.linkId }] : []),
        ...(event.providerPaymentId ? [{ providerPaymentId: event.providerPaymentId }] : []),
        ...(event.ourPaymentId ? [{ id: event.ourPaymentId }] : []),
      ],
    },
  });
  if (!payment) return "UNKNOWN";
  // Lock the row: two deliveries of the same payment are applied one after the other.
  await tx.$queryRaw`SELECT 1 FROM billing_payments WHERE id = ${payment.id}::uuid FOR UPDATE`;
  const current = await tx.billingPayment.findUniqueOrThrow({ where: { id: payment.id } });
  if (current.status === "PAID") return "ALREADY_PAID";
  if (current.lastEventAt && event.occurredAt < current.lastEventAt && event.kind !== "PAID") {
    return "STALE";
  }
  if (event.kind !== "PAID") {
    await tx.billingPayment.update({
      where: { id: current.id },
      data: {
        status: event.kind === "FAILED" ? "FAILED" : "EXPIRED",
        failureReason: (event.reason ?? event.kind).slice(0, 100),
        lastEventAt: event.occurredAt,
        providerPaymentId: current.providerPaymentId ?? event.providerPaymentId,
      },
    });
    await emitEvent(tx, {
      type: "payment.failed",
      organizationId: orgId,
      payload: {
        paymentId: current.id,
        invoiceId: current.invoiceId,
        reason: (event.reason ?? event.kind).slice(0, 100),
      },
      actor: options.actor ?? SYSTEM_ACTOR,
      entity: { type: "billing_payment", id: current.id },
      idempotencyKey: `payment.failed:${current.id}:${event.occurredAt.toISOString()}`,
    });
    return event.kind;
  }
  if (event.amountMinor !== null && event.amountMinor !== current.amountMinor) {
    await tx.billingPayment.update({
      where: { id: current.id },
      data: {
        failureReason: `AMOUNT_MISMATCH:${event.amountMinor}`,
        lastEventAt: event.occurredAt,
      },
    });
    return "AMOUNT_MISMATCH";
  }
  await tx.billingPayment.update({
    where: { id: current.id },
    data: {
      status: "PAID",
      paidAt: event.occurredAt,
      lastEventAt: event.occurredAt,
      failureReason: null,
      providerPaymentId: current.providerPaymentId ?? event.providerPaymentId,
    },
  });
  await emitEvent(tx, {
    type: "payment.succeeded",
    organizationId: orgId,
    payload: {
      paymentId: current.id,
      invoiceId: current.invoiceId,
      purpose: current.purpose,
      amountMinor: String(current.amountMinor),
    },
    actor: options.actor ?? SYSTEM_ACTOR,
    entity: { type: "billing_payment", id: current.id },
    idempotencyKey: `payment.succeeded:${current.id}`,
  });
  if (current.purpose === "INVOICE" && current.invoiceId) {
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: current.invoiceId } });
    const paid = invoice.paidMinor + current.amountMinor;
    const settled = paid + invoice.tdsMinor + invoice.creditedMinor >= invoice.totalMinor;
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { paidMinor: paid, ...(settled ? { status: "PAID", paidAt: event.occurredAt } : {}) },
    });
    await restoreIfSettled(tx, orgId, { now, actor: options.actor });
  } else if (current.purpose === "PLAN_START") {
    // The paid period starts on the day the customer paid.
    const invoiceId = await startPlanFromPayment(tx, orgId, current, {
      now: event.occurredAt,
      actor: options.actor,
    });
    if (invoiceId) {
      await tx.billingPayment.update({ where: { id: current.id }, data: { invoiceId } });
    } else {
      // A second first-plan link was paid after the plan had already started: the money is
      // kept as wallet credit (amount before GST) with its tax invoice, never lost.
      const plan = current.planId
        ? await tx.billingPlan.findUnique({ where: { id: current.planId } })
        : null;
      const credit =
        plan && current.planInterval
          ? (
              await planStartQuote(tx, {
                orgId,
                plan,
                interval: current.planInterval,
                seats: current.planSeats ?? 0,
                now,
              })
            ).subtotalMinor
          : 0n;
      if (credit > 0n) await keepAsWalletCredit(tx, orgId, current.id, credit, now);
    }
  } else if (current.purpose === "TOPUP") {
    await creditWallet(tx, {
      orgId,
      amountMinor: current.walletCreditMinor,
      reason: "TOPUP",
      sourceType: "PAYMENT",
      sourceId: current.id,
    });
    const today = todayIn("Asia/Kolkata", now);
    await issueInvoice(tx, {
      orgId,
      purpose: "WALLET_TOPUP",
      lines: [
        {
          description: "Wallet top-up (message and call costs)",
          quantity: 1,
          unitMinor: current.walletCreditMinor,
        },
      ],
      issueDate: today,
      dueDate: today,
      paid: true,
    }).then((inv) =>
      tx.billingPayment.update({ where: { id: current.id }, data: { invoiceId: inv.id } }),
    );
  }
  clearEntitlementCache(orgId);
  return "PAID";
}

/** Credits the wallet from a paid payment and issues the paid tax invoice for it. */
async function keepAsWalletCredit(
  tx: TenantTx,
  orgId: string,
  paymentId: string,
  creditMinor: bigint,
  now: Date,
) {
  await creditWallet(tx, {
    orgId,
    amountMinor: creditMinor,
    reason: "TOPUP",
    sourceType: "PAYMENT",
    sourceId: paymentId,
  });
  const today = todayIn("Asia/Kolkata", now);
  const invoice = await issueInvoice(tx, {
    orgId,
    purpose: "WALLET_TOPUP",
    lines: [
      {
        description: "Wallet credit (message and call costs)",
        quantity: 1,
        unitMinor: creditMinor,
      },
    ],
    issueDate: today,
    dueDate: today,
    paid: true,
  });
  await tx.billingPayment.update({ where: { id: paymentId }, data: { invoiceId: invoice.id } });
}
