import { describe, expect, it } from "vitest";
import { MemoryRateLimiter } from "../src/lib/rate-limiter.ts";

describe("MemoryRateLimiter (unit-test stand-in)", () => {
  it("allows the limit per window, then refuses until the window ends", async () => {
    let now = 0;
    const limiter = new MemoryRateLimiter(3, 60_000, () => now);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await limiter.take("ip:1"));
    expect(results).toEqual([true, true, true, false]);
    expect(await limiter.take("ip:2")).toBe(true);
    now = 60_001;
    expect(await limiter.take("ip:1")).toBe(true);
  });
});
