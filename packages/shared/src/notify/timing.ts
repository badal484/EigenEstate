import {
  type ContactRules,
  DEFAULT_CONTACT_RULES,
  effectiveWindow,
  localClock,
} from "../crm/contact-rules.ts";

/** WhatsApp: free-form replies are allowed for 24 hours after the customer's last message. */
export const WHATSAPP_WINDOW_MS = 24 * 3_600_000;

export function whatsappWindowOpen(lastInboundAt: Date | null | undefined, now: Date): boolean {
  if (!lastInboundAt) return false;
  const age = now.getTime() - lastInboundAt.getTime();
  return age >= 0 && age < WHATSAPP_WINDOW_MS;
}

/** When the window closes (null if it is not open). */
export function whatsappWindowEndsAt(lastInboundAt: Date | null | undefined): Date | null {
  return lastInboundAt ? new Date(lastInboundAt.getTime() + WHATSAPP_WINDOW_MS) : null;
}

/** Offset (minutes) of a time zone from UTC at an instant. */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** Is `at` inside the allowed sending window (company rules, never wider than 09:00 to 21:00)? */
export function insideSendingWindow(
  at: Date,
  rules: ContactRules = DEFAULT_CONTACT_RULES,
): boolean {
  const { minute, weekday } = localClock(at, rules.timeZone);
  const w = effectiveWindow(rules);
  return minute >= w.startMinute && minute < w.endMinute && !rules.avoidDays.includes(weekday);
}

/**
 * The next moment messages may be sent: `at` itself if inside the window, otherwise the start
 * of the next allowed window (skipping avoided days), in the company's time zone.
 */
export function nextSendingTime(at: Date, rules: ContactRules = DEFAULT_CONTACT_RULES): Date {
  if (insideSendingWindow(at, rules)) return at;
  const w = effectiveWindow(rules);
  const { minute } = localClock(at, rules.timeZone);
  const offset = offsetMinutes(at, rules.timeZone);
  // Local midnight of the day of `at`, as an instant.
  const localNow = at.getTime() + offset * 60_000;
  const midnightLocal = Math.floor(localNow / 86_400_000) * 86_400_000;
  let dayStart = midnightLocal - offset * 60_000;
  if (minute >= w.startMinute) dayStart += 86_400_000;
  for (let i = 0; i < 8; i++) {
    const candidate = new Date(dayStart + w.startMinute * 60_000);
    if (insideSendingWindow(candidate, rules)) return candidate;
    dayStart += 86_400_000;
  }
  return new Date(dayStart + w.startMinute * 60_000);
}
