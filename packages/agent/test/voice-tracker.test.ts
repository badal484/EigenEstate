import { describe, expect, it } from "vitest";
import { callbackHourProblem } from "../src/tools/crm.ts";
import { onlyWhatWasSaid } from "../src/voice/after-call.ts";
import { digitizeSpoken, loadVoicePrompts } from "../src/voice/index.ts";
import {
  amountsIn,
  closedTopics,
  extraAsks,
  guardFacts,
  madeUpAnswer,
  questionTopic,
  repeatedQuestion,
  settleBudget,
  trackCall,
  type TrackedLine,
  trackerNotes,
} from "../src/voice/tracker.ts";

const A = (text: string): TrackedLine => ({ speaker: "AGENT", text });
const C = (text: string): TrackedLine => ({ speaker: "CALLER", text });
const cut = (missed: string): TrackedLine => ({
  speaker: "SYSTEM",
  text: `The caller interrupted; the agent stopped speaking. Not heard: "${missed}"`,
});

describe("questionTopic", () => {
  it.each([
    ["Which area in Bengaluru are you looking at?", "location"],
    ["Are you looking for a 2 BHK or 3 BHK?", "bhk"],
    ["Ready to move, or under construction?", "readiness"],
    ["And what is your tentative budget for these?", "budget"],
    ["And the most you'd go up to?", "budget"],
    ["Is this for your own use or investment?", "purpose"],
    ["What plot size are you looking for?", "plotSize"],
    ["Would you like our team to WhatsApp you a few options on this number?", "options"],
    ["What time should our team call you?", "callTime"],
    ["When are you free?", "callTime"],
    ["किस area में देख रहे हैं?", "location"],
    ["तो budget कितना सोचा है?", "budget"],
    ["Under construction चलेगा, या ready to move चाहिए?", "readiness"],
  ])("%s", (text, topic) => expect(questionTopic(text)).toBe(topic));

  it("is null for statements and for questions that are not ours", () => {
    expect(questionTopic("Ready to move, okay.")).toBeNull();
    expect(questionTopic("Anything else I can help with?")).toBeNull();
    expect(questionTopic("Is this a good time to talk?")).toBeNull();
  });
});

describe("amountsIn", () => {
  it.each([
    ["we may go up to four point five crore", [45_000_000]],
    ["2.5 crore", [25_000_000]],
    ["one CR", [10_000_000]],
    ["1 CR.", [10_000_000]],
    ["70 to 80 lakh", [7_000_000, 8_000_000]],
    ["70-80 lakh", [7_000_000, 8_000_000]],
    ["डेढ़ करोड़ नहीं, 2 करोड़", [15_000_000, 20_000_000]],
    ["dhai crore tak", [25_000_000]],
    ["around 80 lakhs", [8_000_000]],
  ])("%s", (text, rupees) => expect(amountsIn(text).rupees).toEqual(rupees));

  it("keeps a number without its unit apart", () => {
    expect(amountsIn("triple bedroom we may go up to 2.5 floor")).toEqual({
      rupees: [],
      bare: [2.5],
    });
    expect(amountsIn("Once a year.").rupees).toEqual([]);
  });
});

describe("what the caller heard", () => {
  it("does not count a question cut off before they heard it", () => {
    const s = trackCall([
      A("Are you looking for a 2 BHK or 3 BHK?"),
      C("Both of work."),
      A("2 BHK or 3 BHK, both work."),
      cut("2 BHK or 3 BHK, both work. Would you prefer ready to move, or under construction?"),
      C("Both will work."),
    ]);
    expect(s.asked.readiness).toBeUndefined();
    expect(s.missed).toBe("readiness");
    expect(s.lastHeard?.topic).toBe("bhk");
    expect(s.replies.at(-1)).toEqual({ text: "Both will work.", topic: "bhk" });
  });

  it("uses the unheard words sent with the turn when they are not a line yet", () => {
    const s = trackCall(
      [A("Baner, okay."), A("What is your budget?"), C("And near a school.")],
      "What is your budget?",
    );
    expect(s.asked.budget).toBeUndefined();
  });

  it("counts a question whose last words were cut off as not asked", () => {
    const s = trackCall([
      A("Which area in Pune are you looking at?"),
      cut("looking at?"),
      C("Hello?"),
    ]);
    expect(s.asked.location).toBeUndefined();
  });
});

const BUDGET_TWICE = [
  A("What is your tentative budget?"),
  C("Once a year."),
  A("Sorry, about what budget are you looking at?"),
  C("Once a year na, I told you."),
];

