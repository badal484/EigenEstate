import { addSpeakable } from "@eigen/shared";
import { describe, expect, it } from "vitest";
import {
  answerToLanguageOffer,
  askedLanguage,
  languageToOffer,
  askedWhichProject,
  cutOffNote,
  recordingTruthNote,
  checkSpokenSentence,
  mixedScriptWords,
  chooseCallLocale,
  detectLanguage,
  looksMisheard,
  mentionsCallTime,
  closesCall,
  closingOf,
  declinesCallback,
  detectCallScreener,
  detectDontCall,
  detectRecordingObjection,
  detectScreenerUnavailable,
  detectMachineAnytime,
  detectVoicemail,
  instructionLeak,
  wrongLanguage,
  greetingLanguage,
  digitizeSpoken,
  bhkOf,
  leadOpening,
  leadWhoLine,
  forSpeaker,
  classifyWhoReply,
  loadVoicePrompts,
  realFirstName,
  looksLikeSensitiveNumber,
  pickTransferTarget,
  redactForTranscript,
  voicePhrase,
  voiceSystemFor,
  voiceToolSpecs,
  VOICE_PHRASE_KEYS,
} from "../src/index.ts";

const now = new Date("2026-12-05T10:00:00Z");

const V26_TRANSFER_LINES = new Set([
  "transferringTo",
  "transferRinging",
  "transferBusyTo",
  "transferNoAnswerTo",
  "transferFailedTo",
]);

describe("voice prompts", () => {
  it("v6 adds the speech rules to the same safety rules as chat", () => {
    const p = loadVoicePrompts("v6");
    expect(p.system).toContain("Facts only from tools");
    expect(p.system).toContain("This is a phone call");
    expect(p.id).toMatch(/^v6@[0-9a-f]{8}$/);
  });
  it("v3 calls: Hindi in Devanagari, rounded prices, the price note once, help to decide", () => {
    const p = loadVoicePrompts("v6");
    expect(p.system).toContain("write Hindi words in Devanagari");
    expect(p.system).toContain("nearest lakh");
    expect(p.system).toContain("The price note once per call");
    expect(p.system).toContain("Help them decide");
    // Everyday Hinglish call lines with the recording notice.
    const hi = voicePhrase(p, "opening", "hi", { name: "Asha", company: "Asha Realty" });
    expect(hi).toContain("record");
    expect(hi).not.toContain("गुणवत्ता");
  });
  it("keeps the pre-recorded apology identical to v1 (assets/apology was made from it)", () => {
    const v1 = loadVoicePrompts("v1");
    for (const v of ["v2", "v3", "v4"]) {
      const later = loadVoicePrompts(v);
      for (const l of Object.keys(v1.phrases))
        expect(later.phrases[l]?.apology, `${v} ${l}`).toBe(v1.phrases[l]?.apology);
    }
  });
  it("has every phrase and fillers in every supported language", () => {
    const p = loadVoicePrompts();
    for (const l of ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]) {
      for (const k of VOICE_PHRASE_KEYS) {
        // The named transfer lines start with v26 (honest handovers, ADR 0098).
        if (!p.honestHandover && V26_TRANSFER_LINES.has(k)) continue;
        expect(p.phrases[l]?.[k], `${l}.${k}`).toBeTruthy();
      }
      expect(p.fillers[l]?.length, l).toBeGreaterThanOrEqual(3);
    }
    expect(p.review.en).toBe("complete");
    expect(p.review.hi).toBe("complete");
    expect(voicePhrase(p, "opening", "hi", { name: "Asha", company: "Asha Realty" })).toContain(
      "Asha Realty",
    );
  });
  it("offers every tool except sending files into a chat", () => {
    const names = voiceToolSpecs().map((t) => t.name);
    expect(names).toContain("schedule_site_visit");
    expect(names).not.toContain("send_media");
  });
});

describe("what the caller says", () => {
  it.each([
    "Please don't call me again",
    "do not call this number",
    "mujhe dobara call mat karo",
    "मुझे दोबारा कॉल मत करो",
    "मला पुन्हा कॉल करू नका",
    "என்னை மீண்டும் அழைக்க வேண்டாம்",
    "আমাকে আর ফোন করবেন না",
  ])("hears 'don't call me': %s", (t) => expect(detectDontCall(t)).toBe(true));
  it("does not mistake other requests", () => {
    expect(detectDontCall("Please call me tomorrow")).toBe(false);
    expect(detectDontCall("can you call me back")).toBe(false);
  });
  it("hears an objection to recording", () => {
    expect(detectRecordingObjection("please don't record this")).toBe(true);
    expect(detectRecordingObjection("रिकॉर्डिंग मत करो")).toBe(true);
    expect(detectRecordingObjection("I want a 2 BHK")).toBe(false);
  });
  it("redacts Aadhaar, cards and codes from the transcript, keeps the phone", () => {
    const r = redactForTranscript(
      "my aadhaar is 2345 6789 0123 and phone +919000000001, otp 482913",
    );
    expect(r.text).not.toContain("2345 6789 0123");
    expect(r.text).not.toContain("482913");
    expect(r.text).toContain("+919000000001");
    expect(r.found).toEqual(expect.arrayContaining(["AADHAAR", "OTP"]));
  });
  it("notices a long number being read out, but not a phone number", () => {
    expect(looksLikeSensitiveNumber("my aadhaar is two three four five six seven")).toBe(true);
    expect(looksLikeSensitiveNumber("aadhaar 2345 6789")).toBe(true);
    expect(looksLikeSensitiveNumber("it is 4111 1111 1111 1111")).toBe(true);
    expect(looksLikeSensitiveNumber("2345 6789 0123")).toBe(true);
    expect(looksLikeSensitiveNumber("nine eight seven six five four three two")).toBe(false);
    expect(looksLikeSensitiveNumber("91 98765 43210")).toBe(false);
    expect(looksLikeSensitiveNumber("call me on 9000000001")).toBe(false);
    expect(looksLikeSensitiveNumber("I want 2 BHK")).toBe(false);
  });
});

describe("grounding of spoken sentences", () => {
  const quote = addSpeakable(
    { projectName: "Asha Heights", totalMinor: "1250000000", startsAt: "2026-12-12T05:30:00Z" },
    "en",
    now,
  );
  const sources = { toolResults: [quote], callerText: "I want a 2 BHK", context: [] };
  it("turns spoken numbers into digits", () => {
    // A number that ends in lakh or crore keeps its unit (its rounding is allowed).
    expect(digitizeSpoken("one crore twenty-five lakh rupees")).toBe("125 lakh rupees");
    expect(digitizeSpoken("एक करोड़ पच्चीस लाख रुपये")).toBe("125 lakh रुपये");
    expect(digitizeSpoken("two crore")).toBe("2 crore");
    expect(digitizeSpoken("seventy-three lakh eight thousand")).toBe("7308000");
    expect(digitizeSpoken("seventy-five lakh fifty thousand one hundred twenty-three")).toBe(
      "7550123",
    );
    expect(digitizeSpoken("Asha Heights is nice")).toBe("Asha Heights is nice");
  });
  it("passes a rounded price in words, but not a wrong one", () => {
    const quote = { toolResults: [{ minPriceMinor: "730800000" }], callerText: "", context: [] };
    expect(checkSpokenSentence("It starts around seventy-three lakh.", quote).ok).toBe(true);
    expect(checkSpokenSentence("करीब तिहत्तर लाख से शुरू है।", quote).ok).toBe(true);
    expect(checkSpokenSentence("It starts around seventy-four lakh.", quote).ok).toBe(false);
  });
  it("passes a price said in words that matches the quote", () => {
    expect(
      checkSpokenSentence("The indicative price is one crore twenty-five lakh rupees.", sources).ok,
    ).toBe(true);
    expect(
      checkSpokenSentence(
        "The visit is on Saturday the 12th of December at 11 in the morning.",
        sources,
      ).ok,
    ).toBe(true);
  });
  it("blocks a made-up price, in words or digits", () => {
    expect(checkSpokenSentence("It costs eighty lakh rupees.", sources).ok).toBe(false);
    expect(checkSpokenSentence("यह अस्सी लाख रुपये का है।", sources).ok).toBe(false);
    expect(checkSpokenSentence("It costs ₹95 lakh.", sources).ok).toBe(false);
  });
  it("blocks forbidden promises", () => {
    expect(checkSpokenSentence("I can give you a ten percent discount.", sources).ok).toBe(false);
  });
});

