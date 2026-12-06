/**
 * Response targets counted in business hours, India time (UTC+05:30, no daylight saving):
 * only on working days, between the opening and closing time, never on a holiday.
 */
import { z } from "zod";

export const businessHoursSchema = z.object({
  /** ISO weekdays: 1 = Monday ... 7 = Sunday. */
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
export type BusinessHours = z.infer<typeof businessHoursSchema>;

export interface BusinessCalendar extends BusinessHours {
  /** "YYYY-MM-DD" days with no business hours (Indian holidays, set by the company or staff). */
  holidays: readonly string[];
}

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  days: [1, 2, 3, 4, 5, 6],
  start: "09:30",
  end: "18:30",
};

const IST_MS = (5 * 60 + 30) * 60_000;
const DAY_MS = 86_400_000;
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The India-time calendar date and minute of the day of an instant. */
function istParts(at: Date) {
  const local = new Date(at.getTime() + IST_MS);
  const date = local.toISOString().slice(0, 10);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const weekday = ((local.getUTCDay() + 6) % 7) + 1;
  return { date, minute, weekday, dayStartUtc: Date.parse(`${date}T00:00:00Z`) - IST_MS };
}

function isWorkingDay(cal: BusinessCalendar, date: string, weekday: number) {
  return cal.days.includes(weekday) && !cal.holidays.includes(date);
}

/** Is this instant inside business hours? */
export function inBusinessHours(cal: BusinessCalendar, at: Date): boolean {
  const p = istParts(at);
  return (
    isWorkingDay(cal, p.date, p.weekday) &&
    p.minute >= minutesOf(cal.start) &&
    p.minute < minutesOf(cal.end)
  );
}

/**
 * The instant `hours` business hours after `from`. A request that arrives outside business hours
 * starts counting at the next opening. Looks at most a year ahead.
 */
export function addBusinessHours(cal: BusinessCalendar, from: Date, hours: number): Date {
  const open = minutesOf(cal.start);
  const close = minutesOf(cal.end);
  if (close <= open) throw new Error("business hours must close after they open");
  let remaining = Math.round(hours * 60);
  let cursor = from.getTime();
  for (let i = 0; i < 400; i += 1) {
    const p = istParts(new Date(cursor));
    if (isWorkingDay(cal, p.date, p.weekday)) {
      const segmentStart = Math.max(cursor, p.dayStartUtc + open * 60_000);
      const segmentEnd = p.dayStartUtc + close * 60_000;
      const available = Math.max(0, (segmentEnd - segmentStart) / 60_000);
      if (remaining <= available) return new Date(segmentStart + remaining * 60_000);
      remaining -= available;
    }
    cursor = p.dayStartUtc + DAY_MS;
  }
  throw new Error("no business hours within a year");
}

/** Business minutes between two instants (for "time left" and average response times). */
export function businessMinutesBetween(cal: BusinessCalendar, from: Date, to: Date): number {
  if (to <= from) return 0;
  const open = minutesOf(cal.start);
  const close = minutesOf(cal.end);
  let total = 0;
  let cursor = from.getTime();
  for (let i = 0; i < 400 && cursor < to.getTime(); i += 1) {
    const p = istParts(new Date(cursor));
    const dayEnd = p.dayStartUtc + DAY_MS;
    if (isWorkingDay(cal, p.date, p.weekday)) {
      const a = Math.max(cursor, p.dayStartUtc + open * 60_000);
      const b = Math.min(to.getTime(), p.dayStartUtc + close * 60_000);
      if (b > a) total += (b - a) / 60_000;
    }
    cursor = dayEnd;
  }
  return Math.round(total);
}
