import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createTestDb } from "@eigen/db/testing";
import { PostgresRateLimiter } from "../src/lib/rate-limiter.ts";
import { testApp } from "./helpers.ts";

const db = createTestDb();
afterAll(() => db.disconnect());

describe("rate limits shared through Postgres", () => {
  it("two API instances share one limit", async () => {
    // A fresh limiter name per run, so counters from other runs do not interfere.
    const name = `test-${randomUUID()}`;
    const limiters = () => ({
      ip: new PostgresRateLimiter(db, `${name}-ip`, 3, 60_000),
      email: new PostgresRateLimiter(db, `${name}-who`, 1000, 60_000),
    });
    const a = await testApp({ db, limiters: limiters() });
    const b = await testApp({ db, limiters: limiters() });
    try {
      const statuses: number[] = [];
      for (const app of [a.app, b.app, a.app, b.app]) {
        const res = await app.inject({ method: "GET", url: "/api/v1/auth/google/start" });
        statuses.push(res.statusCode);
        if (res.statusCode === 429) expect(res.json().error.code).toBe("RATE_LIMITED");
      }
      // Three sign-in starts are counted across both instances; the fourth is refused.
      expect(statuses).toEqual([302, 302, 302, 429]);
    } finally {
      await a.app.close();
      await b.app.close();
    }
  });

  it("counts parallel attempts exactly", async () => {
    const limiter = new PostgresRateLimiter(db, `test-${randomUUID()}`, 5, 60_000);
    const results = await Promise.all(Array.from({ length: 12 }, () => limiter.take("same")));
    expect(results.filter(Boolean)).toHaveLength(5);
  });
});
