/**
 * Deadlines and reminders, exactly once. A booking's payment schedule becomes buyer instalment
 * deadlines (once, however often the event runs). The team gets one in-app reminder per
 * deadline and day count; the buyer is reminded only by the "Payment reminders" journey, which
 * reads the same deadline, so there is never a second buyer reminder from the deadline job.
 * Recording the payment closes the deadline, ends the journey and (₹50 lakh or more) creates
 * the TDS deposit and certificate deadlines once.
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  createContact,
  type Db,
  installStarterJourneys,
  installStarterTemplates,
  recordConsent,
  runJourneyEnrollment,
  scanTimeTriggers,
  SYSTEM_ACTOR,
} from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone } from "@eigen/db/testing";
import { addDaysTo, todayIn } from "@eigen/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reviewField, upsertDeadline } from "@eigen/documents";
import { createCampaignHandlers } from "../src/campaigns.ts";
import { createDocumentHandlers, runDeadlineTick } from "../src/documents.ts";
import type { EventHandler } from "../src/handlers/types.ts";
import { hubOptions } from "../src/notify/deliver.ts";
import { testLogger, testNotifyDeps } from "./helpers.ts";

let db: Db;
let hub: ReturnType<typeof hubOptions>;
let orgId: string;
let ownerId: string;
let handlers: EventHandler[];
const today = todayIn("Asia/Kolkata");

beforeAll(async () => {
  db = createTestDb();
  hub = hubOptions(testNotifyDeps(db, { send: async () => undefined }));
  handlers = [
    ...createDocumentHandlers(),
    ...createCampaignHandlers({ db, hub, logger: testLogger().logger }),
  ];
  const o = await createTestOrganization(db, "Deadlines once");
  orgId = o.organization.id;
  ownerId = o.owner.id;
  await db.withOrg(orgId, async (tx) => {
    await installStarterTemplates(tx, orgId, { approveForLocalUse: true });
    await installStarterJourneys(tx, orgId);
    for (const channel of ["WHATSAPP", "SMS", "EMAIL"] as const) {
      await tx.channelConnection.create({
        data: { organizationId: orgId, channel, provider: "FAKE", name: channel, settings: {} },
      });
    }
  });
});
afterAll(async () => db?.disconnect());

/** Runs a handler like the worker does (inside the company's transaction). */
async function run(name: string, payload: Record<string, unknown>) {
  const h = handlers.find((x) => x.name === name)!;
  await db.withOrg(orgId, (tx) =>
    h.handle({
      tx,
      payload: payload as never,
      logger: testLogger().logger,
      event: {
        id: randomUUID(),
        organizationId: orgId,
        userId: null,
        type: h.eventType,
        attempts: 1,
        createdAt: new Date(),
      },
    }),
  );
}

async function bookedBuyer(schedule?: unknown[]) {
  return db.withOrg(orgId, async (tx) => {
    const contact = await createContact(
      tx,
      orgId,
      {
        name: "Ravi (fictional)",
        phones: [{ e164: fakePhone(), isPrimary: true }],
        emails: [{ email: `ravi-${randomUUID().slice(0, 6)}@example.com` }],
        ownerUserId: ownerId,
      },
      SYSTEM_ACTOR,
    );
    for (const channel of ["WHATSAPP", "SMS", "EMAIL"] as const) {
      await recordConsent(
        tx,
        orgId,
        {
          contactId: contact.id,
          channel,
          purpose: "SERVICE",
          status: "GRANTED",
          source: "test",
          evidence: "booking form",
          recordedAt: new Date("2026-01-01"),
        },
        SYSTEM_ACTOR,
      );
    }
    const project = await tx.project.create({
      data: { organizationId: orgId, name: "Deadline Towers", city: "Pune" },
    });
    const unit = await tx.unit.create({
      data: {
        organizationId: orgId,
        projectId: project.id,
        unitNumber: `D-${randomUUID().slice(0, 4)}`,
        unitType: "BHK2",
        carpetAreaHundredths: 70_000,
      },
    });
    const stage = await tx.pipelineStage.findFirstOrThrow({ orderBy: { position: "asc" } });
    const deal = await tx.deal.create({
      data: {
        organizationId: orgId,
        title: "Deadline deal",
        stageId: stage.id,
        ownerUserId: ownerId,
        unitId: unit.id,
      },
    });
    const booking = await tx.booking.create({
      data: {
        organizationId: orgId,
        reference: `BK-${randomUUID().slice(0, 6)}`,
        unitId: unit.id,
        dealId: deal.id,
        bookingDate: new Date(`${today}T00:00:00Z`),
        bookingAmountMinor: 0n,
        // ₹80 lakh: TDS applies.
        costSheet: {
          lines: [],
          subtotalMinor: "800000000",
          gstMinor: "0",
          totalMinor: "800000000",
        },
        paymentSchedule: (schedule ?? [
          {
            position: 0,
            name: "On agreement",
            amountMinor: "160000000",
            dueDate: addDaysTo(today, 3),
          },
          { position: 1, name: "Plinth", amountMinor: "160000000", dueDate: addDaysTo(today, 40) },
          { position: 2, name: "Possession", amountMinor: "480000000", dueDate: null },
        ]) as never,
        applicantContactIds: [contact.id],
      },
    });
    return { contact, deal, booking };
  });
}

