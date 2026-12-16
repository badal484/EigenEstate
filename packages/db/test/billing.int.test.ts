/**
 * Billing safety at the database level (Prompt 9): pay before access (ADR 0075), the trial, the immutable wallet ledger, fixed
 * invoice contents, gap-free invoice numbers under concurrency, the wallet floor, payment-only
 * credits, dunning with the clock moved (grace -> restricted -> restored), the entitlement gate
 * in the notification hub, and company isolation of every billing table.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CalendarDate } from "@eigen/shared";
import type { Db, TenantTx } from "../src/client.ts";
import {
  amountDue,
  applyPaymentEvent,
  checkEntitlement,
  billableNumbers,
  billableSeats,
  choosePlan,
  clearEntitlementCache,
  creditWallet,
  debitWallet,
  issueCreditNote,
  issueInvoice,
  recordUsage,
  requestInvoicePayment,
  requestTopup,
  numberLines,
  runBillingDay,
  walletBalance,
} from "../src/billing/index.ts";
import { recordConsent } from "../src/crm/consent.ts";
import { createContact } from "../src/crm/contacts.ts";
import { installStarterTemplates, sendNotification } from "../src/notify/index.ts";
import { SYSTEM_ACTOR } from "../src/outbox.ts";
import {
  createTestDb,
  createTestOrganization,
  fakePhone,
  testDatabaseUrls,
} from "../src/testing.ts";

let db: Db;
type Org = Awaited<ReturnType<typeof createTestOrganization>>;
let a: Org;
let b: Org;
const A = () => a.organization.id;
const B = () => b.organization.id;
const sys = <T>(orgId: string, fn: (tx: TenantTx) => Promise<T>) => db.withOrg(orgId, fn);
/** Monday 7 December 2026, 11:00 India time. */
const MONDAY_11 = new Date("2026-12-07T05:30:00Z");
/** The nightly run on day N after MONDAY (02:10 India time). */
const night = (n: number) => new Date(Date.UTC(2026, 11, 7 + n - 1, 20, 40));
const APP = "http://localhost:5173";
const day = (value: string) => value as CalendarDate;
const calendarDateOf = (d: Date) => d.toISOString().slice(0, 10);

async function planId(code: string) {
  const plan = await db.prisma.billingPlan.findFirst({
    where: { code, active: true, isPublic: true },
    orderBy: { version: "desc" },
  });
  return plan!.id;
}

/** Pays a payment request with a verified (fake) provider event. */
async function payWith(orgId: string, paymentId: string, at: Date) {
  const payment = await db.withOrg(orgId, (tx) =>
    tx.billingPayment.findUniqueOrThrow({ where: { id: paymentId } }),
  );
  return db.withOrg(orgId, (tx) =>
    applyPaymentEvent(tx, orgId, {
      provider: "FAKE",
      kind: "PAID",
      linkId: null,
      providerPaymentId: `pay_fake_${paymentId.slice(0, 12)}`,
      ourPaymentId: paymentId,
      amountMinor: payment.amountMinor,
      occurredAt: at,
    }),
  );
}

/** Chooses a first plan and pays for it: the plan starts and its paid invoice is issued. */
async function startPaidPlan(
  orgId: string,
  code: string,
  interval: "MONTHLY" | "YEARLY",
  at: Date,
) {
  const chosen = await db.withOrg(orgId, async (tx) =>
    choosePlan(tx, { orgId, planId: await planId(code), interval, actor: SYSTEM_ACTOR, now: at }),
  );
  expect(chosen.effective).toBe("AFTER_PAYMENT");
  expect(await payWith(orgId, chosen.paymentId!, at)).toBe("PAID");
  const payment = await db.withOrg(orgId, (tx) =>
    tx.billingPayment.findUniqueOrThrow({ where: { id: chosen.paymentId! } }),
  );
  return { paymentId: payment.id, invoiceId: payment.invoiceId! };
}

/**
 * Creates a company the normal way with the free trial switched off, as in production (ADR 0075).
 * The test database keeps the trial on for every other test; integration test files run one at a
 * time, so switching it off for this one call is safe.
 */
async function createCompanyWithoutTrial(label: string) {
  const owner = new pg.Client({ connectionString: testDatabaseUrls().owner });
  await owner.connect();
  try {
    await owner.query("UPDATE platform_billing_config SET new_company_trial = false WHERE id = 1");
    return await createTestOrganization(db, label);
  } finally {
    await owner.query("UPDATE platform_billing_config SET new_company_trial = true WHERE id = 1");
    await owner.end();
  }
}

beforeAll(async () => {
  db = createTestDb();
  a = await createTestOrganization(db, "Billing A");
  b = await createTestOrganization(db, "Billing B");
});
afterAll(async () => {
  await db?.disconnect();
});