describe("transfer target", () => {
  const hours = { days: [1, 2, 3, 4, 5, 6], startMinute: 600, endMinute: 1140 };
  const list = [
    {
      name: "Ravi",
      phone: "+919000000101",
      userId: null,
      teamId: null,
      locales: ["en" as const],
      hours: null,
    },
    {
      name: "Meera",
      phone: "+919000000102",
      userId: null,
      teamId: null,
      locales: ["hi" as const],
      hours: null,
    },
  ];
  it("prefers someone who speaks the caller's language, in working hours", () => {
    // Saturday 15:30 IST.
    expect(pickTransferTarget(list, { at: now, locale: "hi", companyHours: hours })?.name).toBe(
      "Meera",
    );
  });
  it("nobody outside working hours", () => {
    const sunday = new Date("2026-12-06T10:00:00Z");
    expect(pickTransferTarget(list, { at: sunday, locale: "hi", companyHours: hours })).toBeNull();
  });
});

describe("sentences and fillers", () => {
  it("splits on sentence ends but not decimals or short forms", async () => {
    const { splitSentences } = await import("../src/voice/index.ts");
    expect(splitSentences("The price is Rs. 2.5 crore. Shall I book? हाँ। ठीक है")).toEqual([
      "The price is Rs. 2.5 crore.",
      "Shall I book?",
      "हाँ।",
      "ठीक है",
    ]);
  });
  it("never repeats the last filler", async () => {
    const { pickFiller } = await import("../src/voice/index.ts");
    for (let i = 0; i < 20; i++) expect(pickFiller(["a", "b"], "a")).toBe("b");
    expect(pickFiller(["a"], "a")).toBe("a");
  });
});

describe("lead-call opening (v5)", () => {
  const p = loadVoicePrompts();
  const names = { name: "Priya", company: "Asha Realty" };

  it("never announces the AI, but the prompt makes it answer truthfully when asked", () => {
    for (const l of ["en", "hi", "mr", "ta", "bn"]) {
      expect(voicePhrase(p, "opening", l, names), l).not.toMatch(/\bAI\b/);
      expect(voicePhrase(p, "openingNoRecording", l, names), l).not.toMatch(/\bAI\b/);
    }
    const v24 = loadVoicePrompts("v24").system;
    expect(v24).toContain("answer truthfully and kindly that you are the company's AI");
    expect(v24).toContain("Never claim or hint that you are human");
    // The live prompt (v26, shortened in v25) says the same in fewer words (ADR 0070).
    expect(p.system).toContain("You are the company's AI assistant");
    expect(p.system).toContain("whether you are a person, a bot or a recording,");
    expect(p.system).toContain("say so kindly and truthfully");
    expect(p.system).toContain("Never claim to be human.");
  });

  it("opens like the team would when the CRM knows the project and the portal", () => {
    const hi = leadOpening(
      p,
      "hi",
      names,
      { firstName: "Badal", project: "Skyline Residences", source: "MagicBricks" },
      false,
    );
    expect(hi).toBe(
      "नमस्ते Badal जी, मैं Asha Realty से Priya बोल रही हूँ। दरअसल मैंने देखा कि आपने MagicBricks पर Skyline Residences में interest दिखाया था। अभी दो मिनट बात हो सकती है?",
    );
    const en = leadOpening(
      p,
      "en",
      names,
      { firstName: "Badal", lookingFor: "a 2 BHK in Baner" },
      true,
    );
    expect(en).toBe(
      "Hi Badal ji, Priya this side, from Asha Realty. Just so you know, this call may be recorded. I saw you'd enquired about a 2 BHK in Baner. Is this a good time to talk?",
    );
  });

  it("asks if it is a good time first, and says sir or ma'am only once the CRM knows (ADR 0076)", () => {
    const facts = { firstName: "Kiran", lookingFor: "a 2 BHK in Baner" };
    expect(leadOpening(p, "en", names, facts, false)).toMatch(
      /^Hi Kiran ji, .* Is this a good time to talk\?$/,
    );
    expect(leadOpening(p, "en", names, { ...facts, formOfAddress: "MAAM" }, false)).toMatch(
      /^Hi Kiran ma'am,/,
    );
    expect(leadOpening(p, "en", names, { ...facts, formOfAddress: "SIR" }, false)).toMatch(
      /^Hi Kiran sir,/,
    );
    expect(leadWhoLine(p, "en", "Kiran", "SIR")).toBe("Hello, am I speaking with Kiran sir?");
    // No requirement question before they say it is a good time.
    expect(leadOpening(p, "en", names, facts, false)).not.toMatch(/budget|area|requirement/i);
    // The older version still opens the way it did (calls recorded with v4 keep their meaning).
    const v4 = loadVoicePrompts("v4");
    expect(leadOpening(v4, "en", names, facts, false)).toMatch(
      /is your requirement still the same/,
    );
  });

  it("with only a phone number: no name, no invented details, asks what they want", () => {
    const hi = leadOpening(p, "hi", names, { firstName: realFirstName("+91 70000 00000") }, false);
    expect(hi).toBe(
      "नमस्ते जी, मैं Asha Realty से Priya बोल रही हूँ। दरअसल मैंने देखा कि आपने property के लिए enquiry की थी। अभी दो मिनट बात हो सकती है?",
    );
    expect(hi).not.toMatch(/\d/);
  });

  it("languages without lead pieces use the normal opening", () => {
    expect(leadOpening(p, "ta", names, { firstName: "Asha" }, false)).toBeNull();
  });

  it("reads every configuration, 4.5 BHK too, for the opening (ADR 0077)", () => {
    expect(["BHK1", "BHK2_5", "BHK3_5", "BHK4_5", "BHK5_PLUS", "VILLA"].map(bhkOf)).toEqual([
      "1",
      "2.5",
      "3.5",
      "4.5",
      "5+",
      null,
    ]);
  });

  it("rings like a person: first only checks it is the right person", () => {
    expect(leadWhoLine(p, "hi", "Manan")).toBe("Hello, क्या मेरी बात Manan जी से हो रही है?");
    expect(leadWhoLine(p, "en", "Manan")).toBe("Hello, am I speaking with Manan ji?");
    expect(leadWhoLine(p, "hi", null)).toBeNull();
    expect(leadWhoLine(p, "ta", "Manan")).toBeNull();
  });

  it("reads the answer to 'am I speaking with ...?'", () => {
    for (const t of [
      "हाँ",
      "हाँ जी, बोलिए",
      "Yes speaking",
      "haan",
      "जी",
      "कौन बोल रहा है?",
      "who is this?",
      "ok",
    ])
      expect(classifyWhoReply(t), t).toBe("CONFIRMED");
    for (const t of ["नहीं", "no", "wrong number", "गलत नंबर है", "Nahi, main uska bhai hoon"])
      expect(classifyWhoReply(t), t).toBe("WRONG_PERSON");
    for (const t of ["हाँ पर अभी busy हूँ", "I'm driving, call later", "अभी नहीं, बाद में"])
      expect(classifyWhoReply(t), t).toBe("BAD_TIME");
    expect(classifyWhoReply("हाँ बोलिए, वैसे मैंने तो Whitefield वाला देखा था पिछले हफ्ते")).toBe("LONG");
    expect(classifyWhoReply("no problem, go ahead")).toBe("CONFIRMED");
  });

  it("a male voice speaks Hindi lines in the male form", () => {
    const opening = voicePhrase(p, "openingNoRecording", "hi", names);
    expect(forSpeaker(opening, "hi", "MALE")).toContain("बोल रहा हूँ");
    expect(forSpeaker(opening, "hi", "FEMALE")).toBe(opening);
    expect(forSpeaker("समझ गई। मैं check करती हूँ, अपडेट कर दूँगी।", "hi", "MALE")).toBe(
      "समझ गया। मैं check करता हूँ, अपडेट कर दूँगा।",
    );
    expect(forSpeaker("मैं टीम की एआई असिस्टेंट हूँ।", "hi", "MALE")).toBe("मैं टीम का एआई असिस्टेंट हूँ।");
    // Third person stays as it is ("call record हो सकती है").
    expect(forSpeaker("ये call record हो सकती है।", "hi", "MALE")).toBe("ये call record हो सकती है।");
    // Every Hindi phrase and filler: no female first-person form left.
    for (const t of [...Object.values(p.phrases.hi!), ...p.fillers.hi!])
      expect(forSpeaker(t, "hi", "MALE"), t).not.toMatch(/रही हूँ|ती हूँ|ूँगी|समझ गई/);
  });

  it("knows when the CRM has no real name", () => {
    expect(realFirstName("Badal Kumar")).toBe("Badal");
    for (const n of ["", "+917000000000", "70000 00000", "Unknown", "WhatsApp lead", "Lead 4512"])
      expect(realFirstName(n), n).toBeNull();
  });
});

