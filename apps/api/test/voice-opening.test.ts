import { describe, expect, it } from "vitest";
import { chooseCallLocale } from "@eigen/agent";
import {
  languageName,
  openingLocale,
  realTargets,
  teamAvailableNow,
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

describe("the call's language starts in English (owner, 10 Dec call 115fcde3)", () => {
  it("opens in English unless a person set the contact's language", () => {
    expect(openingLocale(null)).toBe("en");
    expect(openingLocale({ preferredLocale: "hi", preferredLocaleSource: "DEFAULT" })).toBe("en");
    expect(openingLocale({ preferredLocale: "hi", preferredLocaleSource: "AI_ADVISOR" })).toBe(
      "en",
    );
    expect(openingLocale({ preferredLocale: "hi", preferredLocaleSource: "USER" })).toBe("hi");
    expect(openingLocale({ preferredLocale: "xx", preferredLocaleSource: "USER" })).toBe("en");
  });

  it("a short first reply in Hindi keeps the call in English; a full Hindi sentence switches", () => {
    const opened = { text: "", locale: "en" };
    const short = chooseCallLocale({ text: "हाँ जी", previous: opened, fallback: "en" });
    expect(short.locale).toBe("en");
    const full = chooseCallLocale({
      text: "हाँ जी बोलिए, मुझे बानेर में दो बीएचके फ्लैट देखना है अभी",
      previous: opened,
      fallback: "en",
    });
    expect(full.locale).toBe("hi");
  });
});

describe("no 'connecting you' when nobody can take the call (owner, 10 Dec)", () => {
  const hours = { days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 } as never;
  const at = new Date("2026-12-10T08:00:00Z");
  it("demo entries are never a person who can take the call", () => {
    const demo = { name: "Sales desk (demo)", phone: "+910000000000", locales: [] } as never;
    const ravi = { name: "Ravi", phone: "+910000000001", locales: [] } as never;
    expect(realTargets([demo, ravi])).toEqual([ravi]);
    expect(teamAvailableNow([demo], hours, at)).toBe(false);
    expect(teamAvailableNow([demo, ravi], hours, at)).toBe(true);
    expect(teamAvailableNow([], hours, at)).toBe(false);
  });
  it("names the reply language in full", () => {
    expect(languageName("en")).toBe("English");
    expect(languageName("hi")).toBe("Hindi");
  });
});
