import { describe, expect, it } from "vitest";
import { ApiError } from "./api.ts";
import { shouldRetry } from "./query-client.ts";

describe("query retries", () => {
  it("never retries an answer that cannot change (not found, not allowed, invalid)", () => {
    for (const status of [400, 401, 403, 404, 409, 410, 422]) {
      expect(shouldRetry(0, new ApiError(status, "X", "x"))).toBe(false);
    }
  });
  it("retries network trouble, server errors, timeouts and rate limits, at most 3 times", () => {
    expect(shouldRetry(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetry(0, new ApiError(500, "X", "x"))).toBe(true);
    expect(shouldRetry(1, new ApiError(503, "X", "x"))).toBe(true);
    expect(shouldRetry(0, new ApiError(429, "X", "x"))).toBe(true);
    expect(shouldRetry(0, new ApiError(408, "X", "x"))).toBe(true);
    expect(shouldRetry(3, new ApiError(500, "X", "x"))).toBe(false);
  });
});