describe("declinesCallback", () => {
  it("hears a no to a call back, in English and Hindi", () => {
    for (const t of [
      "No, I don't need.",
      "No.",
      "no need",
      "I don't want a call",
      "नहीं चाहिए",
      "नहीं",
    ])
      expect(declinesCallback(t), t).toBe(true);
  });
  it("keeps a time, even after a no", () => {
    for (const t of [
      "Yes. You can reach me after one hour",
      "No, call me tomorrow",
      "शाम को 5 बजे",
      "कल सुबह",
      null,
    ])
      expect(declinesCallback(t), String(t)).toBe(false);
  });
});

describe("closesCall", () => {
  it("ends the call on a goodbye that is not a question", () => {
    for (const t of [
      "Goodbye!",
      "Sure, goodbye!",
      "Have a good day, Badal.",
      "Talk to you then, Sarvesh.",
      "ठीक है, आपका दिन शुभ हो।",
      "Take care.",
    ])
      expect(closesCall(t), t).toBe(true);
  });
  it("keeps the call for anything else", () => {
    for (const t of [
      "Alright, no problem at all.",
      "Have a good day! Anything else?",
      "What budget are you thinking of?",
      "Thank you.",
      "",
    ])
      expect(closesCall(t), t).toBe(false);
  });
});

describe("closingOf", () => {
  it("ends at once only when the caller said they were done", () => {
    expect(closingOf("Have a good day, Badal.", "No, that's all, thanks.")).toBe("NOW");
    expect(closingOf("Sure, goodbye!", "Hang up the call.")).toBe("NOW");
    expect(closingOf("आपका दिन शुभ हो।", "नहीं, बस इतना ही।")).toBe("NOW");
  });
  it("waits when the advisor says goodbye on its own", () => {
    expect(closingOf("Have a good day!", "Just send me the details then I will tell you.")).toBe(
      "WAIT",
    );
    expect(closingOf("What budget are you thinking of?", "bye")).toBe(null);
  });
});

describe("the call's language (10 Dec: an English call went Kannada, then Marathi)", () => {
  const en = { text: "Hello, I am looking for a 2 BHK flat in Baner", locale: "en" };
  it("keeps the call's language on a short reply written in another script", () => {
    expect(
      chooseCallLocale({ text: "ಅದೇನು ಇಲ್ಲ westing", previous: en, fallback: "en" }).locale,
    ).toBe("en");
    expect(chooseCallLocale({ text: "हो बरोबर आहे", previous: en, fallback: "en" }).locale).toBe(
      "en",
    );
    expect(
      chooseCallLocale({
        text: "Investment.",
        previous: { text: "ಅದೇನು ಇಲ್ಲ", locale: "en" },
        fallback: "en",
      }).locale,
    ).toBe("en");
  });
  it("follows one long sentence in the new language", () => {
    const r = chooseCallLocale({
      text: "मुझे पुणे में घर चाहिए, बजट 60 लाख",
      previous: en,
      fallback: "en",
    });
    expect(r.locale).toBe("hi");
  });
  it("follows two short turns in a row in the same new language, not one", () => {
    // Kannada (English and Hindi follow three real words at once, owner 16 Dec).
    const first = chooseCallLocale({ text: "ಬೆಂಗಳೂರು ಅಲ್ಲಿ ಬೇಕು", previous: en, fallback: "en" });
    expect(first.locale).toBe("en");
    const second = chooseCallLocale({
      text: "ಮನೆ ನೋಡ್ತಾ ಇದೀನಿ",
      previous: { text: "ಬೆಂಗಳೂರು ಅಲ್ಲಿ ಬೇಕು", locale: first.locale },
      fallback: "en",
    });
    expect(second.locale).toBe("kn");
  });
  it("does not switch on two short turns in two different languages", () => {
    const r = chooseCallLocale({
      text: "हो बरोबर आहे",
      previous: { text: "ಅದೇನು ಇಲ್ಲ ok", locale: "en" },
      fallback: "en",
    });
    expect(r.locale).toBe("en");
  });
  it("lets the first turn set the language, falling back to the speech engine's guess", () => {
    expect(chooseCallLocale({ text: "हाँ बोलिए", previous: null, fallback: "en" }).locale).toBe(
      "hi",
    );
    expect(
      chooseCallLocale({ text: "ok", previous: null, sttLocale: "mr-IN", fallback: "en" }).locale,
    ).toBe("mr");
    expect(chooseCallLocale({ text: "ok", previous: null, fallback: "en" }).locale).toBe("en");
  });
  it("keeps a Hindi call Hindi when the caller answers in English words", () => {
    const hi = { text: "मुझे बानेर में घर चाहिए", locale: "hi" };
    expect(chooseCallLocale({ text: "Yes ok", previous: hi, fallback: "en" }).locale).toBe("hi");
  });
});

