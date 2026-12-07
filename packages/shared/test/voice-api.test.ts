import { describe, expect, it } from "vitest";
import {
  DEFAULT_VOICES,
  guessSeries,
  LOCALE_CODES,
  phoneNumberBodySchema,
  purposeForCall,
  resolveVoice,
  seriesFits,
  ttsModelForVoice,
  voicesForLocale,
} from "../src/index.ts";

describe("calling number series", () => {
  it("promotional calls only from the 140 series", () => {
    expect(seriesFits("OUTBOUND_PROMOTIONAL", "SERIES_140")).toBe(true);
    for (const s of ["SERIES_1600", "MOBILE", "LANDLINE", "TOLL_FREE"] as const)
      expect(seriesFits("OUTBOUND_PROMOTIONAL", s)).toBe(false);
  });
  it("service calls never from the 140 series or toll free", () => {
    expect(seriesFits("OUTBOUND_SERVICE", "SERIES_140")).toBe(false);
    expect(seriesFits("OUTBOUND_SERVICE", "TOLL_FREE")).toBe(false);
    expect(seriesFits("OUTBOUND_SERVICE", "SERIES_1600")).toBe(true);
    expect(seriesFits("OUTBOUND_SERVICE", "SERIES_1601")).toBe(true);
    expect(seriesFits("OUTBOUND_PROMOTIONAL", "SERIES_1601")).toBe(false);
    expect(seriesFits("OUTBOUND_SERVICE", "MOBILE")).toBe(true);
  });
  it("140 numbers cannot receive the advisor's calls", () => {
    expect(seriesFits("INBOUND_ADVISOR", "SERIES_140")).toBe(false);
  });
  it("guesses the series from the number", () => {
    expect(guessSeries("+911401234567")).toBe("SERIES_140");
    expect(guessSeries("+91160012345")).toBe("SERIES_1600");
    expect(guessSeries("+91160112345")).toBe("SERIES_1601");
    expect(guessSeries("+9118001234567")).toBe("TOLL_FREE");
    expect(guessSeries("+919000000001")).toBe("MOBILE");
    expect(guessSeries("+912212345678")).toBe("LANDLINE");
    expect(guessSeries("+14155550100")).toBeNull();
  });
  it("marketing calls need a promotional number", () => {
    expect(purposeForCall("MARKETING")).toBe("OUTBOUND_PROMOTIONAL");
    expect(purposeForCall("SERVICE")).toBe("OUTBOUND_SERVICE");
  });
  it("the number form refuses a series that does not fit the purpose", () => {
    const r = phoneNumberBodySchema.safeParse({
      e164: "+919000000001",
      purpose: "OUTBOUND_PROMOTIONAL",
      series: "MOBILE",
      provider: "FAKE",
    });
    expect(r.success).toBe(false);
  });
});

describe("speech voices (ADR 0066)", () => {
  it("the voice name decides the Sarvam model", () => {
    expect(ttsModelForVoice("ritu_hi_customer_warm")).toBe("bulbul:v4-flash");
    expect(ttsModelForVoice("priya")).toBe("bulbul:v3");
  });

  it("every language has a default it can speak, v4 where a fitting voice exists", () => {
    for (const l of LOCALE_CODES) {
      const voice = DEFAULT_VOICES[l]!;
      expect(voicesForLocale(l), l).toContain(voice);
      if (ttsModelForVoice(voice) === "bulbul:v4-flash") expect(voice).toContain(`_${l}`);
    }
    for (const l of ["en", "hi", "mr", "gu", "kn", "te", "bn"])
      expect(ttsModelForVoice(DEFAULT_VOICES[l]!), l).toBe("bulbul:v4-flash");
    for (const l of ["ta", "ml", "pa", "or"])
      expect(ttsModelForVoice(DEFAULT_VOICES[l]!), l).toBe("bulbul:v3");
  });

  it("old defaults move to the new voice, real choices stay, wrong-language voices fall back", () => {
    expect(resolveVoice("hi", "priya")).toBe("roopa_hi_conversational");
    expect(resolveVoice("hi", undefined)).toBe("roopa_hi_conversational");
    // The previous v4 defaults also move to the new ones (ADR 0068); a real choice stays.
    expect(resolveVoice("hi", "ritu_hi_customer_warm")).toBe("roopa_hi_conversational");
    expect(resolveVoice("en", "neha_en_customer")).toBe("roopa_en_conversational");
    expect(resolveVoice("en", "simran_en_conversation")).toBe("simran_en_conversation");
    expect(resolveVoice("hi", "aditya")).toBe("aditya");
    expect(resolveVoice("hi", "kavya_hi_conversational")).toBe("kavya_hi_conversational");
    expect(resolveVoice("ta", "ritu_hi_customer_warm")).toBe("kavitha");
    expect(resolveVoice("en", "nobody")).toBe("roopa_en_conversational");
  });
});
