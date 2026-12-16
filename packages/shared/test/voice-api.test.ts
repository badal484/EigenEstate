import { describe, expect, it } from "vitest";
import {
  callVoices,
  DEFAULT_VOICES,
  guessSeries,
  KOYAL_VOICES,
  KOYAL_VOICES_BY_LOCALE,
  koyalLanguage,
  LOCALE_CODES,
  phoneNumberBodySchema,
  purposeForCall,
  resolveVoice,
  transferTargetSchema,
  speakingName,
  voiceGender,
  seriesFits,
  ttsModelForVoice,
  voicesForLocale,
  voiceSpeaks,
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

  it("offers Plivo Koyal voices; the name decides the engine (ADR 0069)", () => {
    expect(ttsModelForVoice("koyal_ritika_hi")).toBe("koyal-v1");
    // A Hindi Koyal voice is offered for English too (it speaks both) and kept when picked.
    expect(voicesForLocale("en")).toContain("koyal_ritika_hi");
    expect(resolveVoice("en", "koyal_ritika_hi")).toBe("koyal_ritika_hi");
    expect(resolveVoice("hi", "koyal_meera_hi")).toBe("koyal_meera_hi");
    // ...but never for a language it cannot speak.
    expect(resolveVoice("ta", "koyal_ritika_hi")).toBe(DEFAULT_VOICES.ta);
    // Every offered Koyal voice exists, and languages without one offer none.
    for (const names of Object.values(KOYAL_VOICES_BY_LOCALE))
      for (const n of names ?? []) expect(KOYAL_VOICES[n], n).toBeTruthy();
    for (const l of ["te", "gu", "ml", "pa", "or"])
      expect(KOYAL_VOICES_BY_LOCALE[l]).toBeUndefined();
    // The language is sent only when the call is in the voice's own language.
    expect(koyalLanguage("koyal_ritika_hi", "hi")).toBe("hi");
    expect(koyalLanguage("koyal_ritika_hi", "en")).toBeUndefined();
    expect(koyalLanguage("koyal_prerna_en", "en")).toBe("en-IN");
  });
});

describe("who is speaking", () => {
  it("knows male and female voices by the person's name", () => {
    for (const v of [
      "rahul_hi_conversational",
      "aditya_hi_conversational",
      "shubh",
      "dev_en_conversational",
      "nilesh_mr_conversation",
    ])
      expect(voiceGender(v), v).toBe("MALE");
    for (const v of [
      "roopa_hi_conversational",
      "priya",
      "ritu_hi_customer_warm",
      "koyal_ritika_hi",
    ])
      expect(voiceGender(v), v).toBe("FEMALE");
  });

  it("a male voice never introduces itself with the built-in woman's name", () => {
    expect(speakingName("Asha", "rahul_hi_conversational")).toBe("Rahul");
    expect(speakingName("Asha", "roopa_hi_conversational")).toBe("Asha");
    // A name the company chose itself is kept.
    expect(speakingName("Vikram", "rahul_hi_conversational")).toBe("Vikram");
  });
});

describe("callVoices: one person for the whole call", () => {
  const ALL = Object.keys(DEFAULT_VOICES);

  it("keeps Shubh's Hinglish voice for English and Hindi", () => {
    const v = callVoices("en", { en: "shubh_enhi_companion" });
    expect(v.en).toBe("shubh_enhi_companion");
    expect(v.hi).toBe("shubh_enhi_companion");
  });

  it("ignores a different-gender Hindi choice so the caller never hears a new person", () => {
    const v = callVoices("en", { en: "shubh_enhi_companion", hi: "roopa_hi_conversational" });
    expect(v.hi).toBe("shubh_enhi_companion");
  });

  it("moves to the same person in another language", () => {
    const v = callVoices("en", {});
    expect(v.en).toBe("roopa_en_conversational");
    expect(v.hi).toBe("roopa_hi_conversational");
    expect(v.bn).toBe("roopa_bn_conversational");
  });

  it("uses a same-gender voice where the person does not exist", () => {
    const v = callVoices("en", { en: "shubh_enhi_companion" });
    expect(v.mr).toBe("nilesh_mr_conversation");
    expect(v.kn).toBe("chetan_kn_conversation");
  });

  it("never changes gender in any language, for every start voice", () => {
    for (const start of ALL) {
      for (const main of voicesForLocale(start)) {
        const v = callVoices(start, { [start]: main });
        for (const l of ALL) {
          expect(voiceGender(v[l]!), `${main} → ${l}`).toBe(voiceGender(main));
          expect(voiceSpeaks(v[l]!, l), `${v[l]} speaks ${l}`).toBe(true);
        }
      }
    }
  });

  it("keeps the company's own same-gender choice for a language the person lacks", () => {
    const v = callVoices("en", { en: "shubh_enhi_companion", gu: "bhavik_gu_conversation" });
    expect(v.gu).toBe("bhavik_gu_conversation");
  });
});

describe("phone numbers typed with spaces (transfer list, owner, 16 Dec)", () => {
  it("keeps the number and stores it without spaces, dashes or brackets", () => {
    for (const typed of [
      "+91 98765 00001",
      "+91-98765-00001",
      "+91 (98765) 00001",
      "+919876500001",
    ]) {
      expect(transferTargetSchema.parse({ name: "Asha", phone: typed }).phone, typed).toBe(
        "+919876500001",
      );
    }
  });

  it("still refuses a number without the country code or with letters", () => {
    for (const typed of ["98765 00001", "+91 98765 0000a", "", "+0 98765 00001"]) {
      expect(transferTargetSchema.safeParse({ name: "Asha", phone: typed }).success, typed).toBe(
        false,
      );
    }
  });
});
