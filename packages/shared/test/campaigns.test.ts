import { describe, expect, it } from "vitest";
import {
  afterCallAttempt,
  allSteps,
  attributeTo,
  autoPauseReason,
  callSlotsForNumber,
  campaignBodySchema,
  checkWindow,
  effectiveCallWindow,
  indiaClock,
  journeyStepSchema,
  journeySummary,
  nextAllowedTime,
  VOICE_GOAL_PURPOSE,
  nextStep,
  pickVariant,
  sendsThisTick,
  BUYER_DEADLINE_KINDS,
  BUYER_DEADLINE_TASK,
  STARTER_JOURNEYS,
  type JourneyStep,
} from "../src/index.ts";

/** An India time as a UTC instant: ist("2026-12-07T09:00") is 03:30 UTC. */
const ist = (local: string) => new Date(`${local}:00+05:30`);

// 2026-12-07 is a Monday; 2026-12-12 Saturday; 2026-12-13 Sunday.
const MON_TO_SAT = [1, 2, 3, 4, 5, 6];
const legal = effectiveCallWindow({
  startMinute: 0,
  endMinute: 1440,
  days: MON_TO_SAT,
  holidays: [],
});

describe("calling window (India time, server clock)", () => {
  it("never wider than the law: 09:00 to 21:00", () => {
    expect(legal.startMinute).toBe(540);
    expect(legal.endMinute).toBe(1260);
  });
  it("08:59 is refused, 09:00 is allowed", () => {
    expect(checkWindow(ist("2026-12-07T08:59"), legal)).toEqual({
      allowed: false,
      reason: "BEFORE_WINDOW",
    });
    expect(checkWindow(ist("2026-12-07T09:00"), legal)).toEqual({ allowed: true });
  });
  it("20:59 is allowed, 21:00 is refused", () => {
    expect(checkWindow(ist("2026-12-07T20:59"), legal)).toEqual({ allowed: true });
    expect(checkWindow(ist("2026-12-07T21:00"), legal)).toEqual({
      allowed: false,
      reason: "AFTER_WINDOW",
    });
  });
  it("weekends follow the company's calling days", () => {
    expect(checkWindow(ist("2026-12-13T11:00"), legal)).toEqual({
      allowed: false,
      reason: "NOT_A_CALLING_DAY",
    });
    expect(checkWindow(ist("2026-12-12T11:00"), legal).allowed).toBe(true);
  });
  it("company holidays are closed all day", () => {
    const w = effectiveCallWindow({
      startMinute: 600,
      endMinute: 1140,
      days: MON_TO_SAT,
      holidays: ["2026-12-08"],
    });
    expect(checkWindow(ist("2026-12-08T12:00"), w)).toEqual({ allowed: false, reason: "HOLIDAY" });
  });
  it("a narrower company window applies; a wider one is cut to the law", () => {
    const w = effectiveCallWindow({
      startMinute: 600,
      endMinute: 1140,
      days: MON_TO_SAT,
      holidays: [],
    });
    expect(checkWindow(ist("2026-12-07T09:30"), w).allowed).toBe(false);
    expect(checkWindow(ist("2026-12-07T19:00"), w).allowed).toBe(false);
    const wide = effectiveCallWindow({
      startMinute: 300,
      endMinute: 1380,
      days: MON_TO_SAT,
      holidays: [],
    });
    expect(checkWindow(ist("2026-12-07T22:00"), wide).allowed).toBe(false);
  });
  it("fails closed with no window, no days or a bad date", () => {
    const none = effectiveCallWindow({
      startMinute: 1300,
      endMinute: 1400,
      days: MON_TO_SAT,
      holidays: [],
    });
    expect(checkWindow(ist("2026-12-07T12:00"), none)).toEqual({
      allowed: false,
      reason: "NO_WINDOW",
    });
    const noDays = effectiveCallWindow({
      startMinute: 600,
      endMinute: 900,
      days: [],
      holidays: [],
    });
    expect(checkWindow(ist("2026-12-07T12:00"), noDays).allowed).toBe(false);
    expect(checkWindow(new Date("nope"), legal).allowed).toBe(false);
  });
  it("the next allowed time skips nights, Sundays and holidays", () => {
    const w = effectiveCallWindow({
      startMinute: 600,
      endMinute: 1140,
      days: MON_TO_SAT,
      holidays: ["2026-12-14"],
    });
    // Saturday 20:00 → Sunday closed → Monday a holiday → Tuesday 10:00.
    const next = nextAllowedTime(ist("2026-12-12T20:00"), w)!;
    expect(indiaClock(next)).toEqual({ date: "2026-12-15", weekday: 2, minute: 600 });
    // Inside the window: unchanged.
    const at = ist("2026-12-07T11:15");
    expect(nextAllowedTime(at, w)).toEqual(at);
  });
});

