import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, emitEvent } from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone, seedCrmFixture } from "@eigen/db/testing";
import type { EmailMessage, EmailSender } from "../src/email/sender.ts";
import { expireDueHolds, queueSiteVisitReminders, sendCallbackAlerts } from "../src/crm-jobs.ts";
import { createHandlerRegistry } from "../src/handlers/index.ts";
import { processOutboxEvent } from "../src/outbox/process-event.ts";
import { runReconciliation } from "../src/reconcile.ts";
import { testLogger, testNotifyDeps } from "./helpers.ts";

let db: Db;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => db?.disconnect());

function deps(sent: EmailMessage[] = []) {
  const sender: EmailSender = { send: async (m) => void sent.push(m) };
  return {
    db,
    registry: createHandlerRegistry({
      email: { sender, appBaseUrl: "http://localhost:5173" },
      db,
      notify: testNotifyDeps(db, sender),
    }),
    logger: testLogger().logger,
    maxAttempts: 3,
  };
}

async function company() {
  const { organization, owner } = await createTestOrganization(db, "Worker CRM");
  const fx = await seedCrmFixture(db, organization.id, owner.id);
  return { orgId: organization.id, ownerId: owner.id, fx };
}

async function eventsOf(orgId: string, type: string) {
  return db.withOrg(orgId, (tx) =>
    tx.outboxEvent.findMany({ where: { type }, orderBy: { createdAt: "asc" } }),
  );
}

describe("hold expiry job", () => {
  it("ends due holds, frees the unit and announces it once, even when run twice", async () => {
    const { orgId, fx } = await company();
    const unit = await db.withOrg(orgId, (tx) =>
      tx.unit.create({
        data: {
          organizationId: orgId,
          projectId: fx.project.id,
          unitNumber: "H1",
          unitType: "BHK2",
          carpetAreaHundredths: 80_000,
          status: "ON_HOLD",
        },
      }),
    );
    const hold = await db.withOrg(orgId, (tx) =>
      tx.hold.create({
        data: { organizationId: orgId, unitId: unit.id, expiresAt: new Date(Date.now() - 60_000) },
      }),
    );
    const { logger } = testLogger();
    expect(await expireDueHolds(db, logger)).toBeGreaterThanOrEqual(1);
    await expireDueHolds(db, logger);
    const after = await db.withOrg(orgId, (tx) =>
      tx.hold.findUniqueOrThrow({ where: { id: hold.id } }),
    );
    expect(after.status).toBe("EXPIRED");
    expect(
      (await db.withOrg(orgId, (tx) => tx.unit.findUniqueOrThrow({ where: { id: unit.id } })))
        .status,
    ).toBe("AVAILABLE");
    expect(await eventsOf(orgId, "hold.expired")).toHaveLength(1);
  });
});

describe("site visit reminders", () => {
  it("queues one reminder per visit time and emails the host once", async () => {
    const { orgId, ownerId, fx } = await company();
    const visit = await db.withOrg(orgId, (tx) =>
      tx.siteVisit.create({
        data: {
          organizationId: orgId,
          contactId: fx.contact.id,
          projectId: fx.project.id,
          hostUserId: ownerId,
          scheduledAt: new Date(Date.now() + 30 * 60_000),
        },
      }),
    );
    const { logger } = testLogger();
    await queueSiteVisitReminders(db, logger);
    await queueSiteVisitReminders(db, logger);
    const events = await eventsOf(orgId, "site_visit.reminder_due");
    expect(
      events.filter((e) => (e.payload as { siteVisitId: string }).siteVisitId === visit.id),
    ).toHaveLength(1);
    const sent: EmailMessage[] = [];
    const ref = { eventId: events.at(-1)!.id, organizationId: orgId };
    expect(await processOutboxEvent(deps(sent), ref)).toBe("processed");
    expect(await processOutboxEvent(deps(sent), ref)).toBe("skipped");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/Site visit at/);
    expect(sent[0]!.text).toContain("Fixture Heights");
    // Rescheduling asks for a new reminder.
    await db.withOrg(orgId, (tx) =>
      tx.siteVisit.update({
        where: { id: visit.id },
        data: { scheduledAt: new Date(Date.now() + 40 * 60_000), reminderSentAt: null },
      }),
    );
    await queueSiteVisitReminders(db, logger);
    expect(
      (await eventsOf(orgId, "site_visit.reminder_due")).filter(
        (e) => (e.payload as { siteVisitId: string }).siteVisitId === visit.id,
      ),
    ).toHaveLength(2);
  });
});

