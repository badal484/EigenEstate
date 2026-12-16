import { z } from "zod";
import type { Locale } from "./locales.ts";
import { DEFAULT_TIMEZONE, intlLocale } from "./locales.ts";

/**
 * Time rules:
 * - Moments in time (createdAt, a call started) are stored as UTC (timestamptz)
 *   and shown in the viewer's time zone, by default Asia/Kolkata.
 * - Due dates are calendar dates ("2026-03-31") with no time, stored as DATE,
 *   so they never move by a day when time zones change.
 */

declare const calendarDateBrand: unique symbol;
/** A calendar date in "YYYY-MM-DD" form. */
export type CalendarDate = string & { readonly [calendarDateBrand]: true };

const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isCalendarDate(value: string): value is CalendarDate {
  const match = CALENDAR_DATE_RE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function calendarDate(value: string): CalendarDate {
  if (!isCalendarDate(value)) throw new RangeError(`Not a valid calendar date: "${value}"`);
  return value;
}

export const calendarDateSchema = z
  .string()
  .refine(isCalendarDate, { message: "Expected a date as YYYY-MM-DD" })
  .transform((v) => v as CalendarDate);

/** Prisma returns DATE columns as a Date at UTC midnight; this reads it back safely. */
export function calendarDateFromDb(value: Date): CalendarDate {
  return value.toISOString().slice(0, 10) as CalendarDate;
}

/** Converts a calendar date to the Date that Prisma writes into a DATE column. */
export function calendarDateToDb(value: CalendarDate): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Today's date as seen in a time zone (default Asia/Kolkata), e.g. for "due today". */
export function todayIn(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): CalendarDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now) as CalendarDate;
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  const d = calendarDateToDb(date);
  d.setUTCDate(d.getUTCDate() + days);
  return calendarDateFromDb(d);
}

/** Shows a calendar date (no time zone maths involved), e.g. "31 Mar 2026". */
export function formatCalendarDate(
  date: CalendarDate,
  locale: Locale = "en",
  style: Intl.DateTimeFormatOptions["dateStyle"] = "medium",
): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: style, timeZone: "UTC" }).format(
    calendarDateToDb(date),
  );
}

/** Shows a moment in time in a time zone (default Asia/Kolkata), e.g. "4 Dec 2026, 4:15 pm". */
export function formatDateTime(
  value: Date | string,
  options: { locale?: Locale; timeZone?: string } & Pick<
    Intl.DateTimeFormatOptions,
    "dateStyle" | "timeStyle"
  > = {},
): string {
  const {
    locale = "en",
    timeZone = DEFAULT_TIMEZONE,
    dateStyle = "medium",
    timeStyle = "short",
  } = options;
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle, timeStyle, timeZone }).format(
    typeof value === "string" ? new Date(value) : value,
  );
}

/** Shows only the day of a moment in time (default Asia/Kolkata), e.g. "31 Dec 2030". */
export function formatDayOf(
  value: Date | string,
  options: { locale?: Locale; timeZone?: string } = {},
): string {
  const { locale = "en", timeZone = DEFAULT_TIMEZONE } = options;
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone }).format(
    typeof value === "string" ? new Date(value) : value,
  );
}

/** Formats a plain number with Indian grouping in the given language, e.g. 12,50,000. */
export function formatNumber(value: number | bigint, locale: Locale = "en"): string {
  return new Intl.NumberFormat(intlLocale(locale)).format(value);
}