describe("a callback time is only words that name a time (10 Dec: 'Investment.' became the time)", () => {
  it("knows a time from an answer to the last question", () => {
    for (const t of [
      "tomorrow 5 pm",
      "शाम को",
      "after lunch",
      "kal subah",
      "Monday morning",
      "anytime",
    ])
      expect(mentionsCallTime(t)).toBe(true);
    for (const t of ["Investment.", "ok", "self use", null])
      expect(mentionsCallTime(t)).toBe(false);
  });
});

describe("v7 calls: requirement first, short prompt, only the tools the call needs (ADR 0079)", () => {
  const p = loadVoicePrompts("v7");
  it("is one compact phone prompt with the safety rules, far smaller than v6", () => {
    const v6 = loadVoicePrompts("v6");
    expect(p.id).toMatch(/^v7@[0-9a-f]{8}$/);
    expect(p.system).toContain("Facts only from tools");
    expect(p.system).toContain("Frustrated or annoyed is not a hand-over");
    expect(p.system.length).toBeLessThan(v6.system.length * 0.4);
  });
  it("talks about homes only when the company allows it", () => {
    const off = voiceSystemFor(p, false);
    const on = voiceSystemFor(p, true);
    expect(off).toContain("Never talk about specific homes on this call");
    expect(off).not.toContain("search_properties");
    expect(on).toContain("search_properties");
    expect(on).toContain("A project in another city is never an option");
    expect(off).not.toMatch(/\{\{propertyRule\}\}/);
  });
  it("gives a lead call no property or service tools", () => {
    const names = (o?: { propertyTalk: boolean; service: boolean }) =>
      voiceToolSpecs(o).map((t) => t.name);
    const lead = names({ propertyTalk: false, service: false });
    expect(lead).toEqual(
      expect.arrayContaining(["update_requirements", "schedule_callback", "handoff_to_human"]),
    );
    expect(lead).not.toContain("search_properties");
    expect(lead).not.toContain("get_next_payment");
    expect(lead.length).toBeLessThanOrEqual(5);
    expect(names({ propertyTalk: true, service: false })).toContain("search_properties");
    expect(names({ propertyTalk: false, service: true })).toContain("get_next_payment");
  });
});

describe("the advisor's goodbye ends the call (10 Dec: 'hello?' after 'नमस्ते।')", () => {
  it("knows Hindi goodbyes, but not a namaste inside a sentence or a question", () => {
    for (const line of [
      "नमस्ते।",
      "नमस्ते सर।",
      "अपना ख्याल रखिये, और शाम को मिलते हैं।",
      "Thanks for your time.",
    ])
      expect(closesCall(line), line).toBe(true);
    for (const line of ["नमस्ते बादल जी, आप किस area में देख रहे हैं?", "नमस्ते बादल जी।", "Okay."])
      expect(closesCall(line), line).toBe(false);
    expect(closingOf("नमस्ते।", "No, service ভালো আছে।")).toBe("NOW");
  });
});

describe("v8 calls (10 Dec test call)", () => {
  const p = loadVoicePrompts("v8");
  it("is current, connects a caller who wants to talk now, never suggests a time", () => {
    expect(p.id).toMatch(/^v8@[0-9a-f]{8}$/);
    expect(p.system).toContain("handoff_to_human with reason\n   CUSTOMER_ASKED");
    expect(p.system).toContain("**Never\n   suggest a time yourself**");
    expect(p.system).toContain("Never praise or describe an area");
    expect(p.system).toContain("budget (not बजट)");
  });
  it("waiting lines are short acknowledgements, never 'checking'", () => {
    for (const l of ["en", "hi"]) {
      expect(p.fillers[l]?.length, l).toBeGreaterThan(1);
      for (const f of p.fillers[l] ?? []) expect(f, l).not.toMatch(/check|देख|options|pull/i);
    }
  });
});

describe("v9 calls (10 Dec test call 2)", () => {
  const p = loadVoicePrompts("v9");
  it("connects at once when asked for a person, and waits on a half sentence", () => {
    expect(p.id).toMatch(/^v9@[0-9a-f]{8}$/);
    expect(p.system).toContain("connect them at once");
    expect(p.system).toContain("Never ask another question first");
    expect(p.system).toContain("A half sentence is not an answer");
    expect(p.system).toContain("**Never\n   suggest a time yourself**");
  });
});

describe("v10 calls (10 Dec call 115fcde3)", () => {
  const p = loadVoicePrompts("v10");
  it("starts in English, asks the name once and drops the budget for a buyer with no money", () => {
    expect(p.id).toMatch(/^v10@[0-9a-f]{8}$/);
    expect(p.system).toContain("The call starts in English");
    expect(p.system).toContain("**Never ask it a\n  second time**");
    expect(p.system).toContain("never ask the budget again");
    expect(p.system).toContain('Never ask for, confirm or "verify" their phone number');
    expect(p.system).toContain("connect them at once");
  });
});

describe("v11 calls (10 Dec call 26eaac10)", () => {
  const p = loadVoicePrompts("v11");
  it("is current: one introduction, the team sends things, the team offered once, no language talk", () => {
    expect(p.id).toMatch(/^v11@[0-9a-f]{8}$/);
    expect(p.system).toContain("Never introduce\n  yourself a second time");
    expect(p.system).toContain("say the team will send them");
    expect(p.system).toContain("Offer the team at most once");
    expect(p.system).toContain("Never talk about languages");
    for (const l of ["en", "hi", "mr", "ta", "or"])
      expect(p.phrases[l]?.teamCallsBack).toBeTruthy();
    expect(p.phrases.en?.teamCallsBack).not.toMatch(/connect/i);
  });
});

describe("the caller's own language request (10 Dec call 26eaac10)", () => {
  const hi = { text: "हाँ जी बोलिए मुझे फ्लैट चाहिए", locale: "hi" };
  it("switches at once when they ask for a language, and only then", () => {
    expect(askedLanguage("पहले तो आप English में बात करें")).toBe("en");
    expect(askedLanguage("Can you speak in Hindi please")).toBe("hi");
    expect(askedLanguage("मराठीत बोला")).toBe("mr");
    expect(askedLanguage("I want a 2 BHK in Baner")).toBe(null);
    // Owner, 11 Dec (Yogesh's call): the language name on its own is a request.
    expect(askedLanguage("Kannada.")).toBe("kn");
    expect(askedLanguage("For Kannada. Saringa.")).toBe("kn");
    expect(askedLanguage("ಕನ್ನಡ")).toBe("kn");
    expect(askedLanguage("Hindi please")).toBe("hi");
    expect(askedLanguage("Tamil Nadu")).toBe(null);
    expect(askedLanguage("I am from Kannada side, looking for a flat")).toBe(null);
    const en = { text: "Okay.", locale: "en" };
    // One Hindi word among English ones does not switch (owner, 11 Dec test call).
    expect(
      chooseCallLocale({ text: "Kya? What what what? What?", previous: en, fallback: "en" }).locale,
    ).toBe("en");
    expect(
      chooseCallLocale({
        text: "mujhe Baner mein 2 BHK flat chahiye",
        previous: en,
        fallback: "en",
      }).locale,
    ).toBe("hi");
    expect(chooseCallLocale({ text: "Kannada.", previous: en, fallback: "en" }).locale).toBe("kn");
    expect(
      chooseCallLocale({ text: "पहले तो आप English में बात करें", previous: hi, fallback: "en" }).locale,
    ).toBe("en");
  });
  it("treats a short reply in another script as misheard", () => {
    expect(looksMisheard("ಹೌದು.", detectLanguage("ಹೌದು."), "hi")).toBe(true);
    expect(looksMisheard("हाँ जी", detectLanguage("हाँ जी"), "hi")).toBe(false);
  });
});