describe("import handler", () => {
  it("runs a confirmed import once; running the event again changes nothing", async () => {
    const { orgId, ownerId } = await company();
    const phone = fakePhone();
    const job = await db.withOrg(orgId, (tx) =>
      tx.importJob.create({
        data: {
          organizationId: orgId,
          userId: ownerId,
          kind: "CONTACTS",
          status: "QUEUED",
          fileName: "people.csv",
          content: `Name,Mobile\nWorker Import Person,${phone}\n`,
          mapping: { name: "Name", phone: "Mobile" },
          totalRows: 1,
        },
      }),
    );
    const eventId = await db.withOrg(orgId, (tx) =>
      emitEvent(tx, {
        type: "import.confirmed",
        organizationId: orgId,
        payload: { importJobId: job.id, kind: "CONTACTS" },
      }),
    );
    const ref = { eventId: eventId!, organizationId: orgId };
    expect(await processOutboxEvent(deps(), ref)).toBe("processed");
    expect(await processOutboxEvent(deps(), ref)).toBe("skipped");
    const done = await db.withOrg(orgId, (tx) =>
      tx.importJob.findUniqueOrThrow({ where: { id: job.id } }),
    );
    expect(done).toMatchObject({ status: "DONE", createdCount: 1, content: null });
    expect(await db.withOrg(orgId, (tx) => tx.contactPhone.count({ where: { e164: phone } }))).toBe(
      1,
    );
  });
});

describe("timed callbacks (ADR 0078)", () => {
  it("books the callback for the owner once, moves it, reminds before and escalates a miss", async () => {
    const { orgId, ownerId, fx } = await company();
    const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
      new Date(Date.now() + 86_400_000),
    );
    const ask = async (at: string, words: string) => {
      const eventId = await db.withOrg(orgId, (tx) =>
        emitEvent(tx, {
          type: "callback.requested",
          organizationId: orgId,
          payload: {
            contactId: fx.contact.id,
            at,
            summary: "Looking for 2.5 BHK, in Baner.",
            callerWords: words,
          },
        }),
      );
      return { eventId: eventId!, organizationId: orgId };
    };
    const tasks = () =>
      db.withOrg(orgId, (tx) => tx.crmTask.findMany({ where: { contactId: fx.contact.id } }));

    const first = await ask(`${tomorrow}T18:00:00+05:30`, "kal shaam 6 baje");
    expect(await processOutboxEvent(deps(), first)).toBe("processed");
    expect(await processOutboxEvent(deps(), first)).toBe("skipped");
    let list = await tasks();
    expect(list).toHaveLength(1);
    const task = list[0]!;
    expect(task).toMatchObject({ ownerUserId: ownerId, priority: "HIGH", status: "OPEN" });
    expect(task.dueAt).toEqual(new Date(`${tomorrow}T18:00:00+05:30`));
    expect(task.title).toMatch(/^Call back .* at .*6:00 pm$/);
    const told = await db.withOrg(orgId, (tx) =>
      tx.inAppNotification.findMany({ where: { userId: ownerId, kind: "TASK_DUE" } }),
    );
    expect(told.some((n) => n.body?.includes('They said: "kal shaam 6 baje"'))).toBe(true);
    expect(told.some((n) => n.body?.startsWith("Looking for 2.5 BHK, in Baner."))).toBe(true);

    // A new time moves the same callback.
    expect(
      await processOutboxEvent(deps(), await ask(`${tomorrow}T11:00:00+05:30`, "11 baje")),
    ).toBe("processed");
    list = await tasks();
    expect(list).toHaveLength(1);
    expect(list[0]!.dueAt).toEqual(new Date(`${tomorrow}T11:00:00+05:30`));

    // 10 minutes before: the person is reminded, once.
    const { logger } = testLogger();
    await db.withOrg(orgId, (tx) =>
      tx.crmTask.update({
        where: { id: task.id },
        data: { dueAt: new Date(Date.now() + 5 * 60_000) },
      }),
    );
    expect(await sendCallbackAlerts(db, logger)).toBeGreaterThanOrEqual(1);
    await sendCallbackAlerts(db, logger);
    const reminders = await db.withOrg(orgId, (tx) =>
      tx.inAppNotification.findMany({
        where: { dedupeKey: { startsWith: `callback-remind:${task.id}` } },
      }),
    );
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.title).toMatch(/^Soon: Call back/);

    // Still open 30 minutes after: the owner and admins hear about it, once.
    await db.withOrg(orgId, (tx) =>
      tx.crmTask.update({
        where: { id: task.id },
        data: { dueAt: new Date(Date.now() - 40 * 60_000) },
      }),
    );
    expect(await sendCallbackAlerts(db, logger)).toBeGreaterThanOrEqual(1);
    await sendCallbackAlerts(db, logger);
    const missed = await db.withOrg(orgId, (tx) =>
      tx.inAppNotification.findMany({
        where: { dedupeKey: { startsWith: `callback-missed:${task.id}` } },
      }),
    );
    expect(missed).toHaveLength(1);
    expect(missed[0]).toMatchObject({ userId: ownerId, kind: "SYSTEM_ALERT" });
    expect(missed[0]!.title).toMatch(/^Missed callback: Call back/);

    // Done: nothing more.
    await db.withOrg(orgId, (tx) =>
      tx.crmTask.update({ where: { id: task.id }, data: { status: "DONE", doneAt: new Date() } }),
    );
    const due = await db.prisma.$queryRaw<Array<{ task_id: string }>>`
      SELECT task_id FROM crm_due_callback_alerts(1000)`;
    expect(due.some((d) => d.task_id === task.id)).toBe(false);
  });
});

