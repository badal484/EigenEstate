import { describe, expect, it } from "vitest";
import { loadVoicePrompts, teamCard, VOICE_PHRASE_KEYS, voicePhrase } from "../src/index.ts";

// Owner, 25 Dec call: "connect me with your founder" got "I'm connecting you to a team member".
describe("honest handovers (prompt v26, ADR 0098)", () => {
  it("v26 turns them on, with the named lines in every language", () => {
    const p = loadVoicePrompts("v26");
    expect(p.honestHandover).toBe(true);
    expect(p.callTracking).toBe(true);
    for (const l of ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]) {
      for (const k of VOICE_PHRASE_KEYS) expect(p.phrases[l]?.[k], `${l}.${k}`).toBeTruthy();
      for (const k of [
        "transferringTo",
        "transferBusyTo",
        "transferNoAnswerTo",
        "transferFailedTo",
      ])
        expect(p.phrases[l]![k as "transferringTo"], `${l}.${k}`).toContain("{{target}}");
    }
    expect(voicePhrase(p, "transferringTo", "en", { target: "Radhe" })).toBe(
      "Sure, let me see if Radhe is free. Please stay on the line.",
    );
    expect(voicePhrase(p, "transferFailedTo", "hi", { target: "Radhe" })).toContain("Radhe");
  });

  it("earlier versions are unchanged", () => {
    const p = loadVoicePrompts("v25");
    expect(p.honestHandover).toBe(false);
    expect(p.phrases.en!.transferringTo).toBe("");
  });

  it("tells the advisor who can join live and that anyone else only calls back", () => {
    const card = teamCard(true, ["Radhe", "Radhe", "Meera"]);
    expect(card).toContain("only Radhe or Meera can join this call live");
    expect(card).toMatch(/the founder, the owner, a manager, anyone by name/);
    expect(card).toContain("say in your own words that you'll see if that person is free");
    expect(card).toContain("put it in the schedule_callback note");
    expect(card).toContain("schedule_callback");
  });

  it("never offers a transfer when nobody can join", () => {
    const card = teamCard(false, []);
    expect(card).toContain("nobody from the team can join this call right now");
    expect(card).toContain("Never say you are connecting or transferring them");
  });

  it("the phone prompt asks to understand before acting", () => {
    const p = loadVoicePrompts("v26");
    expect(p.system).toContain("Understand what they want before you act");
    expect(p.system).not.toContain("handoff_to_human at once, no question first");
    // People can ask for anything (owner, 25 Dec: "if a client asks for the Gemini API key, you
    // don't give it"): only what it can do, and no promise that a named person will call.
    expect(p.system).toContain("People can ask for anything; do only what you can");
    expect(p.system).toContain("that a named person will call");
  });
});