describe("v12 calls (10 Dec call 9d794978 and simulated calls)", () => {
  const p = loadVoicePrompts("v12");
  it("keeps v12 pinned: asks the busy caller for a time, connects only with the tool, no connect offer on a miss", () => {
    expect(p.id).toMatch(/^v12@[0-9a-f]{8}$/);
    expect(p.system).toContain('"What time should\n  our team call you?"');
    expect(p.system).toContain("only if you have handoff_to_human");
    expect(p.phrases.en?.fallback).not.toMatch(/connect/i);
    expect(p.phrases.hi?.fallback).not.toMatch(/connect/i);
  });
});

describe("v13 calls (call-screening assistants, ADR 0081)", () => {
  const p = loadVoicePrompts("v13");
  it("has screenerIntro in all 11 supported languages", () => {
    expect(p.id).toMatch(/^v13@[0-9a-f]{8}$/);
    for (const loc of ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]) {
      expect(p.phrases[loc]?.screenerIntro, loc).toBeTruthy();
      expect(p.phrases[loc]?.screenerIntro, loc).toContain("AI");
    }
  });
});

describe("detectCallScreener", () => {
  it("recognises iPhone, Google Pixel, Truecaller (EN/HI/Hinglish), and Bixby screeners", () => {
    expect(
      detectCallScreener(
        "Hi, if you record your name and reason for calling, I'll see if this person is available.",
      ),
    ).toBe(true);
    expect(
      detectCallScreener(
        "Hi, the person you're calling is using a screening service from Google and will get a transcript of this call. Go ahead and say your name and why you're calling.",
      ),
    ).toBe(true);
    expect(
      detectCallScreener(
        "Hi, I'm Rahul's assistant from Truecaller. May I know who's calling and why?",
      ),
    ).toBe(true);
    expect(detectCallScreener("Please hold, I'm checking if they can take your call.")).toBe(true);
    expect(detectCallScreener("Please stay on the line.")).toBe(true);
    expect(detectCallScreener("नमस्ते, आपने Truecaller के असिस्टेंट को कॉल किया है।")).toBe(true);
    expect(detectCallScreener("मैं राहुल का असिस्टेंट हूँ। मैं देखता हूँ कि राहुल उपलब्ध है या नहीं।")).toBe(true);
    expect(
      detectCallScreener("Namaste, main Rahul ka assistant hoon Truecaller se. Kyun call kiya?"),
    ).toBe(true);
    expect(
      detectCallScreener(
        "I'm using Bixby text call to convert your voice into text and respond to you. If you want to continue, say who you are and why you're calling.",
      ),
    ).toBe(true);
  });

  it("returns false for real-person look-alikes and voicemail greetings", () => {
    for (const line of [
      "Who's calling?",
      "Kaun bol raha hai?",
      "Why are you calling me?",
      "Hello?",
      "Haan boliye",
      "I'm busy",
      "Please leave a message after the beep.",
      "The number you have dialled is not available.",
    ]) {
      expect(detectCallScreener(line), line).toBe(false);
    }
    expect(detectVoicemail("Please leave a message after the beep.")).toBe(true);
  });

  it("detects screener unavailable/busy messages", () => {
    expect(detectScreenerUnavailable("The person is not available.")).toBe(true);
    expect(
      detectScreenerUnavailable("They're busy right now, would you like to leave a message?"),
    ).toBe(true);
    expect(detectScreenerUnavailable("अभी व्यस्त हैं, क्या आप संदेश छोड़ना चाहेंगे?")).toBe(true);
    expect(detectScreenerUnavailable("I'm busy")).toBe(false);
  });
});

describe("replays of 10 Dec calls", () => {
  it("rewrites a sentence with a word in a second Indian script", () => {
    expect(mixedScriptWords("Ready to move, ঠিক है।")).toEqual(["wrong script: ঠিক"]);
    expect(mixedScriptWords("Ready to move, ठीक है।")).toEqual([]);
    expect(mixedScriptWords("2 BHK in Baner.")).toEqual([]);
    expect(
      checkSpokenSentence("Ready to move, ঠিক है।", { toolResults: [], callerText: "", context: [] })
        .ok,
    ).toBe(false);
  });
  it("reads 'why are you talking in Hindi?' as a wish for English", () => {
    expect(askedLanguage("Why are you talking in? हिंदी।")).toBe("en");
    expect(askedLanguage("Hindi mein baat karo")).toBe("hi");
  });
});

describe("cutOffNote (11 Dec call: the advisor acted as if a cut-off reply was heard)", () => {
  it("tells the model what the caller missed", () => {
    const r = cutOffNote("When are you free?", "Is this a good time to talk?");
    expect(r.note).toContain('"When are you free?"');
    expect(r.note).toContain("never claim they were told it");
  });

  it("frees a question the caller never heard from the no-repeat rule", () => {
    const r = cutOffNote("Our team will call you. When are you free?", "When are you free?");
    expect(r.lastAsked).toBeUndefined();
  });

  it("keeps the no-repeat rule for a question the caller did hear", () => {
    const r = cutOffNote("Our team will call you.", "When are you free?");
    expect(r.lastAsked).toBe("When are you free?");
  });

  it("adds nothing when everything was heard", () => {
    expect(cutOffNote(null, "Which area?")).toEqual({ note: "", lastAsked: "Which area?" });
    expect(cutOffNote(" … ", undefined)).toEqual({ note: "", lastAsked: undefined });
  });
});

describe("v14 calls (an abusive caller hears a polite goodbye, 11 Dec call)", () => {
  const p = loadVoicePrompts("v14");
  it("keeps screenerIntro and has abuseGoodbye in all 11 languages", () => {
    expect(p.id).toMatch(/^v14@[0-9a-f]{8}$/);
    for (const loc of ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]) {
      expect(p.phrases[loc]?.abuseGoodbye, loc).toBeTruthy();
      expect(p.phrases[loc]?.screenerIntro, loc).toBe(
        loadVoicePrompts("v13").phrases[loc]?.screenerIntro,
      );
    }
  });
});

describe("recordingTruthNote (ADR 0083: the opening may not mention recording)", () => {
  it("tells the model the truth only when the caller mentions recording", () => {
    expect(recordingTruthNote("Is this call recorded?", true)).toContain("IS being recorded");
    expect(recordingTruthNote("क्या ये कॉल रिकॉर्ड हो रही है?", true)).toContain("IS being recorded");
    expect(recordingTruthNote("Is this call recorded?", false)).toContain("NOT being recorded");
    expect(recordingTruthNote("I want a 3 BHK", true)).toBeNull();
  });
});

describe("v15 calls (the caller spoke but no words came through, 10 Dec call)", () => {
  const p = loadVoicePrompts("v15");
  const v14 = loadVoicePrompts("v14");
  it("keeps every v14 phrase and has notHeard and notHeardAgain in all 11 languages", () => {
    expect(p.id).toMatch(/^v15@[0-9a-f]{8}$/);
    for (const loc of ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]) {
      expect(p.phrases[loc]?.notHeard, loc).toBeTruthy();
      expect(p.phrases[loc]?.notHeardAgain, loc).toBeTruthy();
      // v14 lists the new keys too, empty (VOICE_PHRASE_KEYS): compare what it really had.
      for (const [k, v] of Object.entries(v14.phrases[loc] ?? {}).filter(([, v]) => v)) {
        expect(p.phrases[loc]?.[k as keyof (typeof p.phrases)[string]], `${loc}.${k}`).toBe(v);
      }
    }
  });
  it("only says it is there and asks again: no question of its own, never a claim to be human", () => {
    expect(p.phrases.en?.notHeard).toBe("Yes, I'm here.");
    expect(p.phrases.en?.notHeardAgain).toMatch(/again/);
  });
});

