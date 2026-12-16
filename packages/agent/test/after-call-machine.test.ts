import { describe, expect, it } from "vitest";
import { reachedOnlyMachine } from "../src/voice/after-call.ts";

const caller = (...texts: string[]) => texts.map((text) => ({ speaker: "CALLER", text }));
const agent = (text: string) => ({ speaker: "AGENT", text });
const system = (text: string) => ({ speaker: "SYSTEM", text });

describe("reachedOnlyMachine", () => {
  it("is true for a voicemail greeting on an outgoing call", () => {
    expect(
      reachedOnlyMachine("OUTBOUND", [
        agent("Hello, this is the AI assistant for Test Realty."),
        ...caller(
          "The person you're trying to reach is not available.",
          "At the tone. Please record your message. When you have finished recording, you may hang up.",
        ),
      ]),
    ).toBe(true);
  });

  it("is true for a call-screening assistant that never put a person through", () => {
    expect(
      reachedOnlyMachine(
        "OUTBOUND",
        caller(
          "I'm an AI assistant recording this call for the person you're calling.",
          "Please say who you are and why you're calling.",
          "Thanks. Please stay on the line.",
          "Yes.",
          "The person you're calling is busy now. I'll let them know you called.",
        ),
      ),
    ).toBe(true);
  });

  it("is false when a person came on after screening", () => {
    expect(
      reachedOnlyMachine("OUTBOUND", [
        ...caller("Please say who you are and why you're calling."),
        system("A person answered after call screening; starting the normal opening."),
        ...caller("Yes, tell me.", "I want a 2 BHK in Baner."),
      ]),
    ).toBe(false);
  });

  it("is false for a person, even one who says they are busy or not available", () => {
    expect(
      reachedOnlyMachine(
        "OUTBOUND",
        caller("Hello?", "He is not available right now, call in the evening.", "Okay."),
      ),
    ).toBe(false);
    expect(reachedOnlyMachine("OUTBOUND", caller("I'm busy in traffic, call me later."))).toBe(
      false,
    );
  });

  it("is false when many other lines were spoken (someone real may have talked)", () => {
    expect(
      reachedOnlyMachine(
        "OUTBOUND",
        caller(
          "At the tone, please record your message.",
          "Sorry, that was my old greeting, I'm here now.",
          "I am looking for a flat near Baner.",
          "Budget is around one crore for us.",
          "We want it ready to move in soon.",
        ),
      ),
    ).toBe(false);
  });

  it("is false for incoming calls", () => {
    expect(reachedOnlyMachine("INBOUND", caller("At the tone, please record your message."))).toBe(
      false,
    );
  });
});