describe("never a third time", () => {
  it("stops a question they heard twice", () => {
    expect(
      repeatedQuestion("And about what budget are you looking at?", BUDGET_TWICE, null),
    ).toMatch(/budget .*already asked 2 times/);
    expect(
      repeatedQuestion("Is it for your own use or investment?", BUDGET_TWICE, null),
    ).toBeNull();
    expect(
      repeatedQuestion("No problem, the team will talk about it.", BUDGET_TWICE, null),
    ).toBeNull();
  });

  it("stops asking for a call time once they say they will come back", () => {
    const lines = [
      A("What time should our team call you?"),
      C("I'll show it to my wife. Then we will come back to you."),
    ];
    expect(closedTopics(trackCall(lines)).has("callTime")).toBe(true);
    expect(
      repeatedQuestion("What time should our team call you?", lines, lines[1]!.text),
    ).toBeTruthy();
    // Unless they ask for the call themselves.
    expect(
      repeatedQuestion(
        "What time suits you?",
        [...lines, C("Okay, call me back.")],
        "Okay, call me back.",
      ),
    ).toBeNull();
  });

  describe("an answer in part may be followed up (real calls, 11 to 14 Dec)", () => {
    const asked = [
      A("When are you free for our team to call you?"),
      C("Yes."),
      A("What time should our team call you?"),
    ];
    const verdict = (said: string, next: string, before = asked) =>
      repeatedQuestion(next, [...before, C(said)], said);

    it("lets the hour be asked after a day or a part of the day", () => {
      expect(verdict("Tomorrow morning.", "What time in the morning should we call?")).toBeNull();
      expect(verdict("Shaam ko.", "शाम को किस समय call करें?")).toBeNull();
      expect(verdict("Call in five minutes.", "What time should our team call you?")).toBeNull();
    });

    it("lets the area be asked after only the city", () => {
      const where = [
        A("Which area are you looking at?"),
        C("Yes."),
        A("Which area are you looking at?"),
      ];
      expect(
        verdict("Bengaluru.", "Within Bengaluru, which area are you looking at?", where),
      ).toBeNull();
      expect(verdict("Yes.", "Which area are you looking at?", where)).toBeTruthy();
    });

    it("opens nothing for the same words again, a refusal or someone who will call", () => {
      const again = [...asked, C("Tomorrow."), A("What time tomorrow shall we call?")];
      expect(verdict("Tomorrow.", "What time tomorrow shall we call?", again)).toBeTruthy();
      expect(verdict("No, not today.", "What time should our team call you?")).toBeTruthy();
      expect(verdict("I will call you tomorrow.", "What time shall we call you?")).toBeTruthy();
      expect(verdict("Okay.", "What time should our team call you?")).toBeTruthy();
    });

    it("does not tell the model to leave it either", () => {
      const lines = [...asked, C("Tomorrow morning.")];
      const notes = trackerNotes(trackCall(lines), "Tomorrow morning.", "en", null).join(" ");
      expect(notes).not.toMatch(/Do not ask again/);
    });
  });

  it("counts the extra ones for the call's score", () => {
    expect(extraAsks(BUDGET_TWICE)).toBe(0);
    expect(
      extraAsks([...BUDGET_TWICE, A("What budget are you looking at?"), C("I said it already.")]),
    ).toBe(1);
  });
});

describe("notes for the next reply", () => {
  const notes = (lines: TrackedLine[], locale = "en", pending: string | null = null) =>
    trackerNotes(trackCall(lines), lines.at(-1)!.text, locale, pending).join("\n");

  it("says when an answer to the budget is not an amount", () => {
    const n = notes([A("What is your tentative budget?"), C("Once a year.")]);
    expect(n).toContain("not an amount");
    expect(n).toContain("lakhs or crores");
  });

  it("asks to check a number heard without its unit", () => {
    expect(notes([A("What is your budget?"), C("We may go up to 2.5 floor.")])).toContain(
      "2.5 crore, right?",
    );
  });

  it("leaves a clear answer, a vague one and a question back alone", () => {
    expect(notes([A("What is your budget?"), C("Around 80 lakh.")])).not.toContain("misheard");
    expect(notes([A("What is your budget?"), C("Not decided yet.")])).toBe(
      "They have already told you: the budget. Asking it again annoys them.",
    );
    expect(notes([A("What is your budget?"), C("Why are you asking?")])).toBe("");
  });

  it("never judges words in a language it cannot read", () => {
    expect(notes([A("Budget ಎಷ್ಟು?"), C("ಗೊತ್ತಿಲ್ಲ")], "kn")).toBe("");
  });
});

