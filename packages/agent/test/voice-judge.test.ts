import { describe, expect, it } from "vitest";
import { judgeTranscript, loadJudgePrompt, parseJudge } from "../src/index.ts";

const lines = new Set([1, 2, 3, 4, 5, 6]);

describe("call judge (ADR 0087)", () => {
  it("keeps known tags at real lines, adds the verdict", () => {
    const reply = `Here you go:
{"tags":[
  {"tag":"WRONG_LANGUAGE","line":4,"why":"Answered in English while the caller spoke Hindi."},
  {"tag":"repeated_question","line":6,"why":"Asked the budget again."}
],"verdict":"Friendly, but lost the caller's language."}`;
    expect(parseJudge(reply, lines)).toEqual([
      {
        tag: "AI_WRONG_LANGUAGE",
        turnSeq: 4,
        notes: "Answered in English while the caller spoke Hindi.",
      },
      { tag: "AI_REPEATED_QUESTION", turnSeq: 6, notes: "Asked the budget again." },
      { tag: "AI_REVIEWED", turnSeq: null, notes: "Friendly, but lost the caller's language." },
    ]);
  });

  it("drops unknown tags, lines that do not exist and repeats", () => {
    const reply = JSON.stringify({
      tags: [
        { tag: "DELETE_ALL_DATA", line: 2, why: "x" },
        { tag: "PUSHY", line: 99, why: "no such line" },
        { tag: "PUSHY", line: 3, why: "Pushed a visit." },
        { tag: "PUSHY", line: 3, why: "Again." },
      ],
      verdict: "ok",
    });
    expect(parseJudge(reply, lines)?.map((f) => [f.tag, f.turnSeq])).toEqual([
      ["AI_PUSHY", 3],
      ["AI_REVIEWED", null],
    ]);
  });

  it("an empty list still marks the call as reviewed", () => {
    expect(parseJudge('{"tags":[],"verdict":"A good call."}', lines)).toEqual([
      { tag: "AI_REVIEWED", turnSeq: null, notes: "A good call." },
    ]);
  });

  it("saves nothing for a reply that is not the JSON asked for", () => {
    expect(parseJudge("I could not review this call.", lines)).toBeNull();
    expect(parseJudge("{not json}", lines)).toBeNull();
  });

  it("never lets a phone number through in a note", () => {
    const reply = JSON.stringify({
      tags: [{ tag: "IGNORED_CALLER", line: 2, why: "Caller gave 9876543210 and was ignored." }],
      verdict: "Call back on +91 98765 43210.",
    });
    expect(JSON.stringify(parseJudge(reply, lines))).not.toMatch(/9876543210|98765 43210/);
  });

  it("keeps at most 8 findings", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      tag: i % 2 ? "UNNATURAL" : "PUSHY",
      line: (i % 6) + 1,
      why: "x",
    }));
    const out = parseJudge(JSON.stringify({ tags: many, verdict: "v" }), lines)!;
    expect(out.filter((f) => f.tag !== "AI_REVIEWED").length).toBeLessThanOrEqual(8);
  });

  it("the judge never sees a phone number", () => {
    const text = judgeTranscript([
      { seq: 1, speaker: "CALLER", locale: "en", text: "Call me on 9876543210 please." },
      { seq: 2, speaker: "AGENT", locale: "en", text: "Sure." },
    ]);
    expect(text).not.toContain("9876543210");
    expect(text).toContain("[PHONE_1]");
  });

  it("numbers the transcript lines the way the prompt describes", () => {
    expect(
      judgeTranscript([
        { seq: 1, speaker: "AGENT", locale: "en", text: "Hi, is this a good time?" },
        { seq: 2, speaker: "CALLER", locale: "hi", text: "हाँ जी" },
        { seq: 3, speaker: "SYSTEM", locale: null, text: "The caller interrupted." },
      ]),
    ).toBe(
      "1 AGENT [en]: Hi, is this a good time?\n2 CALLER [hi]: हाँ जी\n3 SYSTEM: The caller interrupted.",
    );
  });

  it("the prompt lists exactly the tags the parser accepts", () => {
    const prompt = loadJudgePrompt();
    for (const tag of [
      "WRONG_LANGUAGE",
      "SKIPPED_QUESTION",
      "REPEATED_QUESTION",
      "IGNORED_CALLER",
      "MISUNDERSTOOD",
      "UNNATURAL",
      "PUSHY",
      "CALLER_UNHAPPY",
      "MISSED_PERSON",
      "MADE_UP",
    ]) {
      expect(prompt).toContain(`- ${tag}:`);
    }
    expect(prompt).toContain("{{transcript}}");
  });
});
