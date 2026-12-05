import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { createHandlerRegistry, HandlerRegistry } from "../src/handlers/index.ts";
import { auditOrganizationCreated } from "../src/handlers/organization-created.ts";
import { processOutboxEvent } from "../src/outbox/process-event.ts";
import { runReconciliation } from "../src/reconcile.ts";
import { startWorker } from "../src/worker.ts";
import { ownerQuery, testLogger, testWorkerEnv } from "./helpers.ts";

let db: Db;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db?.disconnect();
});

async function orgWithEvent() {
  const { organization } = await createTestOrganization(db);
  const event = await db.withOrg(organization.id, (tx) =>
    tx.outboxEvent.findFirstOrThrow({ where: { type: "organization.created" } }),
  );
  return { orgId: organization.id, event };
}

const auditCount = (orgId: string) => db.withOrg(orgId, (tx) => tx.auditEvent.count());

describe("organization.created handler", () => {
  it("running the handler twice creates only one audit row", async () => {
    const { orgId, event } = await orgWithEvent();
    const { logger } = testLogger();
    // Remove the entry written at creation (owner role), so the handler must write it.
    await ownerQuery("DELETE FROM audit_events WHERE source_event_id = $1", [event.id]);
    expect(await auditCount(orgId)).toBe(0);
    for (let i = 0; i < 2; i++) {
      await db.withOrg(orgId, (tx) =>
        auditOrganizationCreated.handle({
          tx,
          event: { ...event, userId: null, attempts: 0 },
          payload: event.payload as never,
          logger,
        }),
      );
    }
    expect(await auditCount(orgId)).toBe(1);
    const audit = await db.withOrg(orgId, (tx) => tx.auditEvent.findFirstOrThrow());
    expect(audit).toMatchObject({
      action: "organization.created",
      entityType: "organization",
      entityId: orgId,
      sourceEventId: event.id,
    });
  });

  it("processing the same event twice: second run is skipped, still one audit row", async () => {
    const { orgId, event } = await orgWithEvent();
    const deps = {
      db,
      registry: createHandlerRegistry(),
      logger: testLogger().logger,
      maxAttempts: 3,
    };
    const ref = { eventId: event.id, organizationId: orgId };
    expect(await processOutboxEvent(deps, ref)).toBe("processed");
    expect(await processOutboxEvent(deps, ref)).toBe("skipped");
    expect(await auditCount(orgId)).toBe(1);
    const after = await db.withOrg(orgId, (tx) =>
      tx.outboxEvent.findUniqueOrThrow({ where: { id: event.id } }),
    );
    expect(after.status).toBe("PROCESSED");
    expect(after.processedAt).toBeInstanceOf(Date);
  });
});

describe("failures", () => {
  const failing = () =>
    new HandlerRegistry().register(auditOrganizationCreated).register({
      name: "test.always-fails",
      eventType: "organization.created",
      handle: async () => {
        throw new Error("downstream unavailable for +919876500001");
      },
    });

  it("rolls back, retries with backoff, then marks FAILED at the limit", async () => {
    const { orgId, event } = await orgWithEvent();
    const deps = { db, registry: failing(), logger: testLogger().logger, maxAttempts: 2 };
    const ref = { eventId: event.id, organizationId: orgId };

    expect(await processOutboxEvent(deps, ref)).toBe("retry");
    let row = await db.withOrg(orgId, (tx) =>
      tx.outboxEvent.findUniqueOrThrow({ where: { id: event.id } }),
    );
    expect(row).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(row.availableAt.getTime()).toBeGreaterThan(Date.now());
    expect(row.lastError).toContain("[PHONE]"); // personal data hidden in stored errors too
    expect(
      await db.withOrg(orgId, (tx) => tx.outboxEvent.count({ where: { status: "PROCESSED" } })),
    ).toBe(0);

    expect(await processOutboxEvent(deps, ref)).toBe("failed");
    row = await db.withOrg(orgId, (tx) =>
      tx.outboxEvent.findUniqueOrThrow({ where: { id: event.id } }),
    );
    expect(row).toMatchObject({ status: "FAILED", attempts: 2 });

    const report = await runReconciliation({
      db,
      logger: testLogger().logger,
      stuckAfterMinutes: 30,
    });
    expect(report.samples.map((s) => s.eventId)).toContain(event.id);
    expect(await processOutboxEvent(deps, ref)).toBe("skipped");
  });
});

describe("worker end to end (pg-boss)", () => {
  it("relays a new event through pg-boss and runs its handler", async () => {
    const { logger, lines } = testLogger();
    const worker = await startWorker({ env: testWorkerEnv(), db, logger, pollOutbox: false });
    try {
      const { orgId, event } = await orgWithEvent();
      expect(await worker.relayNow()).toBeGreaterThan(0);
      const processed = () =>
        db.withOrg(orgId, (tx) => tx.outboxEvent.count({ where: { status: "PROCESSED" } }));
      const deadline = Date.now() + 55_000;
      // Other tests may have left events waiting; keep relaying until ours is done.
      while ((await processed()) === 0 && Date.now() < deadline) {
        await worker.relayNow();
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(await processed()).toBe(1);
      // One audit row for our event (other handlers, such as the starter journeys, add their own).
      expect(
        await db.withOrg(orgId, (tx) =>
          tx.auditEvent.count({ where: { sourceEventId: event.id } }),
        ),
      ).toBe(1);
      const processedLine = lines.find((l) => l.includes("outbox event processed"));
      expect(processedLine).toMatch(/"jobId":"[0-9a-f-]{36}"/);

      const schedules = await worker.boss.getSchedules();
      expect(schedules).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "nightly-reconciliation",
            cron: "30 2 * * *",
            options: expect.objectContaining({ tz: "Asia/Kolkata" }),
          }),
        ]),
      );
    } finally {
      await worker.stop();
    }
    expect(lines.some((l) => l.includes("worker stopped"))).toBe(true);
  }, 90_000);
});
