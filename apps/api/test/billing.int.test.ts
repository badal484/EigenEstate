/**
 * Billing API (Prompt 9): the owner sees and manages billing, other roles cannot (billing.view and
 * billing.manage are OWNER-only by default), another company gets "not found", a company without
 * the trial can only choose a plan and pay (ADR 0075), choosing a first plan makes a payment
 * request and the plan with its invoice starts once paid, the FAKE payment page pays it through the same signed
 * webhook path, the Razorpay webhook route refuses unsigned bodies, and staff actions are audited.
 */
import { createPaymentLinkFor, processBillingWebhooks, signWebhook } from "@eigen/billing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectStatus } from "./crm-helpers.ts";
import {
  api,
  Browser,
  companyWithOwner,
  enableTwoStep,
  errorCode,
  type IntApp,
  intApp,
  makePlatformAdmin,
  member,
  ownerQuery,
  person,
} from "./int-helpers.ts";

let t: IntApp;
let co: Awaited<ReturnType<typeof companyWithOwner>>;
let other: Awaited<ReturnType<typeof companyWithOwner>>;
const env = {
  NODE_ENV: "test",
  MASTER_ENCRYPTION_KEY: "test-master-key-for-billing",
  APP_BASE_URL: "http://localhost:5173",
};

beforeAll(async () => {
  t = await intApp();
  co = await companyWithOwner(t, "Billing Realty");
  other = await companyWithOwner(t, "Other Realty");
});
afterAll(async () => t?.close());

interface Plan {
  id: string;
  code: string;
}

