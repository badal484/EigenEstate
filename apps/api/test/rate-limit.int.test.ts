import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createTestDb } from "@eigen/db/testing";
import { PostgresRateLimiter } from "../src/lib/rate-limiter.ts";
import { csrf, testApp } from "./helpers.ts";

const db = createTestDb();
afterAll(() => db.disconnect());

describe("rate limits shared through Postgres", () => {
  it("two API instances share one limit", async () => {
    // A fresh limiter name per run, so counters from other runs do not interfere.
    const name = `test-${randomUUID()}`;
    const limiters = () => ({
      ip: new PostgresRateLimiter(db, `${name}-ip`, 1000, 60_000),
      email: new PostgresRateLimiter(db, `${name}-who`, 3, 60_000),
    });
    const a = await testApp({ db, limiters: limiters() });
    const b = await testApp({ db, limiters: limiters() });
    try {
      const email = `nobody-${randomUUID().slice(0, 8)}@example.com`;
      const statuses: number[] = [];
      for (const app of [a.app, b.app, a.app, b.app]) {
        const c = await csrf(app);
        const res = await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          ...c,
          payload: { email, password: "Wrong-Password-123" },
        });
        statuses.push(res.statusCode);
        if (res.statusCode === 429) expect(res.json().error.code).toBe("RATE_LIMITED");
      }
      // Three wrong passwords are counted across both instances; the fourth is refused.
      expect(statuses).toEqual([401, 401, 401, 429]);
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
