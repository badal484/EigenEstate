/**
 * The payment path end to end against the test database: a webhook is verified over its raw
 * body before anything is stored, stored once (a replay is a duplicate), processed once by the
 * worker, events arriving out of order never undo a payment, the wallet is credited only by a
 * verified paid event, and invoice PDFs are stored encrypted.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createEncryptionService,
  type Db,
  envMasterKeyProvider,
  requestTopup,
  SYSTEM_ACTOR,
  walletBalance,
} from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import {
  buildRazorpayWebhook,
  createPaymentLinkFor,
  FAKE_WEBHOOK_SECRET,
  processBillingWebhooks,
  readInvoicePdf,
  receiveBillingWebhook,
  signWebhook,
  storeInvoicePdf,
} from "../src/index.ts";

let db: Db;
let orgId: string;
const env = {
  NODE_ENV: "test",
  MASTER_ENCRYPTION_KEY: "test-master-key-for-billing",
  APP_BASE_URL: "http://localhost:5173",
};
const encryption = createEncryptionService(
  envMasterKeyProvider({ current: env.MASTER_ENCRYPTION_KEY, currentVersion: 1 }),
);
const files = new Map<string, Uint8Array>();
const store = {
  put: async (key: string, bytes: Uint8Array) => void files.set(key, bytes),
  get: async (key: string) => files.get(key)!,
};

async function topup(credit: bigint) {
  const payment = await db.withOrg(orgId, (tx) =>
    requestTopup(tx, {
      orgId,
      creditMinor: credit,
      actor: SYSTEM_ACTOR,
      requestId: crypto.randomUUID(),
    }),
  );
  const link = await createPaymentLinkFor(db, { orgId, paymentId: payment.id, env });
  return { payment, link: { id: link!.linkId, url: link!.url } };
}

function webhook(
  event: "payment_link.paid" | "payment.failed",
  p: { payment: { id: string; amountMinor: bigint }; link: { id: string } },
  at: Date,
  options: { amount?: bigint; providerPaymentId?: string } = {},
) {
  return buildRazorpayWebhook({
    event,
    linkId: p.link.id,
    paymentId: options.providerPaymentId ?? `pay_fake_${p.payment.id.slice(0, 8)}`,
    ourPaymentId: p.payment.id,
    amountMinor: options.amount ?? p.payment.amountMinor,
    at,
  });
}

const receive = (rawBody: string, signature?: string, eventId?: string) =>
  receiveBillingWebhook(db, {
    provider: "FAKE",
    rawBody,
    signature: signature ?? signWebhook(rawBody, FAKE_WEBHOOK_SECRET),
    eventIdHeader: eventId,
    env,
  });

beforeAll(async () => {
  db = createTestDb();
  orgId = (await createTestOrganization(db, "Payments Co")).organization.id;
});
afterAll(async () => {
  await db?.disconnect();
});

describe("billing webhooks", () => {
  it("a bad signature is refused and nothing is stored or credited", async () => {
    const p = await topup(100_000n);
    const before = await db.withOrg(orgId, (tx) => walletBalance(tx, orgId));
    const body = webhook("payment_link.paid", p, new Date());
    expect(await receive(body, signWebhook(body, "wrong-secret"))).toEqual({
      ok: false,
      reason: "BAD_SIGNATURE",
    });
    expect(await receive(body, "")).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
    await processBillingWebhooks(db);
    expect(await db.withOrg(orgId, (tx) => walletBalance(tx, orgId))).toBe(before);
    // Razorpay without a configured secret refuses everything.
    expect(
      await receiveBillingWebhook(db, {
        provider: "RAZORPAY",
        rawBody: body,
        signature: signWebhook(body, FAKE_WEBHOOK_SECRET),
        eventIdHeader: undefined,
        env,
      }),
    ).toEqual({ ok: false, reason: "NOT_CONFIGURED" });
  });

  it("a verified paid webhook credits the wallet once, however often it is delivered", async () => {
    const p = await topup(100_000n);
    const before = await db.withOrg(orgId, (tx) => walletBalance(tx, orgId));
    const body = webhook("payment_link.paid", p, new Date());
    const first = await receive(body, undefined, `evt_${p.payment.id}_1`);
    const again = await receive(body, undefined, `evt_${p.payment.id}_1`);
    expect(first).toMatchObject({ ok: true, duplicate: false });
    expect(again).toMatchObject({ ok: true, duplicate: true });
    // A second delivery with a new event id is stored but changes nothing.
    await receive(body, undefined, `evt_${p.payment.id}_2`);
    const results = await processBillingWebhooks(db);
    expect(results.map((r) => r.result).sort()).toEqual(["ALREADY_PAID", "PAID"]);
    expect(await processBillingWebhooks(db)).toEqual([]);
    expect(await db.withOrg(orgId, (tx) => walletBalance(tx, orgId))).toBe(before + 100_000n);
  });

  it("a failure that arrives after the payment never undoes it", async () => {
    const p = await topup(50_000n);
    const paidAt = new Date("2026-12-07T06:00:00Z");
    await receive(webhook("payment_link.paid", p, paidAt), undefined, `evt_${p.payment.id}_paid`);
    await receive(
      webhook("payment.failed", p, new Date("2026-12-07T05:59:00Z"), {
        providerPaymentId: `pay_fake_e_${p.payment.id.slice(0, 8)}`,
      }),
      undefined,
      `evt_${p.payment.id}_failed`,
    );
    await processBillingWebhooks(db);
    const payment = await db.withOrg(orgId, (tx) =>
      tx.billingPayment.findUniqueOrThrow({ where: { id: p.payment.id } }),
    );
    expect(payment.status).toBe("PAID");
    // And a failure that arrives before a later success is replaced by it.
    const q = await topup(50_000n);
    await receive(
      webhook("payment.failed", q, new Date("2026-12-07T07:00:00Z"), {
        providerPaymentId: `pay_fake_t1_${q.payment.id.slice(0, 8)}`,
      }),
      undefined,
      `evt_${q.payment.id}_f`,
    );
    await processBillingWebhooks(db);
    await receive(
      webhook("payment_link.paid", q, new Date("2026-12-07T07:05:00Z"), {
        providerPaymentId: `pay_fake_t2_${q.payment.id.slice(0, 8)}`,
      }),
      undefined,
      `evt_${q.payment.id}_p`,
    );
    await processBillingWebhooks(db);
    expect(
      (
        await db.withOrg(orgId, (tx) =>
          tx.billingPayment.findUniqueOrThrow({ where: { id: q.payment.id } }),
        )
      ).status,
    ).toBe("PAID");
  });

  it("an amount that does not match is not credited", async () => {
    const p = await topup(50_000n);
    const before = await db.withOrg(orgId, (tx) => walletBalance(tx, orgId));
    await receive(
      webhook("payment_link.paid", p, new Date(), { amount: 1n }),
      undefined,
      `evt_${p.payment.id}_short`,
    );
    await processBillingWebhooks(db);
    expect(await db.withOrg(orgId, (tx) => walletBalance(tx, orgId))).toBe(before);
  });
});

describe("invoice PDF storage", () => {
  it("is stored encrypted with the company key, once, and read back only in the company", async () => {
    const invoice = await db.withOrg(orgId, (tx) =>
      tx.invoice.findFirstOrThrow({ where: { purpose: "WALLET_TOPUP" } }),
    );
    const key = await storeInvoicePdf(db, { orgId, invoiceId: invoice.id, store, encryption });
    expect(key).toBe(`billing/${orgId}/${invoice.id}.pdf.enc`);
    expect(
      await storeInvoicePdf(db, { orgId, invoiceId: invoice.id, store, encryption }),
    ).toBeNull();
    const sealed = files.get(key!)!;
    expect(Buffer.from(sealed.subarray(0, 5)).toString("latin1")).not.toBe("%PDF-");
    const plain = await db.withOrg(orgId, (tx) =>
      readInvoicePdf(tx, { orgId, pdfKey: key!, store, encryption }),
    );
    expect(plain.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});