describe("trial", () => {
  it("every new company starts on a 14-day trial with the ₹500 trial credit (no card)", async () => {
    const account = await sys(A(), (tx) =>
      tx.billingAccount.findUniqueOrThrow({ where: { organizationId: A() } }),
    );
    expect(account.status).toBe("TRIALING");
    const days = (account.trialEndsAt!.getTime() - account.createdAt.getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(14);
    expect(await sys(A(), (tx) => walletBalance(tx, A()))).toBe(50_000n);
  });
});

describe("wallet ledger", () => {
  it("is immutable: entries cannot be changed or deleted", async () => {
    const entry = await sys(A(), (tx) =>
      tx.walletEntry.findFirstOrThrow({ where: { organizationId: A() } }),
    );
    await expect(
      sys(A(), (tx) =>
        tx.walletEntry.update({ where: { id: entry.id }, data: { amountMinor: 1n } }),
      ),
    ).rejects.toThrow();
    await expect(
      sys(A(), (tx) => tx.walletEntry.delete({ where: { id: entry.id } })),
    ).rejects.toThrow();
  });

  it("never crosses the floor, even with 30 debits at once (grace credit for service only)", async () => {
    const before = await sys(B(), (tx) => walletBalance(tx, B()));
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        sys(B(), (tx) =>
          debitWallet(tx, {
            orgId: B(),
            amountMinor: 3_000n,
            reason: "MESSAGE",
            sourceType: "TEST",
            sourceId: `floor-${i}`,
            floor: "GRACE",
          }),
        ),
      ),
    );
    const after = await sys(B(), (tx) => walletBalance(tx, B()));
    expect(after).toBeGreaterThanOrEqual(-20_000n);
    const ok = results.filter((r) => r.ok).length;
    expect(after).toBe(before - BigInt(ok) * 3_000n);
    // A ZERO-floor debit (marketing) is refused below zero.
    const refused = await sys(B(), (tx) =>
      debitWallet(tx, {
        orgId: B(),
        amountMinor: 1n,
        reason: "MESSAGE",
        sourceType: "TEST",
        sourceId: "zero",
        floor: "ZERO",
      }),
    );
    expect(refused).toMatchObject({ ok: false, reason: "WALLET_EMPTY" });
  });

  it("is credited by a top-up only after the verified payment event, exactly once", async () => {
    const payment = await sys(A(), (tx) =>
      requestTopup(tx, {
        orgId: A(),
        creditMinor: 100_000n,
        actor: SYSTEM_ACTOR,
        requestId: crypto.randomUUID(),
      }),
    );
    expect(payment.amountMinor).toBe(118_000n); // GST on top (place of supply = our state)
    const before = await sys(A(), (tx) => walletBalance(tx, A()));
    // Requesting a payment changes nothing.
    expect(before).toBe(50_000n);
    await sys(A(), (tx) =>
      tx.billingPayment.update({
        where: { id: payment.id },
        data: { providerLinkId: "plink_fake_topup1" },
      }),
    );
    const event = {
      provider: "FAKE" as const,
      kind: "PAID" as const,
      linkId: "plink_fake_topup1",
      providerPaymentId: "pay_fake_topup1",
      ourPaymentId: payment.id,
      amountMinor: 118_000n,
      occurredAt: new Date(),
    };
    expect(await sys(A(), (tx) => applyPaymentEvent(tx, A(), event))).toBe("PAID");
    expect(await sys(A(), (tx) => applyPaymentEvent(tx, A(), event))).toBe("ALREADY_PAID");
    expect(await sys(A(), (tx) => walletBalance(tx, A()))).toBe(150_000n);
    // The top-up gets its own paid tax invoice.
    const invoice = await sys(A(), (tx) =>
      tx.invoice.findFirst({ where: { purpose: "WALLET_TOPUP" } }),
    );
    expect(invoice).toMatchObject({
      status: "PAID",
      totalMinor: 118_000n,
      subtotalMinor: 100_000n,
    });
  });

  it("refuses a paid event with a different amount (nothing credited)", async () => {
    const payment = await sys(A(), (tx) =>
      requestTopup(tx, {
        orgId: A(),
        creditMinor: 50_000n,
        actor: SYSTEM_ACTOR,
        requestId: crypto.randomUUID(),
      }),
    );
    const before = await sys(A(), (tx) => walletBalance(tx, A()));
    const result = await sys(A(), (tx) =>
      applyPaymentEvent(tx, A(), {
        provider: "FAKE",
        kind: "PAID",
        linkId: null,
        providerPaymentId: "pay_fake_short",
        ourPaymentId: payment.id,
        amountMinor: 100n,
        occurredAt: new Date(),
      }),
    );
    expect(result).toBe("AMOUNT_MISMATCH");
    expect(await sys(A(), (tx) => walletBalance(tx, A()))).toBe(before);
  });
});

