import { describe, expect, it } from "vitest";
import {
  addDays,
  calendarDate,
  calendarDateFromDb,
  calendarDateSchema,
  calendarDateToDb,
  formatCalendarDate,
  formatDateTime,
  formatDayOf,
  formatNumber,
  isCalendarDate,
  todayIn,
} from "../src/time.ts";

describe("time", () => {
  it("validates calendar dates", () => {
    expect(isCalendarDate("2026-02-28")).toBe(true);
    expect(isCalendarDate("2026-02-29")).toBe(false);
    expect(isCalendarDate("2028-02-29")).toBe(true);
    expect(isCalendarDate("2026-2-1")).toBe(false);
    expect(calendarDateSchema.safeParse("2026-13-01").success).toBe(false);
  });

  it("never shifts a due date by a day when stored and read back", () => {
    const due = calendarDate("2026-03-31");
    expect(calendarDateFromDb(calendarDateToDb(due))).toBe("2026-03-31");
    expect(formatCalendarDate(due)).toBe("31 Mar 2026");
  });

  it("knows 'today' in India even when UTC is still yesterday", () => {
    // 20:00 UTC on 31 Mar is 01:30 on 1 Apr in India.
    const now = new Date("2026-03-31T20:00:00Z");
    expect(todayIn("Asia/Kolkata", now)).toBe("2026-04-01");
    expect(todayIn("UTC", now)).toBe("2026-03-31");
  });

  it("adds days across month and year ends", () => {
    expect(addDays(calendarDate("2026-12-31"), 1)).toBe("2027-01-01");
    expect(addDays(calendarDate("2026-03-01"), -1)).toBe("2026-02-28");
  });

  it("shows UTC moments in Asia/Kolkata", () => {
    expect(formatDateTime("2026-12-04T10:45:00Z")).toBe("4 Dec 2026, 4:15 pm");
    // The India day, even late in the UTC evening.
    expect(formatDayOf("2030-12-31T18:29:59Z")).toBe("31 Dec 2030");
    expect(formatDateTime("2026-12-04T10:45:00Z", { locale: "hi" })).toContain("4:15");
  });

  it("formats numbers with lakh grouping", () => {
    expect(formatNumber(1250000)).toBe("12,50,000");
    expect(formatNumber(12345678901234567890n)).toBe("1,23,45,67,89,01,23,45,67,890");
  });
});