describe("guardFacts", () => {
  it("drops an answer to a question they never heard", () => {
    const lines = [
      A("Are you looking for a 2 BHK or 3 BHK?"),
      C("Both of work."),
      A("2 BHK or 3 BHK, both work."),
      cut("2 BHK or 3 BHK, both work. Ready to move, or under construction?"),
      C("Both will work."),
    ];
    const r = guardFacts({ readiness: "EITHER", unitTypes: ["BHK2", "BHK3"] }, lines, "en");
    expect(r.input).toEqual({ unitTypes: ["BHK2", "BHK3"] });
    expect(r.dropped).toEqual(["readiness"]);
  });

  it("drops readiness when the reply was about something else", () => {
    const lines = [
      A("Ready to move, or under construction?"),
      C("I feel there is river water in all that area."),
    ];
    expect(guardFacts({ readiness: "READY_TO_MOVE" }, lines, "en").dropped).toEqual(["readiness"]);
  });

  it("keeps what they did say, asked or not", () => {
    const lines = [
      A("Which area are you looking at?"),
      C("Baner, 2 BHK, ready to move, around 85 lakh, self use."),
    ];
    const input = {
      localities: ["Baner"],
      unitTypes: ["BHK2" as const],
      readiness: "READY_TO_MOVE" as const,
      budgetMaxRupees: 8_500_000,
      purpose: "SELF_USE" as const,
    };
    expect(guardFacts(input, lines, "en")).toEqual({ input, dropped: [] });
  });

  it("drops an amount nobody said", () => {
    const lines = [A("What is your budget?"), C("Once a year.")];
    expect(guardFacts({ budgetMaxRupees: 10_000_000 }, lines, "en").dropped).toEqual([
      "budgetMaxRupees",
    ]);
  });

  it("does not turn flats into plots on one misheard word, but believes a second", () => {
    const lines = [A("2 BHK or 3 BHK?"), C("3 BHK."), C("Any such plots are there?")];
    expect(guardFacts({ unitTypes: ["PLOT"] }, lines, "en").input).toEqual({});
    expect(
      guardFacts({ unitTypes: ["PLOT"] }, [...lines, C("Yes, a plot.")], "en").input.unitTypes,
    ).toEqual(["PLOT"]);
    expect(guardFacts({ unitTypes: ["PLOT"] }, [C("I want a plot.")], "en").dropped).toEqual([]);
  });

  it("passes everything in other languages", () => {
    const input = { readiness: "EITHER" as const, budgetMaxRupees: 5_000_000 };
    expect(guardFacts(input, [C("ಹೌದು")], "kn")).toEqual({ input, dropped: [] });
  });
});

describe("settleBudget", () => {
  const pending = { budgetMaxRupees: 45_000_000 };
  const said = [A("What is your budget?"), C("4.5 crore.")];

  it("saves once they heard it and went on", () => {
    expect(settleBudget(pending, [...said, A("4.5 crore, okay.")], "For my own use.", null)).toBe(
      "SAVE",
    );
  });
  it("drops it when they correct it", () => {
    const lines = [...said, A("4.5 crore, okay.")];
    expect(settleBudget(pending, lines, "No, 1.5 crore.", null)).toBe("DROP");
    expect(settleBudget(pending, lines, "No no, wrong.", null)).toBe("DROP");
  });
  it("waits while they have not heard it", () => {
    expect(settleBudget(pending, [...said, A("Own use or investment?")], "Own use.", null)).toBe(
      "KEEP",
    );
    expect(
      settleBudget(pending, [...said, A("4.5 crore, okay.")], "And parking.", "4.5 crore, okay."),
    ).toBe("KEEP");
  });
});

describe("a call back before an hour they gave (18 Dec: 'before four' booked at 4:00)", () => {
  const at = (t: string) => new Date(`2026-12-19T${t}:00+05:30`);
  it("takes an earlier time and refuses that hour", () => {
    expect(callbackHourProblem("before four o'clock", at("16:00"))).toBe("LATER_THAN_THEY_SAID");
    expect(callbackHourProblem("before 4", at("15:30"))).toBeNull();
    expect(callbackHourProblem("4 baje se pehle", at("15:30"))).toBeNull();
    expect(callbackHourProblem("4 baje se pehle", at("16:30"))).toBe("LATER_THAN_THEY_SAID");
    expect(callbackHourProblem("before 11", at("10:30"))).toBeNull();
  });
  it("leaves other words as they were", () => {
    expect(callbackHourProblem("4 o'clock", at("16:00"))).toBeNull();
    expect(callbackHourProblem("before lunch", at("12:00"))).toBe("NO_HOUR_GIVEN");
  });
});