describe("company billing", () => {
  it("the owner sees the trial, the ₹500 credit and the plans; the status is open to every member", async () => {
    const o = expectStatus(await co.ownerBrowser.get(api("/billing")), 200);
    expect(o.status).toMatchObject({ status: "TRIALING", planCode: "TRIAL", walletMinor: "50000" });
    expect(o.usage.map((u: { meter: string }) => u.meter)).toEqual([
      "AI_TURNS",
      "VOICE_MINUTES",
      "DOCUMENT_PAGES",
      "CAMPAIGN_SENDS",
    ]);
    const plans = expectStatus(await co.ownerBrowser.get(api("/billing/plans")), 200);
    expect(plans.items.map((p: Plan) => p.code)).toEqual(["STARTER", "GROWTH", "ENTERPRISE"]);
    const agent = await member(t, co.orgId, "AGENT");
    expect(expectStatus(await agent.browser.get(api("/billing/status")), 200).status).toBe(
      "TRIALING",
    );
  });

  it("without the trial, a new company can only choose a plan and pay; everything opens once paid (ADR 0075)", async () => {
    await ownerQuery("UPDATE platform_billing_config SET new_company_trial = false WHERE id = 1");
    let fresh: Awaited<ReturnType<typeof companyWithOwner>>;
    try {
      fresh = await companyWithOwner(t, "Unpaid Realty");
    } finally {
      await ownerQuery("UPDATE platform_billing_config SET new_company_trial = true WHERE id = 1");
    }
    const session = async () =>
      expectStatus(await fresh.ownerBrowser.get(api("/auth/session")), 200);
    expect((await session()).activeOrganization).toMatchObject({ awaitingPayment: true });
    expect(errorCode(await fresh.ownerBrowser.get(api("/crm/contacts")))).toBe("PAYMENT_REQUIRED");
    expect((await fresh.ownerBrowser.get(api("/crm/contacts"))).statusCode).toBe(402);
    expect(errorCode(await fresh.ownerBrowser.get(api("/team/members")))).toBe("PAYMENT_REQUIRED");
    // Open: billing, the company's own setup and the account.
    expect(expectStatus(await fresh.ownerBrowser.get(api("/billing/status")), 200)).toMatchObject({
      status: "AWAITING_PAYMENT",
      walletMinor: "0",
    });
    expectStatus(await fresh.ownerBrowser.get(api("/organization")), 200);
    const plans = expectStatus(await fresh.ownerBrowser.get(api("/billing/plans")), 200);
    const growth = plans.items.find((p: Plan) => p.code === "GROWTH");
    const chosen = expectStatus(
      await fresh.ownerBrowser.post(api("/billing/plan"), {
        planId: growth.id,
        interval: "YEARLY",
      }),
      200,
    );
    expect(chosen.effective).toBe("AFTER_PAYMENT");
    await createPaymentLinkFor(t.db, { orgId: fresh.orgId, paymentId: chosen.paymentId, env });
    const link = expectStatus(
      await fresh.ownerBrowser.get(api(`/billing/payments/${chosen.paymentId}`)),
      200,
    )
      .linkUrl.split("/")
      .pop();
    // Still closed after a failed attempt.
    expectStatus(
      await fresh.ownerBrowser.post(api(`/billing/fake-pay/${link}`), { outcome: "FAILED" }),
      200,
    );
    await processBillingWebhooks(t.db);
    expect(errorCode(await fresh.ownerBrowser.get(api("/crm/contacts")))).toBe("PAYMENT_REQUIRED");
    // Paid: the plan starts and every page opens.
    expectStatus(
      await fresh.ownerBrowser.post(api(`/billing/fake-pay/${link}`), { outcome: "PAID" }),
      200,
    );
    await processBillingWebhooks(t.db);
    expect((await session()).activeOrganization).toMatchObject({ awaitingPayment: false });
    expectStatus(await fresh.ownerBrowser.get(api("/crm/contacts")), 200);
    expect(expectStatus(await fresh.ownerBrowser.get(api("/billing/status")), 200)).toMatchObject({
      status: "ACTIVE",
      planCode: "GROWTH",
    });
  });

  it("other roles cannot see or change billing (OWNER only by default)", async () => {
    for (const role of ["ADMIN", "MANAGER", "AGENT", "VIEWER"] as const) {
      const m = await member(t, co.orgId, role);
      expect(errorCode(await m.browser.get(api("/billing")))).toBe("FORBIDDEN");
      expect(errorCode(await m.browser.get(api("/billing/invoices")))).toBe("FORBIDDEN");
      expect(
        errorCode(
          await m.browser.post(api("/billing/wallet/topup"), {
            creditMinor: "50000",
            requestId: crypto.randomUUID(),
          }),
        ),
      ).toBe("FORBIDDEN");
    }
  });

  it("checks the GSTIN and its state before saving billing details", async () => {
    const bad = await co.ownerBrowser.put(api("/billing/details"), {
      legalName: "Billing Realty Pvt Ltd",
      gstin: "29ABCDE1234F1Z0",
      stateCode: "29",
      address: "1 Test Road, Bengaluru",
      billingEmail: "billing@example.com",
    });
    expect(bad.statusCode).toBe(400);
    expectStatus(
      await co.ownerBrowser.put(api("/billing/details"), {
        legalName: "Billing Realty Pvt Ltd",
        gstin: null,
        stateCode: "27",
        address: "1 Test Road, Mumbai",
        billingEmail: "billing@example.com",
      }),
      200,
    );
  });

  it("choosing a plan asks for a payment; the FAKE page pays it through the signed webhook and only then the plan starts with its GST invoice", async () => {
    const plans = expectStatus(await co.ownerBrowser.get(api("/billing/plans")), 200);
    const starter = plans.items.find((p: Plan) => p.code === "STARTER");
    const chosen = expectStatus(
      await co.ownerBrowser.post(api("/billing/plan"), { planId: starter.id, interval: "MONTHLY" }),
      200,
    );
    // ADR 0075: nothing starts and no invoice exists before the payment.
    expect(chosen).toMatchObject({ effective: "AFTER_PAYMENT", invoiceId: null });
    expect(expectStatus(await co.ownerBrowser.get(api("/billing/invoices")), 200).items).toEqual(
      [],
    );
    expect(expectStatus(await co.ownerBrowser.get(api("/billing/status")), 200).status).toBe(
      "TRIALING",
    );

    // The worker creates the link; the payment screen then shows it.
    await createPaymentLinkFor(t.db, { orgId: co.orgId, paymentId: chosen.paymentId, env });
    const payment = expectStatus(
      await co.ownerBrowser.get(api(`/billing/payments/${chosen.paymentId}`)),
      200,
    );
    expect(payment.linkUrl).toMatch(/\/billing\/fake-pay\/plink_fake_/);
    const linkId = payment.linkUrl.split("/").pop();

    // Another company cannot pay or see it.
    expect(
      (await other.ownerBrowser.post(api(`/billing/fake-pay/${linkId}`), { outcome: "PAID" }))
        .statusCode,
    ).toBe(404);
    expect(
      (await other.ownerBrowser.get(api(`/billing/payments/${chosen.paymentId}`))).statusCode,
    ).toBe(404);

    expectStatus(
      await co.ownerBrowser.post(api(`/billing/fake-pay/${linkId}`), { outcome: "PAID" }),
      200,
    );
    // Nothing changes until the worker processes the stored webhook.
    expect(
      expectStatus(await co.ownerBrowser.get(api(`/billing/payments/${chosen.paymentId}`)), 200)
        .status,
    ).toBe("CREATED");
    await processBillingWebhooks(t.db);
    expect(
      expectStatus(await co.ownerBrowser.get(api(`/billing/payments/${chosen.paymentId}`)), 200)
        .status,
    ).toBe("PAID");
    expect(expectStatus(await co.ownerBrowser.get(api("/billing/status")), 200)).toMatchObject({
      status: "ACTIVE",
      planCode: "STARTER",
    });
    const paidPayment = expectStatus(
      await co.ownerBrowser.get(api(`/billing/payments/${chosen.paymentId}`)),
      200,
    );
    const invoice = expectStatus(
      await co.ownerBrowser.get(api(`/billing/invoices/${paidPayment.invoiceId}`)),
      200,
    );
    // Bengaluru supplier, Maharashtra customer: IGST, place of supply 27.
    expect(invoice).toMatchObject({
      purpose: "PLAN",
      placeOfSupply: "27",
      cgstMinor: "0",
      sgstMinor: "0",
      status: "PAID",
      dueMinor: "0",
      totalMinor: paidPayment.amountMinor,
    });
    expect(invoice.number).toMatch(/^EE\/\d{2}-\d{2}\/\d{6}$/);
    expect(BigInt(invoice.igstMinor)).toBeGreaterThan(0n);
    expect((await other.ownerBrowser.get(api(`/billing/invoices/${invoice.id}`))).statusCode).toBe(
      404,
    );
    expect(errorCode(await co.ownerBrowser.post(api(`/billing/invoices/${invoice.id}/pay`)))).toBe(
      "INVOICE_NOT_OPEN",
    );
    // The home checklist marks "Choose a plan" done.
    const org = expectStatus(await co.ownerBrowser.get(api("/organization")), 200);
    expect(JSON.stringify(org)).toContain("choose_plan");
  });

  it("a top-up quote adds GST; amounts outside the limits are refused", async () => {
    const q = expectStatus(
      await co.ownerBrowser.get(api("/billing/wallet/quote?creditMinor=100000")),
      200,
    );
    expect(q).toEqual({ creditMinor: "100000", taxMinor: "18000", totalMinor: "118000" });
    expect(errorCode(await co.ownerBrowser.get(api("/billing/wallet/quote?creditMinor=100")))).toBe(
      "BILLING_AMOUNT_INVALID",
    );
    const requestId = crypto.randomUUID();
    const a = expectStatus(
      await co.ownerBrowser.post(api("/billing/wallet/topup"), {
        creditMinor: "100000",
        requestId,
      }),
      200,
    );
    const b = expectStatus(
      await co.ownerBrowser.post(api("/billing/wallet/topup"), {
        creditMinor: "100000",
        requestId,
      }),
      200,
    );
    expect(a.id).toBe(b.id);
    expect(a).toMatchObject({
      amountMinor: "118000",
      walletCreditMinor: "100000",
      status: "CREATED",
    });
  });
});