describe("deadlines and reminders, exactly once", () => {
  it("one deadline per instalment, one team reminder per day count, one buyer reminder path", async () => {
    const { contact, booking } = await bookedBuyer();
    await run("documents.booking-deadlines", { bookingId: booking.id });
    await run("documents.booking-deadlines", { bookingId: booking.id }); // runs twice
    const deadlines = await db.withOrg(orgId, (tx) =>
      tx.deadline.findMany({ where: { bookingId: booking.id }, orderBy: { scheduleIndex: "asc" } }),
    );
    expect(deadlines.map((d) => [d.kind, d.audience, d.scheduleIndex])).toEqual([
      ["INSTALMENT", "BUYER", 0],
      ["INSTALMENT", "BUYER", 1],
      ["INSTALMENT", "BUYER", 2],
    ]);
    expect(deadlines[2]!.dueDate).toBeNull(); // waits for its stage, never guessed
    const first = deadlines[0]!;
    expect(first.status).toBe("DUE_SOON");

    // The deadline job (twice): one team reminder for "3 days", no customer message.
    const messages = () =>
      db.withOrg(orgId, (tx) => tx.message.count({ where: { contactId: contact.id } }));
    await runDeadlineTick(db, testLogger().logger);
    await runDeadlineTick(db, testLogger().logger);
    const reminders = await db.withOrg(orgId, (tx) =>
      tx.inAppNotification.findMany({
        where: { dedupeKey: { startsWith: `deadline:${first.id}` } },
      }),
    );
    expect(reminders.map((r) => [r.userId, r.dedupeKey])).toEqual([
      [ownerId, `deadline:${first.id}:3`],
    ]);
    expect(await messages()).toBe(0);

    // Payment reminders journey OFF (the default): the buyer gets nothing.
    const journey = await db.withOrg(orgId, (tx) =>
      tx.journey.findFirstOrThrow({ where: { starterKey: "payment_reminders" } }),
    );
    expect(await scanTimeTriggers(db, orgId, journey.id, new Date())).toBe(0);

    // ON: the instalment due in 3 days enters once (keyed by the deadline), the one in 40 days not.
    await db.withOrg(orgId, (tx) =>
      tx.journey.update({ where: { id: journey.id }, data: { status: "ON" } }),
    );
    expect(await scanTimeTriggers(db, orgId, journey.id, new Date())).toBe(1);
    expect(await scanTimeTriggers(db, orgId, journey.id, new Date())).toBe(0);
    const enrollments = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findMany({ where: { journeyId: journey.id, contactId: contact.id } }),
    );
    expect(enrollments.map((e) => e.triggerKey)).toEqual([`deadline:${first.id}`]);

    // Entered 3 days before: the "in 7 days" step is skipped (it would be untrue) and one
    // "in 3 days" reminder goes out; running it again (an early wake) sends nothing more.
    const base = new Date(`${today}T11:00:00+05:30`);
    await runJourneyEnrollment(db, orgId, enrollments[0]!.id, { hub, base });
    await runJourneyEnrollment(db, orgId, enrollments[0]!.id, { hub, base });
    const sent = await messages();
    expect(sent).toBe(1);
    const sentKeys = await db.withOrg(orgId, (tx) =>
      tx.message.findMany({ where: { contactId: contact.id }, select: { templateKey: true } }),
    );
    expect(sentKeys.map((m) => m.templateKey)).toEqual(["payment_due_3d"]);
    await runDeadlineTick(db, testLogger().logger);
    expect(await messages()).toBe(sent);

    // The payment is recorded: the deadline is done, the journey ends at its next step.
    const payment = await db.withOrg(orgId, (tx) =>
      tx.bookingPayment.create({
        data: {
          organizationId: orgId,
          bookingId: booking.id,
          scheduleIndex: 0,
          amountMinor: 160000000n,
          paidOn: new Date(`${today}T00:00:00Z`),
          recordedByUserId: ownerId,
        },
      }),
    );
    await run("documents.payment-recorded", {
      bookingPaymentId: payment.id,
      bookingId: booking.id,
    });
    await run("documents.payment-recorded", {
      bookingPaymentId: payment.id,
      bookingId: booking.id,
    });
    const after = await db.withOrg(orgId, (tx) =>
      tx.deadline.findMany({ where: { bookingId: booking.id }, orderBy: { createdAt: "asc" } }),
    );
    expect(after.find((d) => d.id === first.id)!.status).toBe("DONE");
    // TDS: one deposit and one certificate deadline for this payment (1% = ₹16,000).
    const tds = after.filter((d) => d.kind.startsWith("TDS_"));
    expect(tds.map((d) => d.kind).sort()).toEqual(["TDS_CERTIFICATE", "TDS_DEPOSIT"]);
    expect(tds.find((d) => d.kind === "TDS_DEPOSIT")!.amountMinor).toBe(1600000n);
    expect(tds.every((d) => d.ruleCode === "TDS_PROPERTY_1PCT" && d.ruleVersion === 1)).toBe(true);

    await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.update({
        where: { id: enrollments[0]!.id },
        data: { nextRunAt: new Date() },
      }),
    );
    await runJourneyEnrollment(db, orgId, enrollments[0]!.id, { hub, base });
    const ended = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findUniqueOrThrow({ where: { id: enrollments[0]!.id } }),
    );
    expect(ended.status).not.toBe("ACTIVE");
    expect(await messages()).toBe(sent);
  });

  it("an instalment from a confirmed agreement is reminded from its Deadline event, exactly once", async () => {
    // A booking with no schedule of its own: the agreement's plan is the source.
    const { contact, deal, booking } = await bookedBuyer([]);
    const journey = await db.withOrg(orgId, (tx) =>
      tx.journey.findFirstOrThrow({ where: { starterKey: "payment_reminders" } }),
    );
    await db.withOrg(orgId, (tx) =>
      tx.journey.update({ where: { id: journey.id }, data: { status: "ON" } }),
    );
    const rows = [
      { label: "On agreement", amountMinor: "240000000", dueDate: addDaysTo(today, 3) },
      { label: "Plinth", amountMinor: "160000000", dueDate: addDaysTo(today, 40) },
    ];
    const fieldIds = await db.withOrg(orgId, async (tx) => {
      const doc = await tx.document.create({
        data: {
          organizationId: orgId,
          type: "AGREEMENT_FOR_SALE",
          typeConfidence: 95,
          status: "READY",
          stage: "DONE",
          source: "UPLOAD",
          fileName: "agreement.pdf",
          contentType: "application/pdf",
          sizeBytes: 1,
          sha256: randomBytes(32).toString("hex"),
          dealId: deal.id,
          bookingId: booking.id,
        },
      });
      const ids: string[] = [];
      for (const r of rows) {
        const f = await tx.extractedField.create({
          data: {
            organizationId: orgId,
            documentId: doc.id,
            key: "paymentPlan",
            valueType: "PLAN_ROW",
            value: { ...r, percentBps: null, relative: null },
            displayValue: r.label,
            quote: `${r.label}: due ${r.dueDate}`,
            page: 1,
            confidence: 90,
          },
        });
        ids.push(f.id);
      }
      return ids;
    });
    // A person confirms the rows: each becomes one buyer instalment deadline (and its event).
    await db.withOrg(orgId, async (tx) => {
      for (const id of fieldIds) await reviewField(tx, orgId, id, ownerId, { action: "ACCEPT" });
    });
    const deadlines = await db.withOrg(orgId, (tx) =>
      tx.deadline.findMany({ where: { bookingId: booking.id }, orderBy: { dueDate: "asc" } }),
    );
    expect(deadlines.map((d) => [d.kind, d.audience, d.source, d.amountMinor])).toEqual([
      ["INSTALMENT", "BUYER", "DOCUMENT_FIELD", 240000000n],
      ["INSTALMENT", "BUYER", "DOCUMENT_FIELD", 160000000n],
    ]);
    const events = await db.withOrg(orgId, (tx) =>
      tx.outboxEvent.findMany({
        where: { type: "deadline.created", organizationId: orgId },
        select: { payload: true },
      }),
    );
    for (const d of deadlines)
      expect(events.some((e) => (e.payload as { deadlineId: string }).deadlineId === d.id)).toBe(
        true,
      );

    // The deadline.created events (each delivered twice): the one due in 3 days enters the
    // journey once; the one in 40 days waits for the window.
    for (const d of deadlines) {
      await run("journeys.payment-due-from-deadline", { deadlineId: d.id, kind: d.kind });
      await run("journeys.payment-due-from-deadline", { deadlineId: d.id, kind: d.kind });
    }
    const enrolled = () =>
      db.withOrg(orgId, (tx) =>
        tx.journeyEnrollment.findMany({
          where: { journeyId: journey.id, contactId: contact.id },
          orderBy: { createdAt: "asc" },
        }),
      );
    expect((await enrolled()).map((e) => e.triggerKey)).toEqual([`deadline:${deadlines[0]!.id}`]);
    // The time scan does not enter it again; 37 days on it enters the second one, once.
    expect(await scanTimeTriggers(db, orgId, journey.id, new Date())).toBe(0);
    const later = new Date(Date.now() + 37 * 86_400_000);
    // (the count can include other tests' contacts; this contact's enrollments are checked below)
    await scanTimeTriggers(db, orgId, journey.id, later);
    expect(await scanTimeTriggers(db, orgId, journey.id, later)).toBe(0);
    await run("journeys.payment-due-from-deadline", {
      deadlineId: deadlines[1]!.id,
      kind: "INSTALMENT",
    });
    const all = await enrolled();
    expect(all.map((e) => e.triggerKey)).toEqual(deadlines.map((d) => `deadline:${d.id}`));
    expect((all[0]!.context as { values: { amount: string } }).values.amount).toBe("240000000");

    // The "in 3 days" reminder goes out once, with the agreement's amount.
    const base = new Date(`${today}T11:00:00+05:30`);
    await runJourneyEnrollment(db, orgId, all[0]!.id, { hub, base });
    await runJourneyEnrollment(db, orgId, all[0]!.id, { hub, base });
    const sent = await db.withOrg(orgId, (tx) =>
      tx.message.findMany({ where: { contactId: contact.id }, select: { templateKey: true } }),
    );
    expect(sent.map((m) => m.templateKey)).toEqual(["payment_due_3d"]);
  });

  it("more than 10% paid without a confirmed agreement for sale is flagged once (RERA s.13)", async () => {
    const { booking } = await bookedBuyer();
    const payment = await db.withOrg(orgId, (tx) =>
      tx.bookingPayment.create({
        data: {
          organizationId: orgId,
          bookingId: booking.id,
          amountMinor: 100000000n, // ₹10 lakh of ₹80 lakh = 12.5%
          paidOn: new Date(`${today}T00:00:00Z`),
        },
      }),
    );
    await run("documents.payment-recorded", {
      bookingPaymentId: payment.id,
      bookingId: booking.id,
    });
    await run("documents.payment-recorded", {
      bookingPaymentId: payment.id,
      bookingId: booking.id,
    });
    const checks = await db.withOrg(orgId, (tx) =>
      tx.documentCheck.findMany({ where: { dealId: booking.dealId } }),
    );
    expect(checks.map((c) => c.code)).toEqual(["RERA_S13_ADVANCE_OVER_10PCT"]);
  });
});

