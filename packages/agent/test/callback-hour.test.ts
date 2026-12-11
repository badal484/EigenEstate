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

describe("dates and minutes are not guessed (owner, 11 Dec, Vinod's call)", () => {
  const sixThirty = new Date("2026-12-16T18:30:00+05:30");
  const sixPm = new Date("2026-12-16T18:00:00+05:30");
  it("never books a time from a date: 'coming back to Ahmedabad after 6. 16th. 15.'", () => {
    const words = "I'll be coming back to Ahmedabad after 6. 16th. 15.";
    expect(callbackHourProblem(words, sixThirty)).toBe("NO_HOUR_GIVEN");
    expect(callbackHourProblem(words, sixPm)).toBe("NO_HOUR_GIVEN");
    expect(callbackHourProblem("after 15th", new Date("2026-12-16T15:00:00+05:30"))).toBe(
      "NO_HOUR_GIVEN",
    );
    expect(callbackHourProblem("16 December", sixPm)).toBe("NO_HOUR_GIVEN");
    expect(callbackHourProblem("16 दिसंबर", sixPm)).toBe("NO_HOUR_GIVEN");
    expect(callbackHourProblem("16 tarikh", sixPm)).toBe("NO_HOUR_GIVEN");
  });
  it("books a date with a time they did say", () => {
    expect(callbackHourProblem("16th evening 6", sixPm)).toBeNull();
    expect(callbackHourProblem("16 tarikh ko shaam 6 baje", sixPm)).toBeNull();
    expect(callbackHourProblem("Dec 16 at 6 pm", sixPm)).toBeNull();
    expect(callbackHourProblem("16 दिसंबर शाम 6 बजे", sixPm)).toBeNull();
  });
  it("books minutes only when they said them", () => {
    expect(callbackHourProblem("6 baje", sixThirty)).toBe("NO_HOUR_GIVEN");
    expect(callbackHourProblem("evening 6", sixThirty)).toBe("NO_HOUR_GIVEN");
    for (const words of ["6:30 pm", "6 30 evening", "half past six", "saade 6 baje", "साढ़े छह बजे"]) {
      expect(callbackHourProblem(words, sixThirty), words).toBeNull();
    }
    expect(callbackHourProblem("sava 6 baje", new Date("2026-12-16T18:15:00+05:30"))).toBeNull();
    expect(callbackHourProblem("paune 6 baje", new Date("2026-12-16T17:45:00+05:30"))).toBe(
      "NO_HOUR_GIVEN", // "paune 6" is 5:45: the hour said is 6, the booked hour 5; ask again
    );
  });
});