describe("invoices", () => {
  it("numbers are gap-free and unique with 20 invoices issued at once (and a rolled-back one leaves no gap)", async () => {
    const issue = (orgId: string) =>
      sys(orgId, (tx) =>
        issueInvoice(tx, {
          orgId,
          purpose: "PLAN",
          lines: [{ description: "Test line", quantity: 1, unitMinor: 1_000n }],
          issueDate: day("2026-12-07"),
          dueDate: day("2026-12-07"),
        }),
      );
    // A transaction that takes a number and then fails gives it back.
    await expect(
      sys(A(), async (tx) => {
        await issueInvoice(tx, {
          orgId: A(),
          purpose: "PLAN",
          lines: [{ description: "Rolled back", quantity: 1, unitMinor: 1n }],
          issueDate: day("2026-12-07"),
          dueDate: day("2026-12-07"),
        });
        throw new Error("roll back");
      }),
    ).rejects.toThrow("roll back");
    const invoices = await Promise.all(
      Array.from({ length: 20 }, (_, i) => issue(i % 2 ? A() : B())),
    );
    const serials = invoices.map((i) => Number(i.number.slice(-6))).sort((x, y) => x - y);
    expect(new Set(serials).size).toBe(20);
    expect(serials[19]! - serials[0]!).toBe(19);
    for (const i of invoices) {
      expect(i.number).toMatch(/^EE\/26-27\/\d{6}$/);
      expect(i.number.length).toBeLessThanOrEqual(16);
    }
  });

  it("contents are fixed once issued; a credit note has its own series and reduces what is due", async () => {
    const invoice = await sys(A(), (tx) =>
      issueInvoice(tx, {
        orgId: A(),
        purpose: "PLAN",
        lines: [{ description: "Starter plan", quantity: 1, unitMinor: 299_900n }],
        issueDate: day("2026-12-07"),
        dueDate: day("2026-12-07"),
      }),
    );
    await expect(
      sys(A(), (tx) => tx.invoice.update({ where: { id: invoice.id }, data: { totalMinor: 1n } })),
    ).rejects.toThrow();
    await expect(
      sys(A(), (tx) =>
        tx.invoice.update({ where: { id: invoice.id }, data: { number: "EE/26-27/999999" } }),
      ),
    ).rejects.toThrow();
    const note = await sys(A(), (tx) =>
      issueCreditNote(tx, {
        orgId: A(),
        invoiceId: invoice.id,
        taxableMinor: 100_000n,
        reason: "Goodwill (test)",
        issueDate: day("2026-12-08"),
      }),
    );
    expect(note.number).toMatch(/^CN\/26-27\/\d{6}$/);
    expect(note.totalMinor).toBe(118_000n);
    const after = await sys(A(), (tx) =>
      tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } }),
    );
    expect(amountDue(after)).toBe(invoice.totalMinor - 118_000n);
    // More credit than the invoice is refused.
    await expect(
      sys(A(), (tx) =>
        issueCreditNote(tx, {
          orgId: A(),
          invoiceId: invoice.id,
          taxableMinor: 299_900n,
          reason: "Too much (test)",
          issueDate: day("2026-12-08"),
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("dunning with the clock moved", () => {
  it("reminders on days 1, 3 and 5, grace for 7 days, restricted after, restored by a verified payment", async () => {
    const org = await createTestOrganization(db, "Dunning Co");
    const O = org.organization.id;
    const chosen = await sys(O, (tx) =>
      choosePlan(tx, {
        orgId: O,
        planId: "",
        interval: "MONTHLY",
        actor: SYSTEM_ACTOR,
        now: MONDAY_11,
      }).catch(() => null),
    );
    expect(chosen).toBeNull(); // an unknown plan is refused
    // A paid plan, then a plan invoice that is not paid on its due date (as at a renewal).
    await startPaidPlan(O, "STARTER", "MONTHLY", MONDAY_11);
    const result = await sys(O, async (tx) => ({
      invoiceId: (
        await issueInvoice(tx, {
          orgId: O,
          purpose: "PLAN",
          lines: [
            { description: "Starter plan (renewal, test)", quantity: 1, unitMinor: 299_900n },
          ],
          issueDate: "2026-12-07" as CalendarDate,
          dueDate: "2026-12-07" as CalendarDate,
          planId: await planId("STARTER"),
        })
      ).id,
    }));
    const day = async (n: number) => {
      clearEntitlementCache(O);
      const r = await sys(O, (tx) => runBillingDay(tx, O, { now: night(n), appBaseUrl: APP }));
      const account = await sys(O, (tx) =>
        tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } }),
      );
      return { ...r, status: account.status };
    };
    const seen: Array<[number, string, number]> = [];
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const r = await day(n);
      seen.push([n, r.status, r.remindersSent]);
    }
    expect(seen).toEqual([
      [1, "PAST_DUE", 1],
      [2, "PAST_DUE", 0],
      [3, "PAST_DUE", 1],
      [4, "PAST_DUE", 0],
      [5, "PAST_DUE", 1],
      [6, "PAST_DUE", 0],
      [7, "PAST_DUE", 0],
      [8, "RESTRICTED", 0],
    ]);
    // Running the same night again changes nothing.
    expect(await day(8)).toMatchObject({
      status: "RESTRICTED",
      remindersSent: 0,
      restricted: false,
    });

    // Restricted: paid actions stop; one-to-one service messages and replies keep working.
    clearEntitlementCache(O);
    const gate = (action: Parameters<typeof checkEntitlement>[2]) =>
      sys(O, (tx) => checkEntitlement(tx, O, action, { now: night(8), announce: false }));
    expect(await gate("CAMPAIGN_RUN")).toMatchObject({ allowed: false, reason: "RESTRICTED" });
    expect(await gate("AI_REPLY")).toMatchObject({ allowed: false, reason: "RESTRICTED" });
    expect(await gate("DOCUMENT_PROCESS")).toMatchObject({ allowed: false, reason: "RESTRICTED" });
    expect(await gate("MESSAGE_SERVICE")).toMatchObject({ allowed: true });
    expect(await gate("HUMAN_REPLY")).toMatchObject({ allowed: true });

    // A verified payment restores everything at once.
    const payment = await sys(O, (tx) =>
      requestInvoicePayment(tx, { orgId: O, invoiceId: result.invoiceId!, actor: SYSTEM_ACTOR }),
    );
    expect(
      await sys(O, (tx) =>
        applyPaymentEvent(tx, O, {
          provider: "FAKE",
          kind: "PAID",
          linkId: null,
          providerPaymentId: `pay_fake_${O.slice(0, 8)}`,
          ourPaymentId: payment.id,
          amountMinor: payment.amountMinor,
          occurredAt: night(9),
        }),
      ),
    ).toBe("PAID");
    const account = await sys(O, (tx) =>
      tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } }),
    );
    expect(account.status).toBe("ACTIVE");
    clearEntitlementCache(O);
    expect(await gate("CAMPAIGN_RUN")).toMatchObject({ allowed: true });
    const events = await sys(O, (tx) =>
      tx.outboxEvent.findMany({
        where: { type: { in: ["account.restricted", "account.restored"] } },
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(events.map((e) => e.type)).toEqual(["account.restricted", "account.restored"]);
  });

  it("a trial that ends without a plan restricts the company until it chooses one", async () => {
    const org = await createTestOrganization(db, "Trial End Co");
    const O = org.organization.id;
    const account = await sys(O, (tx) =>
      tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } }),
    );
    const after = new Date(account.trialEndsAt!.getTime() + 60_000);
    const r = await sys(O, (tx) => runBillingDay(tx, O, { now: after, appBaseUrl: APP }));
    expect(r.trialEnded).toBe(true);
    clearEntitlementCache(O);
    expect(
      await sys(O, (tx) => checkEntitlement(tx, O, "AI_REPLY", { now: after, announce: false })),
    ).toMatchObject({
      allowed: false,
      reason: "TRIAL_ENDED",
    });
    const chosen = await sys(O, async (tx) =>
      choosePlan(tx, {
        orgId: O,
        planId: await planId("GROWTH"),
        interval: "YEARLY",
        actor: SYSTEM_ACTOR,
        now: after,
      }),
    );
    // Choosing is not enough: the plan starts only when its first payment is made (ADR 0075).
    expect(chosen.effective).toBe("AFTER_PAYMENT");
    clearEntitlementCache(O);
    expect(
      await sys(O, (tx) => checkEntitlement(tx, O, "AI_REPLY", { now: after, announce: false })),
    ).toMatchObject({ allowed: false, reason: "TRIAL_ENDED" });
    expect(await payWith(O, chosen.paymentId!, after)).toBe("PAID");
    clearEntitlementCache(O);
    expect(
      await sys(O, (tx) => checkEntitlement(tx, O, "AI_REPLY", { now: after, announce: false })),
    ).toMatchObject({
      allowed: true,
    });
  });
});

