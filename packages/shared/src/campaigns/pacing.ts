/**
 * Campaign pacing, retries, auto-pause and attribution (Prompt 7): pure functions.
 */

/** How many sends may start in this tick: speed per minute, spread evenly over the tick. */
export function sendsThisTick(input: {
  perMinute: number;
  tickMs: number;
  /** Sends already started in the last 60 seconds. */
  startedLastMinute: number;
}): number {
  const perMinute = Math.max(0, Math.floor(input.perMinute));
  if (!perMinute) return 0;
  const perTick = Math.max(1, Math.round((perMinute * input.tickMs) / 60_000));
  return Math.max(0, Math.min(perTick, perMinute - input.startedLastMinute));
}

/** How many new calls may be placed now on one number. */
export function callSlotsForNumber(input: {
  maxConcurrentCompany: number;
  liveCompany: number;
  maxConcurrentNumber: number;
  liveNumber: number;
  perMinuteNumber: number;
  startedLastMinuteNumber: number;
  dailyCapNumber: number;
  startedTodayNumber: number;
}): number {
  return Math.max(
    0,
    Math.min(
      input.maxConcurrentCompany - input.liveCompany,
      input.maxConcurrentNumber - input.liveNumber,
      input.perMinuteNumber - input.startedLastMinuteNumber,
      input.dailyCapNumber - input.startedTodayNumber,
    ),
  );
}

export type CallResult =
  | "ANSWERED"
  | "NO_ANSWER"
  | "BUSY"
  | "FAILED"
  | "VOICEMAIL"
  | "CALL_SCREENER"
  | "WRONG_NUMBER"
  | "DONT_CALL";

/** What happens to an enrollment after a call attempt. */
export function afterCallAttempt(input: {
  result: CallResult;
  attempts: number;
  maxAttempts: number;
  endedAt: Date;
  retryGapMinutes: number;
}):
  | { status: "COMPLETED" }
  | { status: "SCHEDULED"; notBefore: Date }
  | { status: "FAILED"; reason: string }
  | { status: "OPTED_OUT" } {
  switch (input.result) {
    case "ANSWERED":
      return { status: "COMPLETED" };
    case "DONT_CALL":
      return { status: "OPTED_OUT" };
    case "WRONG_NUMBER":
      return { status: "FAILED", reason: "WRONG_NUMBER" };
    case "NO_ANSWER":
    case "BUSY":
    case "VOICEMAIL":
    case "CALL_SCREENER":
    case "FAILED":
      if (input.attempts >= input.maxAttempts) {
        return {
          status: "FAILED",
          reason: input.result === "FAILED" ? "CALL_FAILED" : `${input.result}_LIMIT`,
        };
      }
      return {
        status: "SCHEDULED",
        notBefore: new Date(input.endedAt.getTime() + input.retryGapMinutes * 60_000),
      };
  }
}

/** Auto-pause: the first threshold crossed in the rolling window, or null. */
export function autoPauseReason(input: {
  sends: number;
  optOuts: number;
  failures: number;
  complaints: number;
  qualityDropped: boolean;
  spentMinor: bigint;
  budgetMinor: bigint | null;
  minSends: number;
  optOutBp: number;
  failureBp: number;
}): "BUDGET_REACHED" | "COMPLAINTS" | "QUALITY_DROPPED" | "OPT_OUTS_HIGH" | "FAILURES_HIGH" | null {
  if (input.budgetMinor !== null && input.spentMinor >= input.budgetMinor) return "BUDGET_REACHED";
  if (input.complaints > 0) return "COMPLAINTS";
  if (input.qualityDropped) return "QUALITY_DROPPED";
  if (input.sends < input.minSends) return null;
  if (input.optOuts * 10_000 > input.optOutBp * input.sends) return "OPT_OUTS_HIGH";
  if (input.failures * 10_000 > input.failureBp * input.sends) return "FAILURES_HIGH";
  return null;
}

export interface Touch {
  at: Date;
  campaignId: string | null;
  journeyId: string | null;
}

/** Last touch before the result, inside the attribution window; null if none qualifies. */
export function attributeTo(
  touches: readonly Touch[],
  resultAt: Date,
  windowDays: number,
): Touch | null {
  const from = resultAt.getTime() - windowDays * 86_400_000;
  let best: Touch | null = null;
  for (const t of touches) {
    const at = t.at.getTime();
    if (at > resultAt.getTime() || at < from) continue;
    if (!best || at > best.at.getTime()) best = t;
  }
  return best;
}

/** A/B split: a stable variant for a contact from the percentages (sum 100). */
export function pickVariant(
  contactId: string,
  variants: ReadonlyArray<{ key: string; percent: number }>,
): string {
  let h = 0;
  for (const ch of contactId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const roll = h % 100;
  let acc = 0;
  for (const v of variants) {
    acc += v.percent;
    if (roll < acc) return v.key;
  }
  return variants[variants.length - 1]?.key ?? "A";
}