describe("prompt v25", () => {
  it("turns call tracking on and is much shorter than v24", () => {
    const now = loadVoicePrompts("v25");
    const before = loadVoicePrompts("v24");
    expect(now.callTracking).toBe(true);
    expect(before.callTracking).toBe(false);
    expect(now.system.split(/\s+/).length).toBeLessThan(before.system.split(/\s+/).length * 0.45);
  });
});

describe("Hindi said in English letters (19 Dec, simulated calls)", () => {
  it("reads the amounts", () => {
    expect(amountsIn("Ek point eight crore.").rupees).toEqual([18_000_000]);
    expect(amountsIn("एक पॉइंट आठ करोड़").rupees).toEqual([18_000_000]);
    expect(amountsIn("one point two five crore").rupees).toEqual([12_500_000]);
    expect(amountsIn("budget do crore tak each").rupees).toEqual([20_000_000]);
    expect(amountsIn("dedh crore").rupees).toEqual([15_000_000]);
    expect(amountsIn("saath se sattar lakh").rupees).toEqual([6_000_000, 7_000_000]);
  });
  it("leaves the same words alone elsewhere", () => {
    expect(amountsIn("do you have flats?").rupees).toEqual([]);
    expect(digitizeSpoken("what do you do in char dham")).toBe("what do you do in char dham");
  });
  it("knows what they already told us", () => {
    const s = trackCall([
      A("Kis area mein chahiye?"),
      C("Ek mere liye aur ek beti ke liye, 2 BHK"),
    ]);
    expect(s.asked.location).toBe(1);
    expect(
      trackerNotes(
        trackCall([A("Self use ya investment?"), C("mere liye")]),
        "mere liye",
        "hi",
        null,
      ).join(" "),
    ).toContain("own use or investment");
  });
});

describe("madeUpAnswer (19 Dec: 'yes, the water is good')", () => {
  const ask = "suniye pehle ye bataiye, wahan river water supply hai na?";
  it("refuses a yes nobody gave it", () => {
    expect(madeUpAnswer("हाँ, पानी और बाकी सारी चीज़ें अच्छी हैं, बाकी टीम बता देगी।", ask)).not.toBeNull();
    expect(madeUpAnswer("पानी की बात बिल्कुल सही है, सर।", ask)).not.toBeNull();
    expect(madeUpAnswer("Yes, river water is available there.", ask)).not.toBeNull();
  });
  it("lets an honest answer and other talk through", () => {
    expect(madeUpAnswer("पानी के बारे में मुझे पता नहीं, टीम आपको बता देगी।", ask)).toBeNull();
    expect(madeUpAnswer("I'm not sure about the water, the team will tell you.", ask)).toBeNull();
    expect(
      madeUpAnswer("Yes, good question, our team will confirm the water supply.", ask),
    ).toBeNull();
    expect(madeUpAnswer("Good water matters, I'll note it.", "I need good water.")).toBeNull();
    expect(madeUpAnswer("Baner is noted.", ask)).toBeNull();
  });
});

describe("the after-call record", () => {
  const rec = {
    summary: "Wants a flat.",
    outcome: "QUALIFIED" as const,
    nextStep: null,
    requirement: { budgetMaxRupees: 45_000_000 },
  };
  const said = [A("What is your budget?"), C("4.5 crore.")];
  it("leaves out a budget they never confirmed and tells the team", () => {
    const r = onlyWhatWasSaid(rec, said, "en");
    expect(r.requirement.budgetMaxRupees).toBeUndefined();
    expect(r.summary).toContain("not confirmed");
    const fixed = [...said, A("4.5 crore, okay."), C("No, 1.5 crore.")];
    expect(onlyWhatWasSaid(rec, fixed, "en").requirement.budgetMaxRupees).toBeUndefined();
  });
  it("keeps one they heard back", () => {
    const r = onlyWhatWasSaid(rec, [...said, A("4.5 crore, okay. Own use?"), C("Own use.")], "en");
    expect(r.requirement.budgetMaxRupees).toBe(45_000_000);
    expect(r.summary).toBe("Wants a flat.");
  });
});