describe("pacing and call capacity", () => {
  it("spreads the speed over the ticks and never exceeds it in a minute", () => {
    expect(sendsThisTick({ perMinute: 60, tickMs: 5_000, startedLastMinute: 0 })).toBe(5);
    expect(sendsThisTick({ perMinute: 60, tickMs: 5_000, startedLastMinute: 58 })).toBe(2);
    expect(sendsThisTick({ perMinute: 1, tickMs: 5_000, startedLastMinute: 0 })).toBe(1);
    expect(sendsThisTick({ perMinute: 1, tickMs: 5_000, startedLastMinute: 1 })).toBe(0);
  });
  it("calls are limited by company and number concurrency, per-minute and daily caps", () => {
    const base = {
      maxConcurrentCompany: 3,
      liveCompany: 0,
      maxConcurrentNumber: 2,
      liveNumber: 0,
      perMinuteNumber: 2,
      startedLastMinuteNumber: 0,
      dailyCapNumber: 150,
      startedTodayNumber: 0,
    };
    expect(callSlotsForNumber(base)).toBe(2);
    expect(callSlotsForNumber({ ...base, liveCompany: 3 })).toBe(0);
    expect(callSlotsForNumber({ ...base, startedTodayNumber: 150 })).toBe(0);
    expect(callSlotsForNumber({ ...base, startedLastMinuteNumber: 1 })).toBe(1);
  });
});

describe("call retries", () => {
  const endedAt = new Date("2026-12-07T06:00:00Z");
  const input = { attempts: 1, maxAttempts: 3, endedAt, retryGapMinutes: 240 };
  it("no answer is retried 4 hours later, up to 3 attempts", () => {
    expect(afterCallAttempt({ ...input, result: "NO_ANSWER" })).toEqual({
      status: "SCHEDULED",
      notBefore: new Date("2026-12-07T10:00:00Z"),
    });
    expect(afterCallAttempt({ ...input, attempts: 3, result: "NO_ANSWER" })).toEqual({
      status: "FAILED",
      reason: "NO_ANSWER_LIMIT",
    });
  });
  it("voicemail is a retry, not a success", () => {
    expect(afterCallAttempt({ ...input, result: "VOICEMAIL" }).status).toBe("SCHEDULED");
  });
  it("wrong number fails for good; don't call opts out", () => {
    expect(afterCallAttempt({ ...input, result: "WRONG_NUMBER" })).toEqual({
      status: "FAILED",
      reason: "WRONG_NUMBER",
    });
    expect(afterCallAttempt({ ...input, result: "DONT_CALL" })).toEqual({ status: "OPTED_OUT" });
    expect(afterCallAttempt({ ...input, result: "ANSWERED" })).toEqual({ status: "COMPLETED" });
  });
});

describe("auto-pause", () => {
  const base = {
    sends: 100,
    optOuts: 0,
    failures: 0,
    complaints: 0,
    qualityDropped: false,
    spentMinor: 0n,
    budgetMinor: null,
    minSends: 50,
    optOutBp: 300,
    failureBp: 2500,
  };
  it("pauses on opt-outs, failures, quality, complaints and budget", () => {
    expect(autoPauseReason(base)).toBeNull();
    expect(autoPauseReason({ ...base, optOuts: 4 })).toBe("OPT_OUTS_HIGH");
    expect(autoPauseReason({ ...base, optOuts: 3 })).toBeNull();
    expect(autoPauseReason({ ...base, failures: 26 })).toBe("FAILURES_HIGH");
    expect(autoPauseReason({ ...base, qualityDropped: true })).toBe("QUALITY_DROPPED");
    expect(autoPauseReason({ ...base, complaints: 1 })).toBe("COMPLAINTS");
    expect(autoPauseReason({ ...base, spentMinor: 500n, budgetMinor: 500n })).toBe(
      "BUDGET_REACHED",
    );
  });
  it("waits for enough sends before judging rates", () => {
    expect(autoPauseReason({ ...base, sends: 10, optOuts: 5 })).toBeNull();
  });
});

describe("attribution (last touch)", () => {
  const day = 86_400_000;
  const result = new Date("2026-12-20T10:00:00Z");
  const touch = (daysBefore: number, campaignId: string) => ({
    at: new Date(result.getTime() - daysBefore * day),
    campaignId,
    journeyId: null,
  });
  it("the last touch inside the window wins", () => {
    expect(attributeTo([touch(10, "a"), touch(3, "b")], result, 14)?.campaignId).toBe("b");
  });
  it("nothing outside the window; nothing after the result", () => {
    expect(attributeTo([touch(15, "a")], result, 14)).toBeNull();
    expect(attributeTo([touch(15, "a")], result, 60)?.campaignId).toBe("a");
    expect(attributeTo([touch(-1, "a")], result, 14)).toBeNull();
  });
});

