import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appRoleClient } from "./helpers.ts";
import type pg from "pg";
import type { Db } from "../src/client.ts";
import { createTestDb, createTestOrganization } from "../src/testing.ts";

let db: Db;
let app: pg.Client;
beforeAll(async () => {
  db = createTestDb();
  app = await appRoleClient();
});
afterAll(async () => {
  await app?.end();
  await db?.disconnect();
});

describe("platform_health_snapshot", () => {
  it("gives the app role totals across companies, while plain reads see no rows", async () => {
    await createTestOrganization(db, "Health A");
    await createTestOrganization(db, "Health B");
    const plain = await app.query("SELECT count(*)::int AS n FROM outbox_events");
    expect(plain.rows[0].n).toBe(0);
    const snap = await app.query("SELECT * FROM platform_health_snapshot()");
    expect(snap.rows).toHaveLength(1);
    const row = snap.rows[0];
    expect(Number(row.outbox_pending)).toBeGreaterThanOrEqual(2);
    // Counts and times only: no company id, names or payloads come back.
    expect(Object.keys(row)).not.toContain("organization_id");
    expect(Object.keys(row)).not.toContain("payload");
  });
});

describe("platform_today and platform_company_stats", () => {
  it("refuse anyone who is not staff, and give staff numbers per company", async () => {
    const { createTestUser } = await import("../src/testing.ts");
    const { platformCompanyStats, platformToday } = await import("../src/platform.ts");
    const { ownerRoleClient } = await import("./helpers.ts");
    const a = await createTestOrganization(db, "Stats A");
    const b = await createTestOrganization(db, "Stats B");
    await expect(db.withUser(a.owner.id, (tx) => platformToday(tx))).rejects.toThrow(
      /platform admin required/,
    );
    await expect(db.withUser(a.owner.id, (tx) => platformCompanyStats(tx, null))).rejects.toThrow(
      /platform admin required/,
    );
    const staff = await createTestUser(db, "Stats staff");
    const owner = await ownerRoleClient();
    try {
      await owner.query("INSERT INTO platform_admins (user_id, created_by) VALUES ($1, 'test')", [
        staff.id,
      ]);
      const today = await db.withUser(staff.id, (tx) => platformToday(tx));
      expect(today.liveNow).toBeGreaterThanOrEqual(0);
      const all = await db.withUser(staff.id, (tx) => platformCompanyStats(tx, null));
      const ids = all.map((r) => r.organizationId);
      expect(ids).toEqual(expect.arrayContaining([a.organization.id, b.organization.id]));
      const one = await db.withUser(staff.id, (tx) => platformCompanyStats(tx, a.organization.id));
      expect(one).toHaveLength(1);
      expect(one[0]).toMatchObject({ members: 1, contacts: 0, calls30d: 0 });
      // Numbers only: no contact, call or message rows come back.
      expect(Object.keys(one[0]!)).not.toContain("phone");
    } finally {
      await owner.end();
    }
  });
});
