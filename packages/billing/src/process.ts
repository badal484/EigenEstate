import {
  applyPaymentEvent,
  attachPaymentLink,
  type Db,
  type EncryptionService,
  formatInvoiceForPdf,
  type PaymentEventResult,
  platformBillingConfig,
  sendBillingAlert,
  type TenantTx,
} from "@eigen/db";
import {
  calendarDateFromDb,
  formatCalendarDate,
  formatMoney,
  isSupportedLocale,
} from "@eigen/shared";
import { renderInvoicePdf } from "./pdf.ts";
import { type BillingProviderEnv, paymentProviderFor, webhookSecretFor } from "./provider.ts";
import { parseRazorpayWebhook, verifyWebhookSignature, webhookEventId } from "./webhook.ts";

/** The encrypted file store (the same one documents use). */
export interface BillingFileStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
}

export type WebhookReceipt =
  | { ok: false; reason: "BAD_SIGNATURE" | "NOT_CONFIGURED" }
  | { ok: true; id: string; duplicate: boolean };

/**
 * A provider webhook arrives (API). The signature is checked against the RAW body first; only a
 * verified delivery is stored, exactly as received, and a repeated event id is stored once. It is
 * processed later by the worker (never in the request).
 */
export async function receiveBillingWebhook(
  db: Db,
  input: {
    provider: "RAZORPAY" | "FAKE";
    rawBody: string;
    signature: string | undefined;
    eventIdHeader: string | undefined;
    env: Pick<BillingProviderEnv, "NODE_ENV" | "MASTER_ENCRYPTION_KEY">;
  },
): Promise<WebhookReceipt> {
  const tx = db.prisma as unknown as TenantTx;
  const secret = await webhookSecretFor(tx, input.provider, input.env);
  if (!secret) return { ok: false, reason: "NOT_CONFIGURED" };
  if (!verifyWebhookSignature(input.rawBody, input.signature, secret)) {
    return { ok: false, reason: "BAD_SIGNATURE" };
  }
  let eventType = "unknown";
  try {
    eventType = String((JSON.parse(input.rawBody) as { event?: unknown }).event ?? "unknown");
  } catch {
    /* stored as unknown; the worker ignores it */
  }
  const eventId = webhookEventId(input.eventIdHeader, input.rawBody);
  const rows = await db.prisma.$queryRaw<Array<{ id: string; duplicate: boolean }>>`
    SELECT * FROM billing_webhook_store(${input.provider}, ${eventId}, ${eventType}, true, ${input.rawBody})`;
  return { ok: true, id: rows[0]!.id, duplicate: rows[0]!.duplicate };
}

/**
 * The worker processes stored webhooks: each in its company (found from the payment link or
 * payment), once. Unknown payments and events we do not use are marked IGNORED.
 */
export async function processBillingWebhooks(
  db: Db,
  options: { limit?: number; maxAttempts?: number; now?: Date } = {},
): Promise<Array<{ id: string; result: PaymentEventResult | "IGNORED" | "FAILED" }>> {
  const claimed = await db.prisma.$queryRaw<
    Array<{
      id: string;
      provider: string;
      event_id: string;
      event_type: string;
      raw_body: string;
      received_at: Date;
    }>
  >`SELECT * FROM billing_webhook_claim(${options.limit ?? 20}::int, ${options.maxAttempts ?? 8}::int)`;
  const out: Array<{ id: string; result: PaymentEventResult | "IGNORED" | "FAILED" }> = [];
  for (const w of claimed) {
    const finish = (status: string, org: string | null, error: string | null) =>
      db.prisma
        .$executeRaw`SELECT billing_webhook_finish(${w.id}::uuid, ${status}, ${org}::uuid, ${error})`;
    try {
      const event = parseRazorpayWebhook(w.raw_body, w.provider === "FAKE" ? "FAKE" : "RAZORPAY");
      if (!event) {
        await finish("IGNORED", null, `unused event ${w.event_type}`);
        out.push({ id: w.id, result: "IGNORED" });
        continue;
      }
      const owner = await db.prisma.$queryRaw<Array<{ org: string | null }>>`
        SELECT billing_payment_owner(${event.linkId}, ${event.providerPaymentId}, ${event.ourPaymentId ?? null}::uuid) AS org`;
      const orgId = owner[0]?.org ?? null;
      if (!orgId) {
        await finish("IGNORED", null, "unknown payment");
        out.push({ id: w.id, result: "IGNORED" });
        continue;
      }
      const result = await db.withOrg(orgId, (tx) =>
        applyPaymentEvent(tx, orgId, event, { now: options.now }),
      );
      await finish(
        result === "UNKNOWN" ? "IGNORED" : "PROCESSED",
        orgId,
        result === "PAID" ? null : result,
      );
      out.push({ id: w.id, result });
    } catch (err) {
      await finish("FAILED", null, (err as Error).message);
      out.push({ id: w.id, result: "FAILED" });
    }
  }
  return out;
}