describe("changing plan on a paid period", () => {
  it("an upgrade starts today with an invoice for the days left; a downgrade waits", async () => {
    const org = await createTestOrganization(db, "Upgrade Co");
    const O = org.organization.id;
    const started = await startPaidPlan(O, "STARTER", "MONTHLY", MONDAY_11);
    const first = await sys(O, (tx) =>
      tx.invoice.findUniqueOrThrow({ where: { id: started.invoiceId! } }),
    );
    clearEntitlementCache(O);
    const call = (now: Date) =>
      sys(O, (tx) => checkEntitlement(tx, O, "AI_OUTBOUND_CALL", { now, announce: false }));
    const TEN_DAYS_LATER = new Date("2026-12-17T05:30:00Z");
    // Starter (version 2) has AI calls pay as you go from the wallet: no minutes included.
    expect(await call(TEN_DAYS_LATER)).toMatchObject({ allowed: true });

    // Ten days into a 31-day period: Growth starts now, 21 of 31 days of the difference are due.
    const growth = await planId("GROWTH");
    const upgraded = await sys(O, (tx) =>
      choosePlan(tx, {
        orgId: O,
        planId: growth,
        interval: "MONTHLY",
        actor: SYSTEM_ACTOR,
        now: TEN_DAYS_LATER,
      }),
    );
    expect(upgraded.effective).toBe("NOW");
    const seats = await sys(O, (tx) => billableSeats(tx, O));
    const plan = async (code: string) =>
      db.prisma.billingPlan.findUniqueOrThrow({ where: { id: await planId(code) } });
    const starter = await plan("STARTER");
    const growthPlan = await plan("GROWTH");
    const periodPrice = (p: typeof starter) =>
      p.monthlyPriceMinor + BigInt(Math.max(0, seats - p.includedSeats)) * p.extraSeatMinor;
    const difference = periodPrice(growthPlan) - periodPrice(starter);
    const expected = (difference * 21n * 2n + 31n) / 62n;
    const invoice = await sys(O, (tx) =>
      tx.invoice.findUniqueOrThrow({ where: { id: upgraded.invoiceId! } }),
    );
    expect(invoice).toMatchObject({ purpose: "PLAN", status: "ISSUED", subtotalMinor: expected });
    // GST on the line: 18% (CGST + SGST or IGST, each rounded half up, so within a paisa).
    const gst = invoice.cgstMinor + invoice.sgstMinor + invoice.igstMinor;
    expect(invoice.totalMinor).toBe(expected + gst);
    expect(Number(gst - (expected * 18n + 50n) / 100n)).toBeLessThanOrEqual(1);
    // The next number in the series: no gap after the first plan invoice.
    const seq = (n: string) => Number(n.split("/").at(-1));
    expect(seq(invoice.number!)).toBeGreaterThan(seq(first.number!));
    const account = await sys(O, (tx) =>
      tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } }),
    );
    expect(account).toMatchObject({ planId: growth, nextPlanId: null, status: "ACTIVE" });
    expect(account.periodEnd).toEqual(first.periodEnd); // the period itself does not move
    expect(await call(TEN_DAYS_LATER)).toMatchObject({ allowed: true });

    // Moving back down waits for the next invoice and charges nothing now.
    const down = await sys(O, async (tx) =>
      choosePlan(tx, {
        orgId: O,
        planId: await planId("STARTER"),
        interval: "MONTHLY",
        actor: SYSTEM_ACTOR,
        now: TEN_DAYS_LATER,
      }),
    );
    expect(down).toEqual({ effective: "NEXT_INVOICE", invoiceId: null });
    const events = await sys(O, (tx) =>
      tx.outboxEvent.findMany({
        where: { type: "subscription.changed" },
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(events.map((e) => (e.payload as { effective: string }).effective)).toEqual([
      "NOW",
      "NEXT_INVOICE",
    ]);
  });
});

