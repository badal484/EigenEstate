/**
 * Automatic call flags from the timings every call already stores (owner, 11 Dec: "sometimes
 * it makes the whole AI silent", found only by listening to calls). Pure: the turns in, the
 * flags out. The end of a call saves them as review tags with no reviewer (found by the
 * system, not a person), so they show on the call page next to the tags people add.
 */

/**
 * The transcript note for each call event (a SYSTEM line). The voice gateway writes them; the
 * flags below read them, so both use this one list.
 */
export const VOICE_EVENT_TEXT: Record<string, string> = {
  STT_FAILED:
    "Speech recognition failed; the caller heard the apology and a callback was arranged.",
  TTS_FAILED:
    "Speech output failed; the caller heard the recorded apology and a callback was arranged.",
  MODEL_TIMEOUT: "The AI model was slow; a filler was said and the request retried.",
  MODEL_FAILED: "The AI model failed twice; the caller was offered a person.",
  SILENCE_PROMPT: "Silence: the caller was asked if they are still there.",
  SILENCE_END: "No answer after the silence prompts; the call was ended politely.",
  MAX_LENGTH_WARNING: "The caller was told the call is about to reach its maximum length.",
  MAX_LENGTH_END: "The call reached its maximum length and was ended politely.",
  KEYPAD_0: "The caller pressed 0 for a person.",
  SENSITIVE_INTERRUPTED:
    "The caller started saying a sensitive number and was asked not to share it.",
  NOT_HEARD:
    "The caller spoke but no words came through; the advisor said it was there and asked again.",
  // Who ended the call (owner, 11 Dec): the agent ended it, or the caller's side did.
  CALLER_HUNG_UP: "The caller hung up (or their line dropped).",
  ADVISOR_ENDED: "The advisor ended the call.",
};

/** Tags the system adds. People's own tags are REVIEW_TAGS in the voice routes. */
export const AUTO_FLAGS = [
  /** The caller spoke and the advisor never answered before the call ended. */
  "AUTO_NO_REPLY",
  /** The caller finished and waited a long time before the advisor's voice. */
  "AUTO_LONG_WAIT",
  /** One reply took longer than the slow limit (turn start to first audio). */
  "AUTO_SLOW_REPLY",
  /** The first words came late after the call was answered. */
  "AUTO_LATE_GREETING",
  /** The caller spoke but no words came through (hearing). */
  "AUTO_NOT_HEARD",
  /** The AI model, speech-to-text or text-to-speech broke during the call. */
  "AUTO_FAILURE",
  /** A caller line the live speech-to-text heard badly (against the second listen, ADR 0086). */
  "AUTO_MISHEARD",
] as const;
export type AutoFlag = (typeof AUTO_FLAGS)[number];

/** Over p95 of real replies (2.9 s on 10 Dec): the caller notices. */
export const SLOW_REPLY_MS = 3000;
/** The caller finished and heard nothing for this long: it feels like a dead line. */
export const LONG_WAIT_MS = 6000;
/** The caller's last words went unanswered for at least this long before the call ended. */
export const NO_REPLY_MS = 4000;
/** Answered, and the first words came this late (10 Dec: heard about 9 s after pick-up). */
export const LATE_GREETING_MS = 4000;
/** A caller line with at least this many words in the second listen... */
export const MISHEARD_MIN_WORDS = 3;
/** ...and at least this share of them wrong live is flagged as misheard. */
export const MISHEARD_RATE = 0.4;

export interface FlagTurn {
  seq: number;
  speaker: string;
  /** Milliseconds from the start of the call (ringing included). */
  atMs: number;
  totalMs: number | null;
  /** Read only for SYSTEM lines (the fixed event notes); never copied into a flag. */
  text?: string;
  /** Caller lines: words in the second listen and live mistakes (ADR 0086), null if unmeasured. */
  hearingWords?: number | null;
  hearingEdits?: number | null;
}

export interface FlagCall {
  turns: FlagTurn[];
  /** Milliseconds from the start of the call to the answer (null: unknown). */
  answeredMs: number | null;
  /** Milliseconds from the start of the call to its end (null: unknown). */
  endedMs: number | null;
}