describe("A/B split", () => {
  it("is stable per contact and roughly follows the percentages", () => {
    const variants = [
      { key: "A", percent: 70 },
      { key: "B", percent: 30 },
    ];
    const id = "8f2c1a3e-0000-4000-8000-000000000001";
    expect(pickVariant(id, variants)).toBe(pickVariant(id, variants));
    let a = 0;
    for (let i = 0; i < 2000; i++) {
      if (pickVariant(`contact-${i}-${i * 7919}`, variants) === "A") a++;
    }
    expect(a / 2000).toBeGreaterThan(0.6);
    expect(a / 2000).toBeLessThan(0.8);
  });
});

describe("campaign body", () => {
  it("caps the voice context at 500 characters", () => {
    const body = {
      name: "Launch",
      purpose: "MARKETING",
      channels: ["VOICE"],
      voiceGoal: "NEW_LAUNCH",
      audienceId: "8f2c1a3e-0000-4000-8000-000000000001",
      startAt: "2026-12-07T05:00:00.000Z",
    };
    expect(campaignBodySchema.safeParse({ ...body, voiceContext: "x".repeat(500) }).success).toBe(
      true,
    );
    expect(campaignBodySchema.safeParse({ ...body, voiceContext: "x".repeat(501) }).success).toBe(
      false,
    );
  });
});

describe("journeys", () => {
  const steps: JourneyStep[] = [
    { id: "w", type: "WAIT", minutes: 5 },
    {
      id: "c",
      type: "CONDITION",
      check: "REPLIED",
      value: null,
      yes: [],
      no: [{ id: "call", type: "AI_CALL", goal: "CONFIRM_SITE_VISIT" }],
    },
    { id: "t", type: "TAG", add: "done", remove: null },
  ];
  it("walks branches and continues after the condition", () => {
    expect(nextStep(steps, "w")?.id).toBe("c");
    expect(nextStep(steps, "c", "no")?.id).toBe("call");
    expect(nextStep(steps, "c", "yes")?.id).toBe("t");
    expect(nextStep(steps, "call")?.id).toBe("t");
    expect(nextStep(steps, "t")).toBeNull();
  });
  it("the seven starter journeys are valid, have unique step ids and are summarised in English and Hindi", () => {
    expect(STARTER_JOURNEYS).toHaveLength(7);
    for (const j of STARTER_JOURNEYS) {
      for (const s of j.steps) expect(journeyStepSchema.safeParse(s).success).toBe(true);
      const ids = allSteps(j.steps).map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(j.name.hi).not.toBe(j.name.en);
      const en = journeySummary(j.trigger, j.steps, "en");
      const hi = journeySummary(j.trigger, j.steps, "hi");
      expect(en.length).toBeGreaterThan(10);
      expect(hi).not.toBe(en);
      expect(hi).toMatch(/[ऀ-ॿ]/);
      // A service journey never makes a marketing call (the API refuses to save it).
      for (const step of allSteps(j.steps)) {
        if (step.type === "AI_CALL" && j.purpose === "SERVICE") {
          expect(VOICE_GOAL_PURPOSE[step.goal], `${j.key}:${step.id}`).toBe("SERVICE");
        }
      }
    }
  });

  it("the new-lead starter follows up the enquiry by a service call", () => {
    const lead = STARTER_JOURNEYS.find((j) => j.key === "new_lead_follow_up")!;
    expect(journeySummary(lead.trigger, lead.steps, "en")).toContain(
      "AI call (follow up the enquiry)",
    );
  });
});

describe("buyer deadline reminders (ADR 0073)", () => {
  it("cover the buyer's own deadlines only, with a sentence in English and Hindi", () => {
    expect(BUYER_DEADLINE_KINDS).not.toContain("INSTALMENT"); // Payment reminders owns these
    expect(BUYER_DEADLINE_KINDS).not.toContain("OTHER"); // titles written for the team
    for (const kind of BUYER_DEADLINE_KINDS) {
      const t = BUYER_DEADLINE_TASK[kind];
      expect(t.en.length, kind).toBeGreaterThan(20);
      expect(t.hi, kind).toMatch(/[ऀ-ॿ]/);
    }
  });
  it("the starter sends email only for now (WhatsApp waits for Meta approval)", () => {
    const j = STARTER_JOURNEYS.find((x) => x.key === "deadline_reminders")!;
    expect(j.trigger).toBe("DEADLINE_DUE");
    expect(j.purpose).toBe("SERVICE");
    expect(j.exitRules).toEqual(["DEADLINE_DONE"]);
    for (const s of allSteps(j.steps)) {
      if (s.type === "SEND_TEMPLATE") expect(s.channels).toEqual(["EMAIL"]);
    }
  });
});
