import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, emitEvent } from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone, seedCrmFixture } from "@eigen/db/testing";
import type { EmailMessage, EmailSender } from "../src/email/sender.ts";
import { expireDueHolds, queueSiteVisitReminders } from "../src/crm-jobs.ts";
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