describe("v16 calls (the company's cities, 10 Dec)", () => {
  it("keeps every v15 phrase", () => {
    const p = loadVoicePrompts("v16");
    expect(p.id).toMatch(/^v16@[0-9a-f]{8}$/);
    expect(p.phrases).toEqual(loadVoicePrompts("v15").phrases);
  });
});

describe("v17 calls (the project they enquired about, 11 Dec)", () => {
  const p = loadVoicePrompts("v17");
  const v16 = loadVoicePrompts("v16");
  const names = { name: "Ram", company: "Asha Realty" };

  it("keeps every v16 phrase", () => {
    expect(p.id).toMatch(/^v17@[0-9a-f]{8}$/);
    expect(p.phrases).toEqual(v16.phrases);
  });

  it("names the project when the CRM has it, whatever the company's city", () => {
    expect(
      leadOpening(
        p,
        "en",
        names,
        { firstName: "Asha", project: "Lake View", city: "Bengaluru" },
        false,
      ),
    ).toBe(
      "Hi Asha ji, Ram this side, from Asha Realty. I saw you'd shown interest in Lake View. Is this a good time to talk?",
    );
  });

  it("with nothing known, says the company's one city instead of a bare 'a property'", () => {
    expect(leadOpening(p, "en", names, { firstName: "Asha", city: "Bengaluru" }, false)).toBe(
      "Hi Asha ji, Ram this side, from Asha Realty. You'd enquired about a property in Bengaluru. Is this a good time to talk?",
    );
    expect(leadOpening(p, "hi", names, { firstName: null, city: "Bengaluru" }, false)).toContain(
      "आपने Bengaluru में property के लिए enquiry की थी।",
    );
    // No city: the line stays as before; an older version ignores the city.
    expect(leadOpening(p, "en", names, { firstName: "Asha" }, false)).toContain(
      "You'd enquired about a property.",
    );
    expect(
      leadOpening(v16, "en", names, { firstName: "Asha", city: "Bengaluru" }, false),
    ).toContain("You'd enquired about a property.");
  });

  it("may name only the enquired project, leaves its details to the team, and says the city", () => {
    const off = p.propertyRule.off.replace(/\s+/g, " ");
    expect(off).toContain("Only the project the briefing says they enquired about may be named");
    expect(off).toContain("say the team will share the details");
    expect(v16.propertyRule.off.replace(/\s+/g, " ")).not.toContain("enquired about may be named");
    expect(p.system.replace(/\s+/g, " ")).toContain(
      "say they had enquired about a property (in the company's city, when it deals in only one)",
    );
  });
});

describe("v18 calls (shorter line after the name check, plots, 11 Dec)", () => {
  const p = loadVoicePrompts("v18");
  const v17 = loadVoicePrompts("v17");
  const names = { name: "Ram", company: "Asha Realty" };
  const facts = { firstName: "Asha", city: "Bengaluru" };

  it("keeps every v17 phrase", () => {
    expect(p.id).toMatch(/^v18@[0-9a-f]{8}$/);
    expect(p.phrases).toEqual(v17.phrases);
  });

  it("once the caller confirms their name, says one short sentence without a second hello", () => {
    expect(leadOpening(p, "en", names, facts, false, true)).toBe(
      "Ram here from Asha Realty, about your property enquiry in Bengaluru. Is this a good time to talk?",
    );
    expect(leadOpening(p, "en", names, facts, true, true)).toBe(
      "Ram here from Asha Realty, about your property enquiry in Bengaluru. Just so you know, this call may be recorded. Is this a good time to talk?",
    );
    expect(leadOpening(p, "hi", names, facts, false, true)).toBe(
      "मैं Asha Realty से Ram बोल रही हूँ, Bengaluru में आपकी property enquiry के बारे में। अभी दो मिनट बात हो सकती है?",
    );
    // A known requirement keeps its sentence, after the short hello.
    expect(leadOpening(p, "en", names, { ...facts, lookingFor: "a 2 BHK" }, false, true)).toBe(
      "Ram here from Asha Realty. I saw you'd enquired about a 2 BHK. Is this a good time to talk?",
    );
  });

  it("without the name check, the opening still greets by name", () => {
    expect(leadOpening(p, "en", names, facts, false)).toMatch(/^Hi Asha ji, Ram this side/);
  });

  it("older versions without the short pieces keep their full line", () => {
    expect(leadOpening(v17, "en", names, facts, false, true)).toMatch(/^Hi Asha ji, Ram this side/);
  });

  it("asks plot buyers size and registration, never BHK or ready to move", () => {
    expect(voiceSystemFor(p, false)).toMatch(/Plots are not flats/);
    expect(voiceSystemFor(p, false)).toMatch(/ready\s+for registration/);
    expect(voiceSystemFor(p, false)).toMatch(/30x40 = 1200/);
  });
});

describe("v19 calls (short turns, can't hear, languages; 11 Dec Raj and Yogesh calls)", () => {
  const p = loadVoicePrompts("v19");
  const v18 = loadVoicePrompts("v18");
  it("keeps every v18 phrase", () => {
    expect(p.id).toMatch(/^v19@[0-9a-f]{8}$/);
    expect(p.phrases).toEqual(v18.phrases);
    expect(p.leadPhrases).toEqual(v18.leadPhrases);
  });
  it("asks for short turns without a bare 'Got it.' and handles 'I can't hear'", () => {
    const rules = voiceSystemFor(p, false);
    expect(rules).toMatch(/at most\s+one short sentence and ONE question/);
    expect(rules).toMatch(/never a bare "Got\s+it\."/);
    expect(rules).toMatch(/Can\s+you hear me now\?/);
    expect(rules).toMatch(/never "Sure, we can continue in Kannada"/);
    expect(rules).not.toMatch(/Start most turns with a tiny reaction/);
  });
});

