import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/client.ts";
import { claimOutboxBatch, outboxProblemReport } from "../src/outbox.ts";
import { createTestDb, createTestOrganization } from "../src/testing.ts";

let db: Db;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db?.disconnect();
});

describe("outbox relay functions", () => {
  it("claims ready events from every company exactly once", async () => {
    const a = await createTestOrganization(db, "Relay A");
    const b = await createTestOrganization(db, "Relay B");
    const claimed = await claimOutboxBatch(db, { limit: 500, requeueAfterMinutes: 15 });
    const orgs = claimed.map((c) => c.organizationId);
    expect(orgs).toContain(a.organization.id);
    expect(orgs).toContain(b.organization.id);
    const again = await claimOutboxBatch(db, { limit: 500, requeueAfterMinutes: 15 });
    expect(again.map((c) => c.id)).not.toEqual(expect.arrayContaining(claimed.map((c) => c.id)));
    const status = await db.withOrg(a.organization.id, (tx) =>
      tx.outboxEvent.findFirstOrThrow({ where: { type: "organization.created" } }),
    );
    expect(status.status).toBe("QUEUED");
  });

  it("reports failed events without exposing payloads", async () => {
    const a = await createTestOrganization(db, "Report A");
    await db.withOrg(a.organization.id, (tx) =>
      tx.outboxEvent.updateMany({ data: { status: "FAILED", attempts: 8, lastError: "boom" } }),
    );
    const report = await outboxProblemReport(db, { stuckAfterMinutes: 30, sampleLimit: 200 });
    expect(report.failedCount).toBeGreaterThanOrEqual(1);
    const sample = report.samples.find((s) => s.organizationId === a.organization.id);
    expect(sample).toMatchObject({ problem: "failed", attempts: 8, lastError: "boom" });
    expect(sample).not.toHaveProperty("payload");
  });

  it("the app role still cannot read other companies' outbox rows directly", async () => {
    expect(await db.prisma.outboxEvent.count()).toBe(0);
  });
});