/**
 * Creates the provider's payment link for a payment request (payment.requested). The provider is
 * called outside any transaction; the link is stored afterwards. Idempotent: a stored link is
 * kept, and the provider reuses the link for the same payment id.
 */
export async function createPaymentLinkFor(
  db: Db,
  input: { orgId: string; paymentId: string; env: BillingProviderEnv },
): Promise<{ linkId: string; url: string } | null> {
  const loaded = await db.withOrg(input.orgId, async (tx) => {
    const payment = await tx.billingPayment.findUnique({ where: { id: input.paymentId } });
    if (!payment || payment.providerLinkId || payment.status === "PAID") return null;
    const [org, account, invoice, provider] = await Promise.all([
      tx.organization.findUniqueOrThrow({ where: { id: input.orgId } }),
      tx.billingAccount.findUniqueOrThrow({ where: { organizationId: input.orgId } }),
      payment.invoiceId ? tx.invoice.findUnique({ where: { id: payment.invoiceId } }) : null,
      paymentProviderFor(tx, input.env),
    ]);
    return { payment, org, account, invoice, provider };
  });
  if (!loaded) return null;
  const { payment, org, account, invoice, provider } = loaded;
  const link = await provider.createPaymentLink({
    paymentId: payment.id,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    description: invoice
      ? `Eigen Estate invoice ${invoice.number}`
      : payment.purpose === "PLAN_START"
        ? "Eigen Estate plan: first payment"
        : "Eigen Estate wallet top-up",
    customer: { name: account.legalName ?? org.name, email: account.billingEmail },
    callbackUrl: `${input.env.APP_BASE_URL}/billing`,
  });
  await db.withOrg(input.orgId, (tx) =>
    attachPaymentLink(tx, { paymentId: payment.id, linkId: link.id, url: link.url }),
  );
  return { linkId: link.id, url: link.url };
}

/** Renders the invoice PDF, encrypts it with the company key and stores it. Idempotent. */
export async function storeInvoicePdf(
  db: Db,
  input: {
    orgId: string;
    invoiceId: string;
    store: BillingFileStore;
    encryption: EncryptionService;
  },
): Promise<string | null> {
  const prepared = await db.withOrg(input.orgId, async (tx) => {
    const invoice = await tx.invoice.findUnique({ where: { id: input.invoiceId } });
    if (!invoice || invoice.pdfKey) return null;
    const config = await platformBillingConfig(tx);
    const original = invoice.creditNoteForId
      ? await tx.invoice.findUnique({ where: { id: invoice.creditNoteForId } })
      : null;
    const bytes = await renderInvoicePdf({
      ...formatInvoiceForPdf(invoice),
      gstRateBp: config.gstRateBp,
      creditNoteFor: original?.number ?? null,
      hindiLabel: true,
    });
    return { sealed: await input.encryption.encryptBytes(tx, input.orgId, bytes), invoice };
  });
  if (!prepared) return null;
  const key = `billing/${input.orgId}/${input.invoiceId}.pdf.enc`;
  await input.store.put(key, prepared.sealed);
  await db.withOrg(input.orgId, (tx) =>
    tx.invoice.updateMany({ where: { id: input.invoiceId, pdfKey: null }, data: { pdfKey: key } }),
  );
  return key;
}

/** The decrypted PDF of an invoice the caller can see (null: not stored yet). */
export async function readInvoicePdf(
  tx: TenantTx,
  input: { orgId: string; pdfKey: string; store: BillingFileStore; encryption: EncryptionService },
): Promise<Buffer> {
  const sealed = await input.store.get(input.pdfKey);
  return input.encryption.decryptBytes(tx, input.orgId, sealed);
}

/** Emails the billing people that an invoice is ready (once per invoice). */
export async function announceInvoice(
  tx: TenantTx,
  input: { orgId: string; invoiceId: string; appBaseUrl: string },
): Promise<number> {
  const invoice = await tx.invoice.findUnique({ where: { id: input.invoiceId } });
  if (!invoice || invoice.pdfSentAt || invoice.kind !== "INVOICE") return 0;
  const link = `${input.appBaseUrl}/billing/invoices/${invoice.id}`;
  const sent = await sendBillingAlert(tx, {
    orgId: input.orgId,
    text: "invoice_issued",
    key: `invoice:${invoice.id}`,
    link,
    vars: (locale) => ({
      number: invoice.number,
      amount: formatMoney(
        { amountMinor: invoice.totalMinor, currency: "INR" },
        { locale: locale as "en" },
      ),
      due: formatCalendarDate(
        calendarDateFromDb(invoice.dueDate),
        isSupportedLocale(locale) ? locale : "en",
      ),
      link,
    }),
  });
  await tx.invoice.update({ where: { id: invoice.id }, data: { pdfSentAt: new Date() } });
  return sent;
}
