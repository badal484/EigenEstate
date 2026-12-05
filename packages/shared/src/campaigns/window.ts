/**
 * When outbound campaign calls and messages may go out (Prompt 7). India time always. The
 * company's window can only make the legal window narrower, never wider. Pure functions: the
 * scheduler, the dialler and the last check before dialling all use these with the server clock.
 */

/** The legal outer limit for calls to customers: 09:00 up to (not including) 21:00 India time. */
export const LEGAL_CALL_WINDOW = { startMinute: 9 * 60, endMinute: 21 * 60 } as const;
export const IST_OFFSET_MINUTES = 330;

export interface CallWindowSettings {
  /** Minutes after midnight, India time. */
  startMinute: number;
  endMinute: number;
  /** 0 = Sunday ... 6 = Saturday. */
  days: readonly number[];
  /** Company holidays, "YYYY-MM-DD" (India dates). */
  holidays: readonly string[];
}

export interface EffectiveWindow {
  startMinute: number;
  endMinute: number;
  days: readonly number[];
  holidays: ReadonlySet<string>;
}

/** The stricter of the company setting and the legal window. Empty when they do not overlap. */
export function effectiveCallWindow(s: CallWindowSettings): EffectiveWindow {
  const startMinute = Math.max(LEGAL_CALL_WINDOW.startMinute, Math.floor(s.startMinute));
  const endMinute = Math.min(LEGAL_CALL_WINDOW.endMinute, Math.floor(s.endMinute));
  const days = [...new Set(s.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
  return { startMinute, endMinute, days, holidays: new Set(s.holidays) };
}

/** India date ("YYYY-MM-DD"), weekday and minute of the day for an instant. */
export function indiaClock(at: Date): { date: string; weekday: number; minute: number } {
  const shifted = new Date(at.getTime() + IST_OFFSET_MINUTES * 60_000);
  return {
    date: shifted.toISOString().slice(0, 10),
    weekday: shifted.getUTCDay(),
    minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

export type WindowVerdict =
  | { allowed: true }
  | {
      allowed: false;
      reason: "BEFORE_WINDOW" | "AFTER_WINDOW" | "NOT_A_CALLING_DAY" | "HOLIDAY" | "NO_WINDOW";
    };

/** May a call or campaign message go out at this instant? (Fail closed on bad input.) */
export function checkWindow(at: Date, w: EffectiveWindow): WindowVerdict {
  if (!(at instanceof Date) || Number.isNaN(at.getTime()))
    return { allowed: false, reason: "NO_WINDOW" };
  if (w.endMinute <= w.startMinute || !w.days.length)
    return { allowed: false, reason: "NO_WINDOW" };
  const c = indiaClock(at);
  if (w.holidays.has(c.date)) return { allowed: false, reason: "HOLIDAY" };
  if (!w.days.includes(c.weekday)) return { allowed: false, reason: "NOT_A_CALLING_DAY" };
  if (c.minute < w.startMinute) return { allowed: false, reason: "BEFORE_WINDOW" };
  if (c.minute >= w.endMinute) return { allowed: false, reason: "AFTER_WINDOW" };
  return { allowed: true };
}

/** The first allowed instant at or after `from` (null if none within 60 days). */
export function nextAllowedTime(from: Date, w: EffectiveWindow): Date | null {
  if (checkWindow(from, w).allowed) return from;
  if (w.endMinute <= w.startMinute || !w.days.length) return null;
  const c = indiaClock(from);
  // Midnight India time of `from`'s India date, as a UTC instant.
  const dayStart = Date.parse(`${c.date}T00:00:00Z`) - IST_OFFSET_MINUTES * 60_000;
  for (let d = 0; d <= 60; d++) {
    const candidate = new Date(dayStart + d * 86_400_000 + w.startMinute * 60_000);
    if (candidate.getTime() < from.getTime()) continue;
    if (checkWindow(candidate, w).allowed) return candidate;
  }
  return null;
}
