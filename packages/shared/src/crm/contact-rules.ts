import type { ContactChannel, ContactPurpose } from "./enums.ts";

/**
 * The ONE decision on whether a contact may be contacted. The database loads the facts
 * (packages/db canContact()), this pure function decides, so every reason is unit-tested.
 */
export const CONTACT_DECISION_REASONS = [
  "OK",
  "OPTED_OUT",
  "INVALID_NUMBER",
  "INVALID_EMAIL",
  "SUPPRESSED",
  "NO_CONSENT",
  "WITHDRAWN",
  "QUIET_HOURS",
  "AVOID_DAY",
  "WEEKLY_LIMIT",
  "DND_CHECK_NEEDED",
  "DND_REGISTERED",
] as const;
export type ContactDecisionReason = (typeof CONTACT_DECISION_REASONS)[number];

export interface ContactDecision {
  allowed: boolean;
  reason: ContactDecisionReason;
}

/** Legal calling/marketing window in India (TRAI): 09:00 to 21:00. Company rules may only narrow it. */
export const LEGAL_WINDOW = { startMinute: 9 * 60, endMinute: 21 * 60 } as const;

export interface ContactRules {
  /** Minutes after midnight (India time) when calls and marketing may start / must stop. */
  quietEndsMinute: number;
  quietStartsMinute: number;
  /** Days with no calls or marketing: 0 = Sunday ... 6 = Saturday (India time). */
  avoidDays: readonly number[];
  maxMarketingPerWeek: number;
  timeZone: string;
}

export const DEFAULT_CONTACT_RULES: ContactRules = {
  quietEndsMinute: LEGAL_WINDOW.startMinute,
  quietStartsMinute: LEGAL_WINDOW.endMinute,
  avoidDays: [],
  maxMarketingPerWeek: 3,
  timeZone: "Asia/Kolkata",
};

/** National do-not-disturb registry status of a phone number. */
export type DndStatus = "NOT_CHECKED" | "REGISTERED" | "NOT_REGISTERED";

export interface ContactFacts {
  optedOutOfEverything: boolean;
  /** The address for the channel: an E.164 phone (CALL/SMS/WHATSAPP) or an email. Null if none valid. */
  address: string | null;
  suppressed: boolean;
  /** Latest consent record for this channel and purpose, if any. */
  latestConsent: "GRANTED" | "WITHDRAWN" | null;
  /** Marketing messages sent to this contact in the last 7 days. */
  marketingSentLast7Days: number;
  dnd: DndStatus;
}

/** Local minutes after midnight and weekday (0 = Sunday) of an instant in a time zone. */
export function localClock(at: Date, timeZone: string): { minute: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    minute: Number(get("hour")) * 60 + Number(get("minute")),
    weekday: days.indexOf(get("weekday")),
  };
}

/** The stricter of the company rule and the legal window. */
export function effectiveWindow(rules: ContactRules) {
  return {
    startMinute: Math.max(rules.quietEndsMinute, LEGAL_WINDOW.startMinute),
    endMinute: Math.min(rules.quietStartsMinute, LEGAL_WINDOW.endMinute),
  };
}

/** Calls (any purpose) and marketing messages respect quiet hours and avoided days. */
function timeRulesApply(channel: ContactChannel, purpose: ContactPurpose): boolean {
  return channel === "CALL" || purpose === "MARKETING";
}

export function decideContact(
  channel: ContactChannel,
  purpose: ContactPurpose,
  at: Date,
  facts: ContactFacts,
  rules: ContactRules = DEFAULT_CONTACT_RULES,
): ContactDecision {
  const no = (reason: ContactDecisionReason): ContactDecision => ({ allowed: false, reason });
  if (facts.optedOutOfEverything) return no("OPTED_OUT");
  if (!facts.address) return no(channel === "EMAIL" ? "INVALID_EMAIL" : "INVALID_NUMBER");
  if (facts.suppressed) return no("SUPPRESSED");
  if (facts.latestConsent === null) return no("NO_CONSENT");
  if (facts.latestConsent === "WITHDRAWN") return no("WITHDRAWN");
  if (timeRulesApply(channel, purpose)) {
    const { minute, weekday } = localClock(at, rules.timeZone);
    const window = effectiveWindow(rules);
    // Allowed from 09:00:00 up to (not including) 21:00:00.
    if (minute < window.startMinute || minute >= window.endMinute) return no("QUIET_HOURS");
    if (rules.avoidDays.includes(weekday)) return no("AVOID_DAY");
  }
  if (purpose === "MARKETING" && facts.marketingSentLast7Days >= rules.maxMarketingPerWeek) {
    return no("WEEKLY_LIMIT");
  }
  if (purpose === "MARKETING" && (channel === "CALL" || channel === "SMS")) {
    if (facts.dnd === "NOT_CHECKED") return no("DND_CHECK_NEEDED");
    if (facts.dnd === "REGISTERED") return no("DND_REGISTERED");
  }
  return { allowed: true, reason: "OK" };
}
