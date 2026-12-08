import { describe, expect, it } from "vitest";
import { assertNoDevFlagsInProduction, devCallsAnyHour } from "../src/dev-flags.ts";

describe("local-testing switches", () => {
  it("lets calls ring at any hour only on a developer's machine", () => {
    expect(devCallsAnyHour({ NODE_ENV: "development", DEV_CALLS_ANY_HOUR: "true" })).toBe(true);
    expect(devCallsAnyHour({ NODE_ENV: "development" })).toBe(false);
    expect(devCallsAnyHour({ NODE_ENV: "production", DEV_CALLS_ANY_HOUR: "true" })).toBe(false);
  });

  it("refuses to start production with the switch on", () => {
    expect(() =>
      assertNoDevFlagsInProduction({ NODE_ENV: "production", DEV_CALLS_ANY_HOUR: "true" }),
    ).toThrow(/DEV_CALLS_ANY_HOUR/);
    expect(() => assertNoDevFlagsInProduction({ NODE_ENV: "production" })).not.toThrow();
  });
});
