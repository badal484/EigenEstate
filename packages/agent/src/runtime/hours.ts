/** India-time helpers for working hours, budgets and handover notices. */
const IST_OFFSET_MS = 330 * 60_000;

export interface WorkingHours {
  workingDays: number[];
  workStartMinute: number;
  workEndMinute: number;
}

function istParts(at: Date) {
  const s = new Date(at.getTime() + IST_OFFSET_MS);
  return {
    weekday: s.getUTCDay(),
    minute: s.getUTCHours() * 60 + s.getUTCMinutes(),
    date: s.toISOString().slice(0, 10),
    month: s.toISOString().slice(0, 7),
  };
}

export const istMonth = (at: Date) => istParts(at).month;
export const istDate = (at: Date) => istParts(at).date;

/** Start of the India-time month of `at`, as an instant. */
export function istMonthStart(at: Date): Date {
  return new Date(Date.parse(`${istParts(at).month}-01T00:00:00Z`) - IST_OFFSET_MS);
}

export function isWorkingTime(h: WorkingHours, at: Date): boolean {
  const p = istParts(at);
  return (
    h.workingDays.includes(p.weekday) && p.minute >= h.workStartMinute && p.minute < h.workEndMinute
  );
}

/** "10:00" style, 24-hour (unambiguous in every language). */
export function minuteLabel(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon, Tue, Wed, Thu, Fri, Sat 10:00-19:00". */
export function workingHoursLabel(h: WorkingHours): string {
  const days = [...h.workingDays]
    .sort()
    .map((d) => DAY_NAMES[d])
    .join(", ");
  return `${days} ${minuteLabel(h.workStartMinute)}-${minuteLabel(h.workEndMinute)}`;
}
