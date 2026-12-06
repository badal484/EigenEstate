import { type CalendarDate, calendarDate } from "../time.ts";

/** Adds whole months to a calendar date, keeping the day where possible (31 Jan + 1 = 28/29 Feb). */
export function addMonths(date: CalendarDate, months: number): CalendarDate {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, last);
  return calendarDate(`${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`);
}