describe("v20 calls: unsure of the language, ask once (owner, 11 Dec, all 11 languages)", () => {
  const p = loadVoicePrompts("v20");
  const offer = (text: string, locale = "en", alreadyAsked = false) =>
    languageToOffer({ text, detected: detectLanguage(text), locale, before: locale, alreadyAsked });

  it("has the question in all 11 languages", () => {
    expect(p.id).toMatch(/^v20@[0-9a-f]{8}$/);
    for (const l of ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]) {
      expect(p.phrases[l]?.languageOffer, l).toMatch(/\?$/);
      expect(p.phrases[l]?.languageStay, l).toMatch(/\?$/);
    }
    expect(loadVoicePrompts("v19").phrases.en?.languageOffer).toBe("");
  });

  it("offers the language of two real words in a short reply, once (owner, 16 Dec)", () => {
    expect(offer("ಅಣ್ಣ ಯಾರು?")).toBe("kn");
    expect(offer("आप कौन बोल रहे")).toBe("hi");
    expect(offer("நீங்க யாரு?")).toBe("ta");
    // A yes, a title or a hello says nothing about the language: no question.
    expect(offer("हाँ जी")).toBe(null);
    expect(offer("haan ji")).toBe(null);
    expect(offer("ಹೌದು")).toBe(null);
    expect(offer("ಹಾ Sir.")).toBe(null);
    expect(offer("હા સાહેબ", "hi")).toBe(null); // 16 Dec: "talk in Gujarati?" mid-Hindi call
    expect(offer("ಅಣ್ಣ ಯಾರು?", "en", true)).toBe(null); // asked already
    expect(offer("Yes, tell me.")).toBe(null); // same language
    expect(offer("Kannada.")).toBe(null); // a request: switched, not asked
    expect(offer("Kya? What what what? What?")).toBe(null); // 5 words: not "unsure"
    expect(offer("हाँ जी", "hi")).toBe(null);
  });

  it("hears everyday Hindi said in English letters (12 Dec call: 'Sahab boliye Sahab')", () => {
    // "boliye" alone now switches the call (greetingLanguage); one word is not asked about.
    expect(offer("Hello. Sahab boliye Sahab.")).toBe(null);
    expect(offer("Bolein.")).toBe(null);
    expect(offer("Kaun bol raha?")).toBe("hi");
    expect(offer("Ah. 32.")).toBe(null);
    expect(offer("Recorded. Hello?")).toBe(null);
    expect(offer("Is this an AI bot?")).toBe(null);
    expect(detectLanguage("haanji bolo kya baat hai").locale).toBe("hi");
  });

  it("reads the answer in any language", () => {
    const o = { to: "kn", from: "en" } as const;
    for (const yes of ["Yes", "haan", "ಹೌದು", "ಸರಿ", "ok", "ಕನ್ನಡದಲ್ಲಿ ಮಾತಾಡಿ"])
      expect(answerToLanguageOffer(yes, o), yes).toBe("kn");
    for (const no of ["No", "nahi", "ಇಲ್ಲ", "no no English"])
      expect(answerToLanguageOffer(no, o), no).toBe("en");
    expect(answerToLanguageOffer("Hindi please", o)).toBe("hi");
    expect(answerToLanguageOffer("हो बरोबर आहे", o)).toBe(null); // Marathi: not an answer
    expect(answerToLanguageOffer("I want a 2 BHK in Whitefield near the metro", o)).toBe(null);
  });
});

describe("v21: the project's name only when they ask which project (owner, 13 Dec)", () => {
  it("is v21", () => {
    expect(loadVoicePrompts("v21").id).toMatch(/^v21@[0-9a-f]{8}$/);
  });

  it("knows 'which project?' in any language, and nothing else", () => {
    for (const asked of [
      "Which project is this about?",
      "Yes. Which property?",
      "What property did I enquire about?",
      "Haan. Kaunsa property hai?",
      "project kaunsa hai",
      "कौन सा प्रोजेक्ट?",
      "project ka naam kya hai",
      "ಯಾವ ಪ್ರಾಜೆಕ್ಟ್?",
      "எந்த project?",
    ])
      expect(askedWhichProject(asked), asked).toBe(true);
    for (const not of [
      "Yeah, tell me what is it regarding.",
      "Yes, but why are you calling me?",
      "Hello. Yes. AI bot.",
      "Who is this, please?",
      "Yes, tell me.",
      "I am looking for a property in Whitefield.",
    ])
      expect(askedWhichProject(not), not).toBe(false);
  });
});

describe("v22: the line after the name check in two short sentences (owner, 14 Dec)", () => {
  const p = loadVoicePrompts("v22");
  const v21 = loadVoicePrompts("v21");
  const names = { name: "Ram", company: "Asha Realty" };
  const facts = { firstName: "Asha", city: "Bengaluru" };

  it("changes only the English line after the name check", () => {
    expect(p.id).toMatch(/^v22@[0-9a-f]{8}$/);
    expect(p.phrases).toEqual(v21.phrases);
    const { leadConfirmedCity: now, ...rest } = p.leadPhrases.en ?? {};
    const { leadConfirmedCity: was, ...restWas } = v21.leadPhrases.en ?? {};
    expect(now).not.toBe(was);
    expect(rest).toEqual(restWas);
    expect({ ...p.leadPhrases, en: null }).toEqual({ ...v21.leadPhrases, en: null });
  });

  it("says who and why without the comma the voice leaned on", () => {
    expect(leadOpening(p, "en", names, facts, false, true)).toBe(
      "Ram here from Asha Realty. You enquired about a property in Bengaluru. Is this a good time to talk?",
    );
    expect(leadOpening(p, "en", names, facts, true, true)).toBe(
      "Ram here from Asha Realty. You enquired about a property in Bengaluru. Just so you know, this call may be recorded. Is this a good time to talk?",
    );
  });
});

describe("v23: 'just exploring' is not a no; options on WhatsApp (owner, 16 Dec)", () => {
  const p = loadVoicePrompts("v23");
  const v22 = loadVoicePrompts("v22");

  it("keeps every phrase and adds the rules to the call instructions", () => {
    expect(p.id).toMatch(/^v23@[0-9a-f]{8}$/);
    expect(p.phrases).toEqual(v22.phrases);
    expect(p.leadPhrases).toEqual(v22.leadPhrases);
    expect(p.system).toContain('"Just exploring"');
    expect(p.system).toContain("never call a budget good, enough or low");
    expect(p.system).toContain("optionsOnWhatsApp true");
    expect(p.system).toContain("Never promise there are options");
  });

  it("offers the WhatsApp request through the existing tool, not a new one on every call", () => {
    const names = voiceToolSpecs({ propertyTalk: false, service: false }).map((t) => t.name);
    expect(names).toContain("update_requirements");
    expect(names.length).toBeLessThanOrEqual(5);
    const spec = voiceToolSpecs().find((t) => t.name === "update_requirements")!;
    expect(JSON.stringify(spec)).toContain("optionsOnWhatsApp");
  });
});

describe("v24: a caller who never enquired is not pitched (owner, 17 Dec)", () => {
  const p = loadVoicePrompts("v24");
  const v23 = loadVoicePrompts("v23");

  it("the live version keeps the rule", () => {
    expect(loadVoicePrompts().system).toContain(
      "They say they never enquired: say sorry, don't mention the enquiry again",
    );
  });

  it("keeps every phrase and adds the rule to the call instructions", () => {
    expect(p.id).toMatch(/^v24@[0-9a-f]{8}$/);
    expect(p.phrases).toEqual(v23.phrases);
    expect(p.leadPhrases).toEqual(v23.leadPhrases);
    expect(p.system).toContain('"I never enquired"');
    expect(p.system).toContain("In the caller's own language, say sorry");
    expect(p.system).toContain("Are you looking for a property at the");
  });
});

describe("machines and instructions are never answered or spoken (16 Dec calls)", () => {
  it("knows a voicemail or network message at any point of the call", () => {
    for (const machine of [
      "At the tone. Please record your message. When you have finished recording, you may hang up.",
      "Please leave a message at the tone.",
      "If you would like to leave an additional message. Please repeat.",
      "The person you're trying to reach is not available.",
      "The first. Person you're calling is busy now.",
      "I'll let them know you called.",
    ])
      expect(detectMachineAnytime(machine), machine).toBe(true);
    for (const person of [
      "You can leave a message on WhatsApp, I will check.",
      "I am not available right now, call me in the evening.",
      "Hello, who is this?",
      "Busy hoon abhi, baad mein call karo.",
      "Tell me, which project are you calling about?",
    ])
      expect(detectMachineAnytime(person), person).toBe(false);
    expect(detectVoicemail("The person you're trying to reach is not available.")).toBe(true);
  });

  it("never speaks its instructions, notes or tool names", () => {
    for (const leak of [
      "*(The call system detects an answering machine / voicemail. Never leave a message.",
      "(Waiting for the caller to answer.)",
      "I will call update_requirements now.",
      "It looks like we reached your voicemail.",
      "Let me check the briefing.",
    ])
      expect(instructionLeak(leak), leak).toEqual(["instructions, not speech"]);
    for (const speech of [
      "Which area in Bengaluru are you looking at?",
      "1.5 crore, okay. And the most you'd go up to?",
      "किस area में देख रहे हैं?",
      "Done, the team will share them on WhatsApp.",
      "Hello, am I speaking with Roshan__Rohi ji?",
    ])
      expect(instructionLeak(speech), speech).toEqual([]);
  });
});

