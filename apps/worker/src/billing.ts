import {
  announceInvoice,
  type BillingFileStore,
  type BillingProviderEnv,
  createPaymentLinkFor,
  processBillingWebhooks,
  storeInvoicePdf,
} from "@eigen/billing";
import {
  clearEntitlementCache,
  type Db,
  type EncryptionService,
  recordUsage,
  runBillingDay,
  sendBillingAlert,
  type TenantTx,
} from "@eigen/db";
import {
  type Allowances,
  type BillingMeter,
  billingLabel,
  formatMoney,
  isSupportedLocale,
  type Locale,
} from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import type { EventHandler } from "./handlers/types.ts";

export const BILLING_DAY_QUEUE = "billing-day";
/** 02:10 India time, before the 02:30 reconciliation. */
export const BILLING_DAY_CRON = "10 2 * * *";
/** Stored webhooks are processed within a few seconds. */
export const BILLING_WEBHOOK_TICK_MS = 3000;

export interface BillingWorkerDeps {
  db: Db;
  env: BillingProviderEnv;
  store: BillingFileStore;
  encryption: EncryptionService;
  logger: Logger;
}

const money = (minor: bigint | string, locale: string) =>
  formatMoney(
    { amountMinor: BigInt(minor), currency: "INR" },
    { locale: (isSupportedLocale(locale) ? locale : "en") as Locale },
  );

async function allowancesOf(tx: TenantTx, orgId: string): Promise<Allowances | null> {
  const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
  if (!account) return null;
  const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id: account.planId } });
  return plan.allowances as Allowances;
}

/**
 * Billing handlers (Prompt 9). Each is idempotent: usage rows are unique per source event and
 * meter, alerts carry a dedupe key per event, links and PDFs are created once.
 */
export function createBillingHandlers(deps: BillingWorkerDeps): EventHandler[] {
  const base = deps.env.APP_BASE_URL;

  const usage = async (
    tx: TenantTx,
    orgId: string,
    eventId: string,
    meter: BillingMeter,
    quantity: number,
    costMinor: bigint,
    at: Date,
  ) => {
    const allowances = await allowancesOf(tx, orgId);
    if (!allowances || quantity <= 0) return;
    await recordUsage(tx, {
      orgId,
      meter,
      quantity,
      costMinor,
      sourceEventId: eventId,
      occurredAt: at,
      allowances,
    });
  };

  const aiTurn: EventHandler<"usage.ai_turn"> = {
    name: "billing.usage-ai-turn",
    eventType: "usage.ai_turn",
    async handle({ tx, event, payload }) {
      // Playground runs are tests by the team and are not billed.
      const turn = await tx.advisorTurn.findUnique({
        where: { id: payload.turnId },
        select: { session: { select: { channel: true } } },
      });
      if (turn?.session.channel === "PLAYGROUND") return;
      await usage(
        tx,
        event.organizationId!,
        event.id,
        "AI_TURNS",
        1,
        BigInt(payload.costMinor),
        event.createdAt,
      );
    },
  };

  const recorded: EventHandler<"usage.recorded"> = {
    name: "billing.usage-recorded",
    eventType: "usage.recorded",
    async handle({ tx, event, payload }) {
      const meter: BillingMeter | null =
        payload.kind === "VOICE_MINUTES"
          ? "VOICE_MINUTES"
          : payload.kind === "DOCUMENT_PAGES"
            ? "DOCUMENT_PAGES"
            : payload.kind === "CAMPAIGN_CONTACTS"
              ? "CAMPAIGN_SENDS"
              : null; // Journey steps are not metered (their messages cost from the wallet).
      if (!meter) return;
      await usage(
        tx,
        event.organizationId!,
        event.id,
        meter,
        payload.quantity,
        BigInt(payload.costMinor),
        event.createdAt,
      );
    },
  };

  const limit: EventHandler<"usage.limit_reached"> = {
    name: "billing.usage-alert",
    eventType: "usage.limit_reached",
    async handle({ tx, event, payload }) {
      const orgId = event.organizationId!;
      const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
      if (!account) return;
      const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id: account.planId } });
      const allowance = (plan.allowances as Allowances)[payload.meter];
      const rate = (plan.overageRates as Record<BillingMeter, number>)[payload.meter];
      const used = await tx.usageRecord.aggregate({
        where: { organizationId: orgId, period: payload.period, meter: payload.meter },
        _sum: { quantity: true },
      });
      await sendBillingAlert(tx, {
        orgId,
        text: payload.level === 80 ? "usage_80" : "usage_100",
        key: `usage:${payload.period}:${payload.meter}:${payload.level}`,
        link: `${base}/billing/usage`,
        vars: (locale) => ({
          meter: billingLabel(locale, payload.meter),
          used: String(used._sum.quantity ?? 0),
          allowance: String(allowance),
          detail: billingLabel(locale, rate > 0 ? "OVERAGE" : "STOPPED"),
        }),
      });
    },
  };

  const walletLow: EventHandler<"wallet.low"> = {
    name: "billing.wallet-alert",
    eventType: "wallet.low",
    async handle({ tx, event, payload }) {
      await sendBillingAlert(tx, {
        orgId: event.organizationId!,
        text: payload.empty ? "wallet_empty" : "wallet_low",
        key: `wallet:${event.id}`,
        link: `${base}/billing/wallet`,
        vars: (locale) => ({ balance: money(payload.balanceMinor, locale) }),
      });
    },
  };

  const blocked: EventHandler<"entitlement.blocked"> = {
    name: "billing.blocked-alert",
    eventType: "entitlement.blocked",
    async handle({ tx, event, payload }) {
      await sendBillingAlert(tx, {
        orgId: event.organizationId!,
        text: "entitlement_blocked",
        key: `blocked:${event.id}`,
        link: `${base}/billing`,
        vars: (locale) => ({
          action: billingLabel(locale, payload.action),
          reason: billingLabel(locale, payload.reason),
        }),
      });
    },
  };

  const restricted: EventHandler<"account.restricted"> = {
    name: "billing.restricted-alert",
    eventType: "account.restricted",
    async handle({ tx, event, payload }) {
      clearEntitlementCache(event.organizationId!);
      if (payload.status === "SUSPENDED") return; // Staff tell the company themselves.
      await sendBillingAlert(tx, {
        orgId: event.organizationId!,
        text: "account_restricted",
        key: `restricted:${event.id}`,
        link: `${base}/billing`,
        vars: (locale) => ({ reason: billingLabel(locale, payload.reason) }),
      });
    },
  };

  const restored: EventHandler<"account.restored"> = {
    name: "billing.restored-alert",
    eventType: "account.restored",
    async handle({ tx, event }) {
      clearEntitlementCache(event.organizationId!);
      await sendBillingAlert(tx, {
        orgId: event.organizationId!,
        text: "account_restored",
        key: `restored:${event.id}`,
        link: `${base}/billing`,
        vars: () => ({}),
      });
    },
  };

  const succeeded: EventHandler<"payment.succeeded"> = {
    name: "billing.payment-received",
    eventType: "payment.succeeded",
    async handle({ tx, event, payload }) {
      clearEntitlementCache(event.organizationId!);
      await sendBillingAlert(tx, {
        orgId: event.organizationId!,
        text: "payment_received",
        key: `paid:${payload.paymentId}`,
        link: `${base}/billing`,
        vars: (locale) => ({
          amount: money(payload.amountMinor, locale),
          detail: billingLabel(locale, payload.purpose === "TOPUP" ? "TOPUP" : "INVOICE_PAID"),
        }),
      });
    },
  };

  const failed: EventHandler<"payment.failed"> = {
    name: "billing.payment-failed",
    eventType: "payment.failed",
    async handle({ tx, event, payload }) {
      const p = await tx.billingPayment.findUnique({ where: { id: payload.paymentId } });
      if (!p) return;
      await sendBillingAlert(tx, {
        orgId: event.organizationId!,
        text: "payment_failed",
        key: `failed:${event.id}`,
        link: p.invoiceId ? `${base}/billing/invoices/${p.invoiceId}` : `${base}/billing/wallet`,
        vars: (locale) => ({ amount: money(p.amountMinor, locale) }),
      });
    },
  };

  return [
    aiTurn,
    recorded,
    limit,
    walletLow,
    blocked,
    restricted,
    restored,
    succeeded,
    failed,
  ] as EventHandler[];
}