describe("options on WhatsApp (owner, 16 Dec)", () => {
  it("gives the owner one task due today to send options, even when asked twice", async () => {
    const { orgId, ownerId, fx } = await company();
    const ask = async () => {
      const eventId = await db.withOrg(orgId, (tx) =>
        emitEvent(tx, {
          type: "options.requested",
          organizationId: orgId,
          payload: {
            contactId: fx.contact.id,
            summary: "Looking for 3 BHK, budget up to ₹1.7 crore, self use.",
            callerWords: null,
          },
        }),
      );
      return { eventId: eventId!, organizationId: orgId };
    };
    const first = await ask();
    expect(await processOutboxEvent(deps(), first)).toBe("processed");
    expect(await processOutboxEvent(deps(), first)).toBe("skipped");
    expect(await processOutboxEvent(deps(), await ask())).toBe("processed");
    const tasks = await db.withOrg(orgId, (tx) =>
      tx.crmTask.findMany({ where: { contactId: fx.contact.id } }),
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ ownerUserId: ownerId, priority: "HIGH", status: "OPEN" });
    expect(tasks[0]!.title).toMatch(/^Send options on WhatsApp: /);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    expect(tasks[0]!.dueDate?.toISOString().slice(0, 10)).toBe(today);
    const told = await db.withOrg(orgId, (tx) =>
      tx.inAppNotification.findMany({ where: { userId: ownerId, kind: "TASK_DUE" } }),
    );
    expect(told.filter((n) => n.title.startsWith("Send options on WhatsApp"))).toHaveLength(1);
    expect(told.some((n) => n.body?.startsWith("Looking for 3 BHK"))).toBe(true);
  });
});

describe("nightly reconciliation (CRM checks)", () => {
  it("reports a unit marked booked without a booking", async () => {
    const { orgId, fx } = await company();
    const unit = await db.withOrg(orgId, (tx) =>
      tx.unit.create({
        data: {
          organizationId: orgId,
          projectId: fx.project.id,
          unitNumber: "R1",
          unitType: "BHK1",
          carpetAreaHundredths: 50_000,
          status: "BOOKED",
        },
      }),
    );
    const { logger, lines } = testLogger();
    await runReconciliation({ db, logger, stuckAfterMinutes: 15 });
    const warn = lines.find((l) => l.includes("CRM problems found"));
    expect(warn).toBeDefined();
    expect(warn).toContain(unit.id);
    expect(warn).toContain("UNIT_BOOKED_WITHOUT_BOOKING");
  });
});
