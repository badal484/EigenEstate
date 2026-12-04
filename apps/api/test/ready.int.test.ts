import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@eigen/db";
import { createTestDb } from "@eigen/db/testing";
import { fakeStorage, testApp } from "./helpers.ts";

let db: Db;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db?.disconnect();
});

describe("ready (real database)", () => {
  it("reports the database as ok", async () => {
    const { app } = await testApp({ db, storage: fakeStorage() });
    const res = await app.inject({ url: "/api/v1/ready" });
    expect(res.json().checks.database.status).toBe("ok");
    await app.close();
  });
});
