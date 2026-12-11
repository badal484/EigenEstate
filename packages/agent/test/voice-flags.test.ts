import { describe, expect, it } from "vitest";
import { detectCallFlags, VOICE_EVENT_TEXT, type FlagTurn } from "../src/index.ts";

const agent = (seq: number, atMs: number, totalMs: number | null = 1100): FlagTurn => ({
  seq,
  speaker: "AGENT",
  atMs,
  totalMs,
});
const caller = (seq: number, atMs: number): FlagTurn => ({
  seq,
  speaker: "CALLER",
  atMs,
  totalMs: null,
});
const event = (seq: number, atMs: number, kind: string): FlagTurn => ({
  seq,
  speaker: "SYSTEM",
  atMs,
  totalMs: null,
  text: VOICE_EVENT_TEXT[kind],
});

describe("automatic call flags", () => {
  it("finds nothing on a good call", () => {
    const turns = [agent(1, 18_000), caller(2, 22_000), agent(3, 23_200), caller(4, 27_000)];
    expect(detectCallFlags({ turns, answeredMs: 17_000, endedMs: 27_500 })).toEqual([]);
  });

  it("flags the caller's last words that were never answered (10 Dec call 4f96fd20)", () => {
    const turns = [agent(36, 81_261), caller(37, 85_496), caller(38, 87_638)];
    // The end of the call only (the greeting is not part of this test).
    const flags = detectCallFlags({ turns, answeredMs: null, endedMs: 93_100 });
    expect(flags).toEqual([
      {
        tag: "AUTO_NO_REPLY",
        turnSeq: 38,
        notes: "The caller spoke and heard nothing for 5.5 s until the call ended.",
      },
    ]);
  });

  it("does not flag a caller who said bye and hung up at once", () => {
    const turns = [agent(1, 18_000), caller(2, 30_000)];
    expect(detectCallFlags({ turns, answeredMs: 17_000, endedMs: 31_500 })).toEqual([]);
  });

  it("flags a long wait from the last line of the caller's run", () => {
    const turns = [agent(1, 18_000), caller(2, 22_000), caller(3, 24_000), agent(4, 31_000)];
    const flags = detectCallFlags({ turns, answeredMs: 17_000, endedMs: 40_000 });
    expect(flags.map((f) => [f.tag, f.turnSeq])).toEqual([["AUTO_LONG_WAIT", 3]]);
    expect(flags[0]!.notes).toBe("The caller waited 7.0 s for an answer.");
  });

  it("flags a still-there prompt said instead of an answer", () => {
    const turns = [
      agent(1, 18_000),
      caller(2, 22_000),
      event(3, 24_300, "SILENCE_PROMPT"),
      agent(4, 24_400),
    ];
    const flags = detectCallFlags({ turns, answeredMs: 17_000, endedMs: 40_000 });
    expect(flags.map((f) => [f.tag, f.turnSeq])).toEqual([["AUTO_NO_REPLY", 2]]);
  });

  it("flags slow replies, a late greeting, unheard callers and failures", () => {
    const turns = [
      agent(1, 26_000, null),
      caller(2, 30_000),
      agent(3, 33_400, 3400),
      event(4, 40_000, "NOT_HEARD"),
      agent(5, 40_100),
      caller(6, 45_000),
      event(7, 46_000, "MODEL_FAILED"),
      agent(8, 46_100),
    ];
    const flags = detectCallFlags({ turns, answeredMs: 20_000, endedMs: 50_000 });
    expect(flags.map((f) => [f.tag, f.turnSeq])).toEqual([
      ["AUTO_LATE_GREETING", 1],
      ["AUTO_SLOW_REPLY", 3],
      ["AUTO_NOT_HEARD", 4],
      ["AUTO_FAILURE", 7],
    ]);
  });

  it("flags caller lines the live speech-to-text heard badly (ADR 0086)", () => {
    const heard = (seq: number, words: number | null, edits: number | null): FlagTurn => ({
      ...caller(seq, 20_000 + seq * 3000),
      hearingWords: words,
      hearingEdits: edits,
    });
    const turns = [
      agent(1, 18_000),
      heard(2, 6, 3), // half wrong: flagged
      agent(3, 27_000),
      heard(4, 6, 1), // one word off: fine
      agent(5, 33_000),
      heard(6, 2, 2), // too short to judge
      agent(7, 39_000),
      heard(8, null, null), // not measured
      agent(9, 45_000),
    ];
    const flags = detectCallFlags({ turns, answeredMs: 17_000, endedMs: 46_000 });
    expect(flags).toEqual([
      { tag: "AUTO_MISHEARD", turnSeq: 2, notes: "3 of 6 words heard wrong." },
    ]);
  });

  it("never copies what anyone said into a flag", () => {
    const turns: FlagTurn[] = [
      { ...agent(1, 18_000), text: "My budget is 80 lakh" },
      { ...caller(2, 22_000), text: "Call me on 98XXXXXX10" },
    ];
    const flags = detectCallFlags({ turns, answeredMs: 17_000, endedMs: 40_000 });
    expect(flags).toHaveLength(1);
    expect(JSON.stringify(flags)).not.toMatch(/lakh|98X/);
  });
});
