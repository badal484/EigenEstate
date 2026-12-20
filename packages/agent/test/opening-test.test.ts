import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { leadTestOpening, loadVoicePrompts, openingArm } from "../src/voice/index.ts";

describe("the second opening of the half-and-half test (ADR 0097)", () => {
  const p = loadVoicePrompts("v25");
  const names = { name: "Ram", company: "Asha Realty" };
  const facts = { firstName: "Asha", city: "Bengaluru" };

  it("says who, which enquiry and asks whether they are still looking", () => {
    expect(leadTestOpening(p, "en", names, facts, false)).toBe(
      "Ram from Asha Realty, about the home you enquired for in Bengaluru. Are you still looking?",
    );
    expect(leadTestOpening(p, "hi", names, facts, false)).toBe(
      "मैं Asha Realty से Ram, Bengaluru में जिस घर के लिए आपने enquiry की थी, उसी के बारे में। क्या आप अभी भी घर देख रहे हैं?",
    );
  });

  it("keeps the recording notice when the company has it on", () => {
    expect(leadTestOpening(p, "en", names, facts, true)).toBe(
      "Ram from Asha Realty, about the home you enquired for in Bengaluru. Just so you know, this call may be recorded. Are you still looking?",
    );
  });

  it("is not used where it would not be true or is not written", () => {
    expect(leadTestOpening(p, "en", names, { firstName: "Asha" }, false)).toBeNull();
    expect(leadTestOpening(p, "en", names, { ...facts, lookingFor: "a 2 BHK" }, false)).toBeNull();
    expect(leadTestOpening(p, "ta", names, facts, false)).toBeNull();
    expect(leadTestOpening(loadVoicePrompts("v24"), "en", names, facts, false)).toBeNull();
  });

  it("gives a person the same opening every time, and half of the people each", () => {
    const id = randomUUID();
    expect(openingArm(id)).toBe(openingArm(id));
    const b = Array.from({ length: 4000 }, () => openingArm(randomUUID())).filter(
      (x) => x === "B",
    ).length;
    expect(b).toBeGreaterThan(1800);
    expect(b).toBeLessThan(2200);
  });
});