/**
 * Work that calls the provider or writes files happens outside the outbox transaction: the
 * payment link (payment.requested) and the invoice PDF and email (invoice.issued,
 * credit_note.issued). These handlers only look up what is missing and do it after their
 * transaction; each step is idempotent, so a retry finishes the job without doing it twice.
 */
export function createBillingAfterCommit(deps: BillingWorkerDeps) {
  return {
    async paymentRequested(orgId: string, paymentId: string) {
      return createPaymentLinkFor(deps.db, { orgId, paymentId, env: deps.env });
    },
    async invoiceIssued(orgId: string, invoiceId: string) {
      await storeInvoicePdf(deps.db, {
        orgId,
        invoiceId,
        store: deps.store,
        encryption: deps.encryption,
      });
      return deps.db.withOrg(orgId, (tx) =>
        announceInvoice(tx, { orgId, invoiceId, appBaseUrl: deps.env.APP_BASE_URL }),
      );
    },
  };
}

/** Finds payments still waiting for a link and invoices waiting for their PDF or email. */
export async function runBillingTick(deps: BillingWorkerDeps) {
  const after = createBillingAfterCommit(deps);
  const webhooks = await processBillingWebhooks(deps.db);
  const pending = await deps.db.prisma.$queryRaw<
    Array<{ kind: string; organization_id: string; id: string }>
  >`SELECT * FROM billing_pending_work(50)`;
  let links = 0;
  let pdfs = 0;
  for (const row of pending) {
    try {
      if (row.kind === "LINK") {
        if (await after.paymentRequested(row.organization_id, row.id)) links++;
      } else {
        await after.invoiceIssued(row.organization_id, row.id);
        pdfs++;
      }
    } catch (err) {
      deps.logger.error({ err, kind: row.kind, id: row.id }, "billing work failed");
    }
  }
  return { webhooks: webhooks.length, links, pdfs };
}

/** The nightly billing look over every company (trial end, renewals, reminders, restriction). */
export async function runBillingDays(deps: BillingWorkerDeps, now = new Date()) {
  const rows = await deps.db.prisma.$queryRaw<Array<{ organization_id: string }>>`
    SELECT organization_id FROM billing_accounts_due(100000)`;
  let done = 0;
  for (const row of rows) {
    try {
      await deps.db.withOrg(row.organization_id, (tx) =>
        runBillingDay(tx, row.organization_id, { now, appBaseUrl: deps.env.APP_BASE_URL }),
      );
      done++;
    } catch (err) {
      deps.logger.error({ err, organizationId: row.organization_id }, "billing day failed");
    }
  }
  return done;
}