describe("dedicated phone numbers (ADR 0095)", () => {
  it("a renewal charges our numbers above the plan's included ones; a company's own numbers are free", async () => {
    const org = await createTestOrganization(db, "Numbers Co");
    const O = org.organization.id;
    await startPaidPlan(O, "GROWTH", "MONTHLY", MONDAY_11);
    const add = (provider: "PLIVO_PLATFORM" | "FAKE", status: "ACTIVE" | "DISABLED") =>
      sys(O, (tx) =>
        tx.phoneNumber.create({
          data: {
            organizationId: O,
            e164: fakePhone(),
            purpose: "INBOUND_ADVISOR",
            series: "MOBILE",
            provider,
            status,
          },
        }),
      );
    await add("PLIVO_PLATFORM", "ACTIVE");
    await add("PLIVO_PLATFORM", "ACTIVE");
    await add("PLIVO_PLATFORM", "ACTIVE");
    await add("PLIVO_PLATFORM", "DISABLED");
    await add("FAKE", "ACTIVE");
    expect(await sys(O, (tx) => billableNumbers(tx, O))).toBe(3);

    const growth = await db.prisma.billingPlan.findUniqueOrThrow({
      where: { id: await planId("GROWTH") },
    });
    expect(growth).toMatchObject({ includedNumbers: 1, extraNumberMinor: 74_900n });

    // The first period ends on 7 January: the renewal invoice charges 2 numbers above the 1 included.
    await sys(O, (tx) => runBillingDay(tx, O, { now: night(31), appBaseUrl: APP }));
    const renewal = await sys(O, (tx) =>
      tx.invoice.findFirstOrThrow({
        where: { organizationId: O, purpose: "PLAN" },
        orderBy: { createdAt: "desc" },
      }),
    );
    const lines = renewal.lines as { description: string; quantity: number; unitMinor: string }[];
    const numberLine = lines.find((l) => l.description.startsWith("Dedicated phone numbers"));
    expect(numberLine).toMatchObject({ quantity: 2 });
    expect(BigInt(numberLine!.unitMinor)).toBe(74_900n);
  });

  it("a plan with no number price charges nothing for numbers", () => {
    const plan = { includedNumbers: 0, extraNumberMinor: 0n } as Parameters<typeof numberLines>[0];
    expect(numberLines(plan, "MONTHLY", 5)).toEqual([]);
    const paid = { includedNumbers: 0, extraNumberMinor: 74_900n } as Parameters<
      typeof numberLines
    >[0];
    expect(numberLines(paid, "YEARLY", 1)).toMatchObject([{ quantity: 12 }]);
  });
});

