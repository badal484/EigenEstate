import { describe, expect, it } from "vitest";
import {
  isReplayableTag,
  loadReviewPrompt,
  parseReplayCheck,
  replayMessages,
  replayPoint,
} from "../src/index.ts";

const turns = [
  { seq: 1, speaker: "AGENT", text: "Hello, is this a good time?" },
  { seq: 2, speaker: "CALLER", text: "Haan, boliye." },
  { seq: 3, speaker: "SYSTEM", text: "The caller interrupted." },
  { seq: 4, speaker: "AGENT", text: "Which location are you looking at?" },
  { seq: 5, speaker: "CALLER", text: "Baner. Call me on 9876543210." },
  { seq: 6, speaker: "AGENT", text: "Which location are you looking at?" },
];

describe("replay tests (ADR 0089)", () => {
  it("replays only what the model said, not speech or timing", () => {
    expect(isReplayableTag("AI_REPEATED_QUESTION")).toBe(true);
    expect(isReplayableTag("ROBOTIC")).toBe(true);
    expect(isReplayableTag("AUTO_SLOW_REPLY")).toBe(false);
    expect(isReplayableTag("AI_REVIEWED")).toBe(false);
    expect(isReplayableTag("TOO_SLOW")).toBe(false);
  });

  it("an advisor line: the conversation before it, and it was the bad reply", () => {
    const p = replayPoint(turns, 6)!;
    expect(p.history.map((l) => l.seq)).toEqual([1, 2, 4, 5]);
    expect(p.original).toBe("Which location are you looking at?");
  });

  it("a caller line: the conversation up to it, and the advisor's next line", () => {
    const p = replayPoint(turns, 2)!;
    expect(p.history.map((l) => l.seq)).toEqual([1, 2]);
    expect(p.original).toBe("Which location are you looking at?");
    expect(replayPoint(turns, 3)).toBeNull(); // a note, not speech
    expect(replayPoint(turns, 99)).toBeNull();
  });

  it("sends the conversation with numbers masked, starting on the caller's side", () => {
    const messages = replayMessages(replayPoint(turns, 6)!.history);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(JSON.stringify(messages)).not.toContain("9876543210");
  });

  it("reads the checker's verdict, masks it, and rejects anything else", () => {
    expect(parseReplayCheck('{"fixed": true, "why": "Moved on to the BHK question."}')).toEqual({
      fixed: true,
      why: "Moved on to the BHK question.",
    });
    expect(
      parseReplayCheck('{"fixed": false, "why": "Asked for 9876543210 again."}')?.why,
    ).not.toContain("9876543210");
    expect(parseReplayCheck("It looks fixed to me.")).toBeNull();
    expect(parseReplayCheck('{"fixed": "yes"}')).toBeNull();
  });

  it("the checker prompt has every value the runner fills", () => {
    const prompt = loadReviewPrompt("replayCheck");
    for (const key of ["conversation", "oldReply", "problem", "expectation", "newReply"]) {
      expect(prompt).toContain(`{{${key}}}`);
    }
  });
});