describe("the caller's language is honoured (owner, 16 Dec: 'someone asking in the Kannada')", () => {
  it("switches on a request for a language, in any words, and on 'no English'", () => {
    // Real caller lines from 16 Dec calls that stayed in English.
    expect(askedLanguage("ಏನು madam ಇಲ್ಲ sir, only ಕನ್ನಡ sir.")).toBe("kn");
    expect(askedLanguage("Bha. Hamara toh English nahi aata ho. Telugu, Odia.")).toBe("te");
    expect(askedLanguage("ಅಣ್ಣ ಕನ್ನಡ ಮಾತಾಡಿ ಅಣ್ಣ.")).toBe("kn");
    expect(askedLanguage("Odia")).toBe("or");
    expect(askedLanguage("Malayalam please")).toBe("ml");
    expect(askedLanguage("English nahi aata")).toBe("hi");
    expect(askedLanguage("I don't understand English")).toBe("hi");
    expect(askedLanguage("ಇಂಗ್ಲೀಷ್ ಬರಲ್ಲ ಸಾರ್")).toBe("kn");
    const en = { text: "Yes.", locale: "en" };
    expect(
      chooseCallLocale({ text: "ಏನು madam ಇಲ್ಲ sir, only ಕನ್ನಡ sir.", previous: en, fallback: "en" })
        .locale,
    ).toBe("kn");
  });

  it("never treats ordinary talk as a request", () => {
    expect(askedLanguage("I want only a 2 BHK in Whitefield, ready to move")).toBeNull();
    expect(askedLanguage("Yes, English is fine")).toBeNull();
    expect(askedLanguage("I am looking in Tamil Nadu only")).toBeNull();
    expect(askedLanguage("Why are you talking in Hindi?")).toBe("en");
  });

  it("blocks a sentence in another Indian language than the call's, so it is written again", () => {
    expect(wrongLanguage("Sir, बेंगलुरु में आप किस area में property देख रहे हैं?", "kn")).toHaveLength(1);
    expect(wrongLanguage("Sir, कोई बात नहीं।", "kn")).toHaveLength(1);
    expect(wrongLanguage("ಬೆಂಗಳೂರಿನಲ್ಲಿ ಯಾವ area ನಲ್ಲಿ property ನೋಡುತ್ತಿದ್ದೀರಾ?", "kn")).toEqual([]);
    expect(wrongLanguage("Okay, sure.", "kn")).toEqual([]);
    expect(wrongLanguage("ठीक है, budget कितना है?", "hi")).toEqual([]);
    expect(wrongLanguage("ठीक आहे, बजेट किती आहे?", "mr")).toEqual([]);
    // An English call: Hindi is written again in English (owner, 16 Dec); English words pass.
    expect(wrongLanguage("ठीक है, budget कितना है?", "en")).toHaveLength(1);
    expect(wrongLanguage("कोई बात नहीं, राजेश जी।", "en")).toHaveLength(1);
    expect(wrongLanguage("No problem, Rajesh ji.", "en")).toEqual([]);
    expect(wrongLanguage("ಸರಿ, ठीक", "kn")).toEqual([]);
    const report = checkSpokenSentence("Sir, कोई बात नहीं।", {
      toolResults: [],
      callerText: "",
      context: [],
      locale: "kn",
    });
    expect(report.ok).toBe(false);
    expect(report.misses.map((m) => m.text).join()).toContain("answer only in Kannada");
  });
});

describe("a 'go ahead' in the caller's language (owner, 16 Dec: 'Haan ji boliye' got the English line)", () => {
  const opening = { text: "", locale: "en" };
  it("moves the call to that language on the first reply", () => {
    // Real first replies from 10-16 Dec calls that heard the English introduction.
    for (const text of [
      "Haan boliye.",
      "Boliye.",
      "Bolo.",
      "Haan bataiye.",
      "Ji boliye Sir.",
      "Hello. Haan ji boliye.",
      "Yes, boliye.",
      "हाँ जी बोलिए",
    ])
      expect(chooseCallLocale({ text, previous: opening, fallback: "en" }).locale, text).toBe("hi");
    expect(chooseCallLocale({ text: "ಹಾ, ಹೇಳಿ.", previous: opening, fallback: "en" }).locale).toBe(
      "kn",
    );
    expect(
      chooseCallLocale({ text: "Hello, ಹಾ ಹೇಳಿ.", previous: opening, fallback: "en" }).locale,
    ).toBe("kn");
    expect(greetingLanguage("చెప్పండి")).toBe("te");
  });

  it("leaves other short replies and long turns to the usual rules", () => {
    expect(chooseCallLocale({ text: "Haan.", previous: opening, fallback: "en" }).locale).toBe(
      "en",
    );
    expect(
      chooseCallLocale({ text: "Yes, tell me.", previous: opening, fallback: "en" }).locale,
    ).toBe("en");
    expect(
      greetingLanguage("I told my brother to call you, he will bolo you later about it"),
    ).toBeNull();
    // A Kannada call is never moved to Hindi by "bolo".
    const kn = { text: "ಹೌದು ಸರ್ ನಾನು ಮನೆ ನೋಡ್ತಾ ಇದೀನಿ", locale: "kn" };
    expect(chooseCallLocale({ text: "Haan bolo", previous: kn, fallback: "en" }).locale).toBe("kn");
  });
});

describe("English and Hindi follow the buyer's language now (owner, 16 Dec)", () => {
  const hi = { text: "हाँ मुझे flat चाहिए बानेर में", locale: "hi" };
  const en = { text: "I am looking for a flat", locale: "en" };
  const pick = (text: string, previous: { text: string; locale: string }) =>
    chooseCallLocale({ text, previous, fallback: "en" }).locale;
  it("answers an English sentence in English, even in a Hindi call", () => {
    expect(pick("Yeah, who is this?", hi)).toBe("en");
    expect(pick("Building, stand alone building, a plot is also okay", hi)).toBe("en");
    expect(pick("I am looking for 2 BHK", hi)).toBe("en");
  });
  it("keeps Hindi on words Hindi speakers say in English", () => {
    for (const t of ["Ready to move", "Budget around 80 lakhs", "Yes ok", "2 BHK", "Whitefield"])
      expect(pick(t, hi), t).toBe("hi");
  });
  it("answers a short Hindi sentence in Hindi, even in an English call", () => {
    expect(pick("किस area में चाहिए", en)).toBe("hi");
    expect(pick("Haan, 2 BHK chahiye bhai", en)).toBe("hi");
    expect(pick("हाँ जी", en)).toBe("en");
    expect(pick("Ok sir", en)).toBe("en");
  });
});