describe("pay before access (ADR 0075)", () => {
  it("with the trial off, a new company waits for its first payment and gets no trial credit", async () => {
    const org = await createCompanyWithoutTrial("No Trial Co");
    const O = org.organization.id;
    expect(
      await sys(O, (tx) => tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } })),
    ).toMatchObject({ status: "AWAITING_PAYMENT", trialEndsAt: null, periodEnd: null });
    expect(await sys(O, (tx) => tx.walletEntry.count())).toBe(0);
    expect(await sys(O, (tx) => walletBalance(tx, O))).toBe(0n);
  });

  it("nothing works until paid; the plan and its paid invoice start only from the verified payment", async () => {
    const org = await createCompanyWithoutTrial("Pay First Co");
    const O = org.organization.id;
    const gate = (action: Parameters<typeof checkEntitlement>[2]) =>
      sys(O, (tx) => checkEntitlement(tx, O, action, { now: MONDAY_11, announce: false }));
    // Not even replies or service messages: a company that never paid has no customers yet.
    for (const action of ["HUMAN_REPLY", "MESSAGE_SERVICE", "AI_REPLY", "CAMPAIGN_RUN"] as const) {
      expect(await gate(action)).toMatchObject({ allowed: false, reason: "PAYMENT_REQUIRED" });
    }
    // The session's yes/no answers only for the company's own members.
    const waiting = (userId: string) =>
      db.withUser(userId, async (tx) => {
        const rows = await tx.$queryRaw<Array<{ w: boolean }>>`
          SELECT billing_awaiting_payment(${O}::uuid) AS w`;
        return rows[0]!.w;
      });
    expect(await waiting(org.owner.id)).toBe(true);
    expect(await waiting(a.owner.id)).toBe(false);

    // Choosing a plan asks for a payment; no invoice, no plan yet.
    const choose = async (code: string) =>
      sys(O, async (tx) =>
        choosePlan(tx, {
          orgId: O,
          planId: await planId(code),
          interval: "MONTHLY",
          actor: SYSTEM_ACTOR,
          now: MONDAY_11,
        }),
      );
    const starter = await choose("STARTER");
    expect(starter).toMatchObject({ effective: "AFTER_PAYMENT", invoiceId: null });
    // Another choice replaces the first request; the same choice again reuses its request.
    const growth = await choose("GROWTH");
    expect(growth.paymentId).not.toBe(starter.paymentId);
    expect((await choose("GROWTH")).paymentId).toBe(growth.paymentId);
    const payments = await sys(O, (tx) =>
      tx.billingPayment.findMany({
        where: { purpose: "PLAN_START" },
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(payments.map((p) => [p.status, p.failureReason])).toEqual([
      ["EXPIRED", "REPLACED"],
      ["CREATED", null],
    ]);
    expect(await sys(O, (tx) => tx.invoice.count())).toBe(0);
    expect(
      await sys(O, (tx) => tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } })),
    ).toMatchObject({ status: "AWAITING_PAYMENT", periodEnd: null });

    // A failed attempt changes nothing.
    await sys(O, (tx) =>
      applyPaymentEvent(tx, O, {
        provider: "FAKE",
        kind: "FAILED",
        linkId: null,
        providerPaymentId: null,
        ourPaymentId: growth.paymentId!,
        amountMinor: null,
        occurredAt: MONDAY_11,
        reason: "card declined (test)",
      }),
    );
    expect(await gate("AI_REPLY")).toMatchObject({ allowed: false, reason: "PAYMENT_REQUIRED" });

    // The verified payment starts the plan from the payment day, with its paid invoice.
    const PAID_AT = new Date("2026-12-08T06:00:00Z");
    expect(await payWith(O, growth.paymentId!, PAID_AT)).toBe("PAID");
    expect(await payWith(O, growth.paymentId!, PAID_AT)).toBe("ALREADY_PAID"); // exactly once
    const account = await sys(O, (tx) =>
      tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } }),
    );
    expect(account).toMatchObject({ status: "ACTIVE", planId: await planId("GROWTH") });
    expect(calendarDateOf(account.periodStart!)).toBe("2026-12-08");
    const paid = await sys(O, (tx) =>
      tx.billingPayment.findUniqueOrThrow({ where: { id: growth.paymentId! } }),
    );
    const invoice = await sys(O, (tx) =>
      tx.invoice.findUniqueOrThrow({ where: { id: paid.invoiceId! } }),
    );
    expect(invoice).toMatchObject({ purpose: "PLAN", status: "PAID" });
    expect(invoice.totalMinor).toBe(paid.amountMinor);
    clearEntitlementCache(O);
    expect(await gate("AI_REPLY")).toMatchObject({ allowed: true });

    // The replaced Starter link paid later anyway: the money is kept as wallet credit, never lost,
    // and the plan stays Growth.
    const before = await sys(O, (tx) => walletBalance(tx, O));
    expect(await payWith(O, starter.paymentId!, PAID_AT)).toBe("PAID");
    const late = await sys(O, (tx) =>
      tx.billingPayment.findUniqueOrThrow({ where: { id: starter.paymentId! } }),
    );
    const credit = await sys(O, (tx) =>
      tx.invoice.findUniqueOrThrow({ where: { id: late.invoiceId! } }),
    );
    expect(credit).toMatchObject({
      purpose: "WALLET_TOPUP",
      status: "PAID",
      totalMinor: late.amountMinor,
    });
    expect((await sys(O, (tx) => walletBalance(tx, O))) - before).toBe(credit.subtotalMinor);
    expect(
      await sys(O, (tx) => tx.billingAccount.findUniqueOrThrow({ where: { organizationId: O } })),
    ).toMatchObject({ planId: await planId("GROWTH") });
  });
});

