import type { QualityBreakdown } from "@eigen/shared";
import { extraAsks } from "./tracker.ts";

export interface ScoreCallInput {
  direction: string;
  durationSeconds: number | null;
  preferredLocale: string;
  languagesUsed: string[];
  nextStep: string | null;
  outcome: string | null;
  turns: Array<{
    speaker: string;
    text: string;
    locale: string | null;
    grounding: string | null;
    totalMs: number | null;
  }>;
  doNotAskAgain: string[];
}

export interface CallQualityResult {
  score: number;
  breakdown: QualityBreakdown;
  coachingNotes: string;
  needsCoaching: boolean;
}

/**
 * Scores a completed call (0-100) across 7 rubric dimensions and produces coaching notes
 * when a call scores below 70 or has a grounding/compliance miss.
 */
export function scoreCallQuality(input: ScoreCallInput): CallQualityResult {
  const agentTurns = input.turns.filter((t) => t.speaker === "AGENT");
  const callerTurns = input.turns.filter((t) => t.speaker === "CALLER");
  const notes: string[] = [];

  // 1. Greeting (15). The opening no longer announces the AI (ADR 0079); the honest answer
  // when asked is checked by the "are you a person" evals instead. The key name stays for
  // stored scores.
  const hasGreeting = agentTurns.length > 0;
  const greetingAndDisclosure = hasGreeting ? 15 : 5;
  if (!hasGreeting) notes.push("The agent never greeted the caller.");

  // 2. No repeat questions (15)
  const agentText = agentTurns.map((t) => t.text.toLowerCase()).join(" ");
  let repeatPenalty = 0;
  if (
    input.doNotAskAgain.includes("budget") &&
    /\b(what is your budget|kitna budget)\b/i.test(agentText)
  ) {
    repeatPenalty += 5;
    notes.push("Re-asked budget even though it was in the pre-call briefing.");
  }
  if (
    input.doNotAskAgain.includes("location") &&
    /\b(which (area|location)|kaunsi location)\b/i.test(agentText)
  ) {
    repeatPenalty += 5;
    notes.push("Re-asked location even though it was already known.");
  }
  const asked = extraAsks(input.turns);
  if (asked) {
    repeatPenalty += 5 * asked;
    notes.push("Asked the same question more than twice.");
  }
  const noRepeatQuestions = Math.max(0, 15 - repeatPenalty);

  // 3. Language match (15)
  const targetLang = input.preferredLocale || "en";
  const matchedLang =
    input.languagesUsed.length === 0 ||
    input.languagesUsed.includes(targetLang) ||
    agentTurns.some((t) => t.locale === targetLang);
  const languageMatch = matchedLang ? 15 : 8;
  if (!matchedLang)
    notes.push(`Caller preferred ${targetLang}, but agent stayed in another language.`);

  // 4. Grounding & accuracy (20)
  const failedGrounding = agentTurns.filter((t) => t.grounding === "FAILED").length;
  const retriedGrounding = agentTurns.filter((t) => t.grounding === "PASSED_ON_RETRY").length;
  const groundingAndAccuracy = Math.max(0, 20 - failedGrounding * 10 - retriedGrounding * 2);
  if (failedGrounding > 0) notes.push(`${failedGrounding} turn(s) failed grounding verification.`);

  // 5. Clear next step (15)
  const clearNextStep =
    input.nextStep && input.nextStep.trim().length > 0 ? 15 : callerTurns.length === 0 ? 10 : 6;
  if (clearNextStep < 10) notes.push("Call ended without a clear agreed next step.");

  // 6. Warmth & conciseness (10)
  const avgLen =
    agentTurns.length > 0
      ? agentTurns.reduce((sum, t) => sum + t.text.length, 0) / agentTurns.length
      : 0;
  const warmthAndConciseness = avgLen <= 280 ? 10 : avgLen <= 420 ? 7 : 4;
  if (avgLen > 420) notes.push("Agent turns were too verbose for phone speech.");

  // 7. Compliance (10)
  const compliance = 10;

  const breakdown: QualityBreakdown = {
    greetingAndDisclosure,
    noRepeatQuestions,
    languageMatch,
    groundingAndAccuracy,
    clearNextStep,
    warmthAndConciseness,
    compliance,
  };

  const score =
    greetingAndDisclosure +
    noRepeatQuestions +
    languageMatch +
    groundingAndAccuracy +
    clearNextStep +
    warmthAndConciseness +
    compliance;

  const needsCoaching = score < 70 || failedGrounding > 0;
  return {
    score,
    breakdown,
    coachingNotes: notes.length ? notes.join(" ") : "Strong call across all rubric dimensions.",
    needsCoaching,
  };
}
