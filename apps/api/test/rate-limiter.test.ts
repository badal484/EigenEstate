import { describe, expect, it } from "vitest";
import { RateLimiter } from "../src/lib/rate-limiter.ts";

describe("RateLimiter", () => {
  it("allows the limit per window, then refuses until the window ends", () => {
    let now = 0;
    const limiter = new RateLimiter(3, 60_000, () => now);
    expect([1, 2, 3, 4].map(() => limiter.take("ip:1"))).toEqual([true, true, true, false]);
    expect(limiter.take("ip:2")).toBe(true);
    now = 60_001;
    expect(limiter.take("ip:1")).toBe(true);
  });
});
