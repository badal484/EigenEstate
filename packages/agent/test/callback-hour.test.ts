import { describe, expect, it } from "vitest";
import { callbackHourProblem } from "../src/tools/crm.ts";

describe("a callback hour must come from the customer (owner, 10 Dec)", () => {
  const sixPm = new Date("2026-12-11T18:00:00+05:30");
  it("books when their words name the hour", () => {
    for (const words of [
      "kal shaam 6 baje",
      "Tomorrow evening at 6",
      "six pm",
      "कल शाम छह बजे",
      "18:00",
    ]) {
      expect(callbackHourProblem(words, sixPm), words).toBeNull();
    }
    expect(callbackHourProblem("dopahar ko", new Date("2026-12-11T12:00:00+05:30"))).toBeNull();
  });
  it("refuses a time they never said", () => {
    for (const words of ["call me later", "kal shaam ko call karna", "evening", "7 pm"]) {
      expect(callbackHourProblem(words, sixPm), words).toBe("NO_HOUR_GIVEN");
    }
  });
});