describe("Razorpay webhook route", () => {
  it("refuses bodies without a valid signature (nothing is stored)", async () => {
    const body = JSON.stringify({ event: "payment_link.paid", created_at: 1, payload: {} });
    const before = (await ownerQuery("SELECT count(*)::int AS n FROM billing_webhook_events"))
      .rows[0].n;
    for (const signature of [undefined, "abc", signWebhook(body, "guess")]) {
      const res = await t.app.inject({
        method: "POST",
        url: api("/public/billing/webhooks/razorpay"),
        headers: {
          "content-type": "application/json",
          ...(signature ? { "x-razorpay-signature": signature } : {}),
        },
        payload: body,
      });
      expect(res.statusCode).toBe(401);
    }
    const after = (await ownerQuery("SELECT count(*)::int AS n FROM billing_webhook_events"))
      .rows[0].n;
    expect(after).toBe(before);
  });
});

describe("staff billing tools", () => {
  async function staff() {
    const user = await person(t.db, "Billing Staff");
    await makePlatformAdmin(user.id);
    const { code } = await enableTwoStep(t.db, user.id);
    const browser = new Browser(t.app);
    await browser.login(user.email);
    expectStatus(await browser.post(api("/auth/two-step"), { code: code() }), 200);
    return { user, browser };
  }

  it("is invisible to company owners", async () => {
    expect((await co.ownerBrowser.get(api("/platform/billing/companies"))).statusCode).toBe(404);
    expect(
      (
        await co.ownerBrowser.post(api(`/platform/billing/companies/${co.orgId}/credit`), {
          amountMinor: "100",
          reason: "Trying",
        })
      ).statusCode,
    ).toBe(404);
  });

  it("credits a wallet with a reason, issues a credit note and suspends, each recorded in the audit log", async () => {
    const s = await staff();
    const list = expectStatus(
      await s.browser.get(api("/platform/billing/companies?pageSize=100")),
      200,
    );
    expect(list.total).toBeGreaterThan(0);
    const before = expectStatus(
      await co.ownerBrowser.get(api("/billing/wallet")),
      200,
    ).balanceMinor;
    expectStatus(
      await s.browser.post(api(`/platform/billing/companies/${co.orgId}/credit`), {
        amountMinor: "25000",
        reason: "Goodwill for a test outage",
      }),
      200,
    );
    const afterCredit = expectStatus(await co.ownerBrowser.get(api("/billing/wallet")), 200);
    expect(BigInt(afterCredit.balanceMinor)).toBe(BigInt(before) + 25_000n);
    expect(afterCredit.entries[0]).toMatchObject({ reason: "MANUAL_CREDIT", kind: "CREDIT" });

    const invoices = expectStatus(await co.ownerBrowser.get(api("/billing/invoices")), 200);
    const plan = invoices.items.find(
      (i: { purpose: string; kind: string }) => i.purpose === "PLAN" && i.kind === "INVOICE",
    );
    const note = expectStatus(
      await s.browser.post(api(`/platform/billing/companies/${co.orgId}/credit-notes`), {
        invoiceId: plan.id,
        taxableMinor: "10000",
        reason: "Price correction (test)",
      }),
      200,
    );
    const cn = expectStatus(await co.ownerBrowser.get(api(`/billing/invoices/${note.id}`)), 200);
    expect(cn.number).toMatch(/^CN\//);
    // A credit note for another company's invoice is not found.
    expect(
      (
        await s.browser.post(api(`/platform/billing/companies/${other.orgId}/credit-notes`), {
          invoiceId: plan.id,
          taxableMinor: "100",
          reason: "Wrong company (test)",
        })
      ).statusCode,
    ).toBe(404);

    expectStatus(
      await s.browser.post(api(`/platform/billing/companies/${other.orgId}/suspend`), {
        suspended: true,
        reason: "Test suspension",
      }),
      200,
    );
    expect(expectStatus(await other.ownerBrowser.get(api("/billing/status")), 200).status).toBe(
      "SUSPENDED",
    );
    expectStatus(
      await s.browser.post(api(`/platform/billing/companies/${other.orgId}/suspend`), {
        suspended: false,
        reason: null,
      }),
      200,
    );
    const audit = (
      await ownerQuery(
        "SELECT action FROM platform_audit_events WHERE admin_user_id = $1 ORDER BY created_at",
        [s.user.id],
      )
    ).rows.map((r: { action: string }) => r.action);
    expect(
      audit.filter((a: string) => a.startsWith("platform.billing")).length,
    ).toBeGreaterThanOrEqual(4);
  });

  it("saves a plan as a new version and stores Razorpay secrets encrypted (never returned)", async () => {
    const s = await staff();
    const plans = expectStatus(await s.browser.get(api("/platform/billing/plans")), 200);
    const starter = plans.items.find(
      (p: { code: string; isPublic: boolean }) => p.code === "STARTER" && p.isPublic,
    );
    const saved = expectStatus(
      await s.browser.post(api("/platform/billing/plans"), {
        code: "STARTER",
        name: starter.name,
        monthlyPriceMinor: "349900",
        yearlyPriceMinor: starter.yearlyPriceMinor,
        includedSeats: starter.includedSeats,
        extraSeatMinor: starter.extraSeatMinor,
        includedNumbers: 0,
        extraNumberMinor: "74900",
        allowances: starter.allowances,
        overageRates: starter.overageRates,
        features: starter.features,
        trialDays: 0,
        isPublic: true,
        sortOrder: 1,
      }),
      200,
    );
    expect(saved.version).toBe(starter.version + 1);
    expect(saved).toMatchObject({ includedNumbers: 0, extraNumberMinor: "74900" });
    const config = expectStatus(await s.browser.get(api("/platform/billing/config")), 200);
    const res = await s.browser.put(api("/platform/billing/config"), {
      legalName: config.legalName,
      gstin: null,
      stateCode: config.stateCode,
      address: config.address,
      email: config.email,
      provider: "FAKE",
      razorpayKeyId: "rzp_test_ABCDEF123456",
      razorpayKeySecret: "test-secret-not-real-123",
      razorpayWebhookSecret: "test-webhook-not-real-123",
      lowBalanceMinor: config.lowBalanceMinor,
      graceCreditMinor: config.graceCreditMinor,
      graceDays: config.graceDays,
      trialCreditMinor: config.trialCreditMinor,
    });
    const view = expectStatus(res, 200);
    expect(JSON.stringify(view)).not.toContain("test-secret-not-real");
    expect(view.razorpayKeySecretHint).toBe("set");
    const stored = (
      await ownerQuery("SELECT razorpay_key_secret_enc AS s FROM platform_billing_config")
    ).rows[0].s;
    expect(stored).toMatch(/^penc:v1:/);
    // Put the test database back (other tests expect no Razorpay keys).
    await ownerQuery(
      "UPDATE platform_billing_config SET razorpay_key_id = NULL, razorpay_key_secret_enc = NULL, razorpay_webhook_secret_enc = NULL",
    );
    // Revert the price change for other test files.
    await ownerQuery("UPDATE billing_plans SET is_public = (version = $1) WHERE code = 'STARTER'", [
      starter.version,
    ]);
  });
});
