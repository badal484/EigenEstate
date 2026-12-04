import { describe, expect, it } from "vitest";
import { retryDelayMs } from "../src/outbox.ts";

describe("retry backoff", () => {
  it("doubles each attempt and is capped at one hour", () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([10_000, 20_000, 40_000, 80_000]);
    expect(retryDelayMs(50)).toBe(3_600_000);
  });
});