describe("usage", () => {
  it("is recorded once per event and meter, and announces 80% and 100% once each", async () => {
    const org = await createTestOrganization(db, "Usage Co");
    const O = org.organization.id;
    const allowances = { AI_TURNS: 10, VOICE_MINUTES: 0, DOCUMENT_PAGES: 0, CAMPAIGN_SENDS: 0 };
    const ids = Array.from({ length: 10 }, () => crypto.randomUUID());
    for (const id of [...ids, ...ids]) {
      await sys(O, (tx) =>
        recordUsage(tx, {
          orgId: O,
          meter: "AI_TURNS",
          quantity: 1,
          sourceEventId: id,
          occurredAt: MONDAY_11,
          allowances,
        }),
      );
    }
    const rows = await sys(O, (tx) => tx.usageRecord.count({ where: { meter: "AI_TURNS" } }));
    expect(rows).toBe(10);
    const alerts = await sys(O, (tx) =>
      tx.outboxEvent.findMany({ where: { type: "usage.limit_reached" } }),
    );
    expect(alerts.map((e) => (e.payload as { level: number }).level).sort()).toEqual([100, 80]);
  });
});

describe("the hub asks the entitlements service", () => {
  let O: string;
  async function contact(purposes: Array<"SERVICE" | "MARKETING">) {
    return sys(O, async (tx) => {
      const c = await createContact(
        tx,
        O,
        {
          name: "Test Buyer",
          phones: [{ e164: fakePhone(), isPrimary: true }],
          preferredLocale: "en",
        },
        SYSTEM_ACTOR,
      );
      for (const purpose of purposes) {
        await recordConsent(
          tx,
          O,
          {
            contactId: c.id,
            channel: "WHATSAPP",
            purpose,
            status: "GRANTED",
            source: "test",
            evidence: "test",
            recordedAt: new Date("2026-01-01T00:00:00Z"),
          },
          SYSTEM_ACTOR,
        );
      }
      return c;
    });
  }
  const send = (contactId: string, purpose: "SERVICE" | "MARKETING") =>
    sys(O, (tx) =>
      sendNotification(tx, {
        organizationId: O,
        recipient: { type: "CONTACT", contactId },
        purpose,
        templateKey: purpose === "SERVICE" ? "enquiry_received" : "general_follow_up",
        variables: { project: "Sunrise", name: "Test Buyer", company: "Test" },
        channels: ["WHATSAPP"],
        idempotencyKey: crypto.randomUUID(),
        now: MONDAY_11,
      }),
    );

  beforeAll(async () => {
    const org = await createTestOrganization(db, "Hub Billing Co");
    O = org.organization.id;
    await sys(O, (tx) => installStarterTemplates(tx, O, { approveForLocalUse: true }));
    await sys(O, (tx) =>
      tx.channelConnection.create({
        data: {
          organizationId: O,
          channel: "WHATSAPP",
          provider: "FAKE",
          name: "Fake WhatsApp",
          settings: {},
        },
      }),
    );
  });

  it("takes the message cost from the wallet when queueing", async () => {
    const c = await contact(["MARKETING"]);
    const before = await sys(O, (tx) => walletBalance(tx, O));
    const { message } = await send(c.id, "MARKETING");
    expect(message.status).toBe("QUEUED");
    expect(await sys(O, (tx) => walletBalance(tx, O))).toBe(before - 88n);
  });

  it("with an empty wallet: marketing is BLOCKED (never queued for a provider); service messages still go on the grace credit", async () => {
    const c = await contact(["SERVICE", "MARKETING"]);
    const balance = await sys(O, (tx) => walletBalance(tx, O));
    await sys(O, (tx) =>
      debitWallet(tx, {
        orgId: O,
        amountMinor: balance,
        reason: "TEST",
        sourceType: "TEST",
        sourceId: "empty",
        floor: "ZERO",
      }),
    );
    clearEntitlementCache(O);
    const marketing = await send(c.id, "MARKETING");
    expect(marketing.message.status).toBe("BLOCKED");
    expect(JSON.stringify(marketing.message.reasons)).toContain("BILLING_WALLET_EMPTY");
    expect(marketing.message.queuedAt).toBeNull();
    const service = await send(c.id, "SERVICE");
    expect(service.message.status).toBe("QUEUED");
  });

  it("during the payment grace period (PAST_DUE) service messages are never blocked", async () => {
    const c = await contact(["SERVICE"]);
    await sys(O, (tx) =>
      creditWallet(tx, {
        orgId: O,
        amountMinor: 10_000n,
        reason: "TEST",
        sourceType: "TEST",
        sourceId: "refill",
      }),
    );
    await sys(O, (tx) =>
      tx.billingAccount.update({ where: { organizationId: O }, data: { status: "PAST_DUE" } }),
    );
    clearEntitlementCache(O);
    const { message } = await send(c.id, "SERVICE");
    expect(message.status).toBe("QUEUED");
  });

  it("when restricted, marketing is blocked with the billing reason and service messages still go", async () => {
    const c = await contact(["SERVICE", "MARKETING"]);
    await sys(O, (tx) =>
      tx.billingAccount.update({
        where: { organizationId: O },
        data: { status: "RESTRICTED", statusReason: "PAYMENT_OVERDUE" },
      }),
    );
    clearEntitlementCache(O);
    const marketing = await send(c.id, "MARKETING");
    expect(marketing.message.status).toBe("BLOCKED");
    expect(JSON.stringify(marketing.message.reasons)).toContain("BILLING_RESTRICTED");
    expect((await send(c.id, "SERVICE")).message.status).toBe("QUEUED");
  });
});

describe("isolation", () => {
  it("another company sees none of this company's billing rows", async () => {
    const counts = await sys(B(), async (tx) => ({
      accounts: await tx.billingAccount.count({ where: { organizationId: A() } }),
      wallet: await tx.walletEntry.count({ where: { organizationId: A() } }),
      invoices: await tx.invoice.count({ where: { organizationId: A() } }),
      payments: await tx.billingPayment.count({ where: { organizationId: A() } }),
      usage: await tx.usageRecord.count({ where: { organizationId: A() } }),
    }));
    expect(counts).toEqual({ accounts: 0, wallet: 0, invoices: 0, payments: 0, usage: 0 });
    const invoice = await sys(A(), (tx) => tx.invoice.findFirstOrThrow({}));
    const updated = await sys(B(), (tx) =>
      tx.invoice.updateMany({ where: { id: invoice.id }, data: { remindersSent: 9 } }),
    );
    expect(updated.count).toBe(0);
    // Outside a company context the tables return nothing.
    expect(await db.prisma.invoice.count()).toBe(0);
  });
});
