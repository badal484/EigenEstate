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