describe("buyer deadline reminders (ADR 0073)", () => {
  it("the buyer's own deadlines are reminded by email only, once, and stop when done", async () => {
    const { contact, deal, booking } = await bookedBuyer([]);
    const journey = await db.withOrg(orgId, (tx) =>
      tx.journey.findFirstOrThrow({ where: { starterKey: "deadline_reminders" } }),
    );
    expect(journey.status).toBe("OFF"); // a person turns it on
    const make = (
      kind: "REGISTRATION" | "INSTALMENT" | "TDS_DEPOSIT",
      days: number,
      withContact = true,
    ) =>
      db.withOrg(
        orgId,
        async (tx) =>
          (
            await upsertDeadline(tx, orgId, {
              kind,
              source: "MANUAL",
              sourceKey: `test:${randomUUID()}`,
              dueDate: addDaysTo(today, days),
              dealId: deal.id,
              bookingId: booking.id,
              contactId: withContact ? contact.id : null,
              ownerUserId: ownerId,
              audience: kind === "INSTALMENT" ? "BUYER" : "INTERNAL",
            })
          ).deadline,
      );
    const registration = await make("REGISTRATION", 3);
    // OFF: nothing enters.
    await run("journeys.buyer-deadline-from-deadline", {
      deadlineId: registration.id,
      kind: "REGISTRATION",
    });
    const inside = () =>
      db.withOrg(orgId, (tx) =>
        tx.journeyEnrollment.findMany({ where: { journeyId: journey.id, contactId: contact.id } }),
      );
    expect(await inside()).toHaveLength(0);

    await db.withOrg(orgId, (tx) =>
      tx.journey.update({ where: { id: journey.id }, data: { status: "ON" } }),
    );
    // From the event (twice) and the scan: one enrollment, keyed by the deadline.
    await run("journeys.buyer-deadline-from-deadline", {
      deadlineId: registration.id,
      kind: "REGISTRATION",
    });
    await run("journeys.buyer-deadline-from-deadline", {
      deadlineId: registration.id,
      kind: "REGISTRATION",
    });
    await scanTimeTriggers(db, orgId, journey.id, new Date());
    // Not here: an instalment (Payment reminders owns it) or a deadline 20 days away.
    const instalment = await make("INSTALMENT", 2);
    await run("journeys.buyer-deadline-from-deadline", {
      deadlineId: instalment.id,
      kind: "INSTALMENT",
    });
    await make("REGISTRATION", 20);
    // A deadline without its own contact reaches the deal's main contact.
    await db.withOrg(orgId, (tx) =>
      tx.dealContact.create({
        data: { organizationId: orgId, dealId: deal.id, contactId: contact.id, isMain: true },
      }),
    );
    const tds = await make("TDS_DEPOSIT", 5, false);
    await scanTimeTriggers(db, orgId, journey.id, new Date());
    const enrollments = await inside();
    expect(enrollments.map((e) => e.triggerKey).sort()).toEqual(
      [`deadline:${registration.id}`, `deadline:${tds.id}`].sort(),
    );

    // Entered 3 days before: "in 7 days" is skipped as untrue, "in 3 days" goes by EMAIL only.
    const reg = enrollments.find((e) => e.triggerKey === `deadline:${registration.id}`)!;
    const base = new Date(`${today}T11:00:00+05:30`);
    await runJourneyEnrollment(db, orgId, reg.id, { hub, base });
    await runJourneyEnrollment(db, orgId, reg.id, { hub, base });
    const sent = await db.withOrg(orgId, (tx) =>
      tx.message.findMany({
        where: { contactId: contact.id, templateKey: { startsWith: "deadline_due_" } },
        select: { templateKey: true, channel: true, bodyText: true },
      }),
    );
    expect(sent.map((m) => [m.templateKey, m.channel])).toEqual([["deadline_due_3d", "EMAIL"]]);
    expect(sent[0]!.bodyText).toContain("present your agreement for registration");

    // Marked done: the journey ends at its next step and sends nothing more.
    await db.withOrg(orgId, async (tx) => {
      await tx.deadline.update({ where: { id: registration.id }, data: { status: "DONE" } });
      await tx.journeyEnrollment.update({ where: { id: reg.id }, data: { nextRunAt: new Date() } });
    });
    await runJourneyEnrollment(db, orgId, reg.id, { hub, base });
    const ended = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findUniqueOrThrow({ where: { id: reg.id } }),
    );
    expect(ended.status).not.toBe("ACTIVE");
    expect(ended.exitReason).toBe("DEADLINE_DONE");
  });
});
