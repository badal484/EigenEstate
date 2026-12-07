import { describe, expect, it } from "vitest";
import {
  spokenCompanyName,
  spokenLookingFor,
  withoutLastQuestion,
} from "../src/routes/voice/internal.ts";

describe("the spoken opening line", () => {
  it("never reads the demo marker of a company name", () => {
    expect(spokenCompanyName("Asha Realty (Demo)")).toBe("Asha Realty");
    expect(spokenCompanyName("Asha Realty (India)")).toBe("Asha Realty (India)");
  });

  it("asks a returning caller one question instead of two", () => {
    expect(
      withoutLastQuestion(
        "Hi, this is Asha, the AI assistant from Asha Realty. How can I help you today?",
      ),
    ).toBe("Hi, this is Asha, the AI assistant from Asha Realty.");
    expect(withoutLastQuestion("नमस्ते, मैं Asha बोल रही हूँ। बताइए, मैं आपकी क्या help कर सकती हूँ?")).toBe(
      "नमस्ते, मैं Asha बोल रही हूँ।",
    );
    // Nothing but a question: keep it.
    expect(withoutLastQuestion("How can I help?")).toBe("How can I help?");
  });

  it("says what they were looking for in words, never a stored code", () => {
    expect(spokenLookingFor({ bhk: "2", localities: ["Baner"] }, "en")).toBe("a 2 BHK in Baner");
    expect(spokenLookingFor({ localities: ["Baner", "Wakad"] }, "en")).toBe(
      "a home in Baner or Wakad",
    );
    expect(spokenLookingFor({ bhk: "3", localities: ["Baner"] }, "hi")).toBe("Baner में 3 BHK");
    // Nothing known, or a language without this line: the normal opening.
    expect(spokenLookingFor({}, "en")).toBeNull();
    expect(spokenLookingFor({ bhk: "2" }, "ta")).toBeNull();
  });
});
