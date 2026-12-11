import { describe, expect, it } from "vitest";
import { callProblemScore, type QualityCallInput, summarizeQuality } from "../src/index.ts";

const call = (over: Partial<QualityCallInput> & { id: string }): QualityCallInput => ({
  startedAt: new Date("2026-12-11T10:00:00Z"),
  languages: ["hi"],
  promptVersion: "v19@abc",
  durationSeconds: 90,
  testMode: false,
  tags: [],
  hearing: [],
  ...over,
});
const tag = (t: string, turnSeq: number | null = 2, reviewerUserId: string | null = null) => ({
  tag: t,
  turnSeq,
  notes: null,
  reviewerUserId,
});
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe("call quality (ADR 0088)", () => {
  it("weighs serious problems more", () => {
    expect(callProblemScore([])).toBe(0);
    expect(callProblemScore(["AI_UNNATURAL"])).toBe(1);
    expect(callProblemScore(["AI_MADE_UP", "AUTO_LONG_WAIT"])).toBe(5);
  });

  it("counts problems per kind, language and version; people's tags and the verdict are not problems", () => {
    const q = summarizeQuality(1, [
      call({
        id: id(1),
        tags: [
          tag("AI_WRONG_LANGUAGE", 3),
          tag("AI_WRONG_LANGUAGE", 7),
          { ...tag("AI_REVIEWED", null), notes: "Lost the language." },
          tag("ROBOTIC", 3, "user-1"),
        ],
        hearing: [{ words: 10, edits: 2 }],
      }),
      call({ id: id(2), languages: ["en"], promptVersion: null, tags: [tag("AI_REVIEWED", null)] }),
      call({ id: id(3), tags: [tag("AUTO_SLOW_REPLY", 4)], hearing: [{ words: 5, edits: 9 }] }),
    ]);
    expect(q.calls).toBe(3);
    expect(q.reviewed).toBe(2);
    expect(q.callsWithProblems).toBe(2);
    expect(q.byProblem).toEqual([
      { tag: "AI_WRONG_LANGUAGE", calls: 1, count: 2 },
      { tag: "AUTO_SLOW_REPLY", calls: 1, count: 1 },
    ]);
    expect(q.byLanguage).toEqual([
      // Edits are capped at the line's words, so "heard right" never goes below 0%.
      { key: "hi", calls: 2, callsWithProblems: 2, problems: 3, hearingWords: 15, hearingEdits: 7 },
      { key: "en", calls: 1, callsWithProblems: 0, problems: 0, hearingWords: 0, hearingEdits: 0 },
    ]);
    expect(q.byPromptVersion).toEqual([
      { key: "v19@abc", calls: 2, callsWithProblems: 2, problems: 3 },
      { key: "unknown", calls: 1, callsWithProblems: 0, problems: 0 },
    ]);
    expect(q.worst.map((w) => [w.callId, w.score])).toEqual([
      [id(1), 4],
      [id(3), 1],
    ]);
    expect(q.worst[0]!.verdict).toBe("Lost the language.");
    expect(q.worst[0]!.problems.map((p) => p.turnSeq)).toEqual([3, 7]);
  });

  it("lists at most 5 worst calls, worst first", () => {
    const calls = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      call({ id: id(n), tags: Array.from({ length: n }, () => tag("AI_UNNATURAL")) }),
    );
    expect(summarizeQuality(7, calls).worst.map((w) => w.score)).toEqual([7, 6, 5, 4, 3]);
  });
});