export interface CallFlag {
  tag: AutoFlag;
  turnSeq: number | null;
  /** Plain words for the call page; numbers only, never what anyone said. */
  notes: string;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function detectCallFlags(call: FlagCall): CallFlag[] {
  const turns = [...call.turns].sort((a, b) => a.seq - b.seq);
  const flags: CallFlag[] = [];

  const firstAgent = turns.find((t) => t.speaker === "AGENT");
  if (firstAgent && call.answeredMs !== null) {
    const late = firstAgent.atMs - call.answeredMs;
    if (late >= LATE_GREETING_MS) {
      flags.push({
        tag: "AUTO_LATE_GREETING",
        turnSeq: firstAgent.seq,
        notes: `First words ${seconds(late)} after the call was answered.`,
      });
    }
  }

  // The advisor's reply time, measured on our side for its first line of each turn.
  for (const t of turns) {
    if (t.speaker === "AGENT" && t.totalMs !== null && t.totalMs >= SLOW_REPLY_MS) {
      flags.push({
        tag: "AUTO_SLOW_REPLY",
        turnSeq: t.seq,
        notes: `Reply took ${seconds(t.totalMs)}.`,
      });
    }
  }

  for (const t of turns) {
    const total = t.hearingWords ?? 0;
    const wrong = t.hearingEdits ?? 0;
    if (t.speaker === "CALLER" && total >= MISHEARD_MIN_WORDS && wrong >= total * MISHEARD_RATE) {
      flags.push({
        tag: "AUTO_MISHEARD",
        turnSeq: t.seq,
        notes: `${wrong} of ${total} words heard wrong.`,
      });
    }
  }

  const isEvent = (t: FlagTurn, kind: string) =>
    t.speaker === "SYSTEM" && t.text === VOICE_EVENT_TEXT[kind];

  for (const t of turns) {
    if (isEvent(t, "NOT_HEARD")) {
      flags.push({
        tag: "AUTO_NOT_HEARD",
        turnSeq: t.seq,
        notes: "The caller spoke but no words came through.",
      });
    }
    for (const [kind, what] of [
      ["MODEL_FAILED", "The AI model failed twice."],
      ["STT_FAILED", "Speech recognition failed."],
      ["TTS_FAILED", "Speech output failed."],
    ] as const) {
      if (isEvent(t, kind)) flags.push({ tag: "AUTO_FAILURE", turnSeq: t.seq, notes: what });
    }
  }

  // Each run of caller lines, and what came after its last line. A person (HUMAN, after a
  // transfer) answering counts as an answer; SYSTEM notes do not.
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i]!;
    if (t.speaker !== "CALLER") continue;
    const next = turns[i + 1];
    if (next && next.speaker === "CALLER") continue; // not the last line of the run
    const after = turns.slice(i + 1);
    const answer = after.find((n) => n.speaker === "AGENT" || n.speaker === "HUMAN");
    const prompted = after.find((n) => isEvent(n, "SILENCE_PROMPT"));
    if (prompted && (!answer || prompted.seq < answer.seq)) {
      flags.push({
        tag: "AUTO_NO_REPLY",
        turnSeq: t.seq,
        notes:
          "The caller spoke, and the advisor asked if they were still there instead of answering.",
      });
      continue;
    }
    if (!answer) {
      if (call.endedMs !== null && call.endedMs - t.atMs >= NO_REPLY_MS) {
        flags.push({
          tag: "AUTO_NO_REPLY",
          turnSeq: t.seq,
          notes: `The caller spoke and heard nothing for ${seconds(call.endedMs - t.atMs)} until the call ended.`,
        });
      }
      continue;
    }
    const wait = answer.atMs - t.atMs;
    if (wait >= LONG_WAIT_MS) {
      flags.push({
        tag: "AUTO_LONG_WAIT",
        turnSeq: t.seq,
        notes: `The caller waited ${seconds(wait)} for an answer.`,
      });
    }
  }

  return flags;
}
