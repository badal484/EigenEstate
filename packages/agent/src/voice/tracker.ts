import type { CallFactsInput } from "../tools/crm.ts";
import { digitizeSpoken } from "./index.ts";

/**
 * What really happened on a call so far, worked out by code from its transcript lines (ADR
 * 0096): which questions the caller heard, which they answered, and what may be saved.
 *
 * Two calls on 18 December showed what a longer rule book cannot fix: the same question again
 * and again, "both will work" (2 or 3 BHK) saved as the answer to a question the caller never
 * heard, and a misheard budget ("once a year" for "one CR") taken as an answer. The model keeps
 * the conversation; this keeps count. Everything here is a pure function of the transcript, so
 * a call can be checked again later. Words it cannot judge (another language, an unusual
 * answer) never block anything.
 */

export type Topic =
  "location" | "bhk" | "readiness" | "budget" | "purpose" | "plotSize" | "options" | "callTime";

/** A question is asked again at most once: twice heard is enough. */
export const MAX_ASKS = 2;

export interface TrackedLine {
  speaker: string;
  text: string;
}

const TOPIC_WORDS: Record<Topic, string> = {
  location: "the area",
  bhk: "the configuration (BHK)",
  readiness: "ready to move or under construction",
  budget: "the budget",
  purpose: "own use or investment",
  plotSize: "the plot size",
  options: "options on WhatsApp",
  callTime: "a time for the team's call",
};

/** Most specific first: "options on WhatsApp for your budget?" is about the options. */
const QUESTION: Array<[Topic, RegExp]> = [
  ["options", /whats\s?app|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप/i],
  [
    "callTime",
    /\b(when|what time|which time|what day|which day)\b.*\b(call|free|speak|talk|reach)\b|\bwhat time\b|\bwhen are you free\b|(कब|कितने बजे|किस समय|टाइम|time|\bkab\b|kitne baje|kis (time|samay)).*(call|कॉल|free|फ्री|बात|baat)|कितने बजे|kitne baje/i,
  ],
  ["plotSize", /plot size|size of (the )?plot|\b\d\d by \d\d\b|प्लॉट (का )?(size|साइज़)/i],
  ["budget", /budget|बजट|go up to|maximum कितना|कितने तक/i],
  [
    "purpose",
    /investment|own use|self[- ]use|yourself to live|rehne ke liye|khud ke liye|निवेश|खुद के लिए|रहने के लिए/i,
  ],
  ["readiness", /ready to move|under[- ]construction|अंडर कंस्ट्रक्शन|रेडी टू मूव/i],
  ["bhk", /\bbhk\b|bedroom|configuration|बीएचके/i],
  [
    "location",
    /\b(which|what|preferred)\b.*\b(area|areas|location|locality|city|side|part)\b|where .*(looking|prefer)|(किस|कौन ?से|कौन ?सी|कहाँ|कहां|\b(kis|kaun ?s[aei]|kahan|kahaan)\b).*(area|एरिया|location|locality|city|शहर|तरफ|में|\bmein?\b)/i,
  ],
];

/** Which thing a spoken question asks for; null when it is not one of ours (or not a question). */
export function questionTopic(text: string): Topic | null {
  const questions = text
    .split(/(?<=[?.!।])\s+/u)
    .map((s) => s.trim())
    .filter((s) => /\?["')\]]*$/.test(s));
  for (const q of questions.reverse()) {
    const hit = QUESTION.find(([, p]) => p.test(q));
    if (hit) return hit[0];
  }
  return null;
}

const CRORE = /^(crores?|cr|c\.?r\.?|करोड़|करोड|karod|karor)$/iu;
const LAKH = /^(lakhs?|lacs?|लाख)$/iu;

export interface SaidAmounts {
  /** Amounts said with their unit, in rupees. */
  rupees: number[];
  /** Numbers said without one ("100", "2.5 floor"): not clear enough to save alone. */
  bare: number[];
}

/** Money amounts in spoken words: "4.5 crore", "four point five cr", "70-80 lakh". */
export function amountsIn(text: string): SaidAmounts {
  const halves = text
    .replace(/(\d)[,](?=\d)/g, "$1")
    .replace(/डेढ़|डेढ़|\b(dedh|dhedh|deadh)\b/giu, "1.5")
    .replace(/ढाई|\b(dhai|dhaai)\b/giu, "2.5");
  const plain = digitizeSpoken(halves).replace(/(\d+)\s+point\s+(\d+)/gi, "$1.$2");
  const tokens = plain.match(/\d+(?:\.\d+)?|[\p{L}\p{M}]+(?:\.[\p{L}]\.?)?|[-–]/gu) ?? [];
  const rupees: number[] = [];
  let bare: number[] = [];
  const loose: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (/^\d/.test(t)) {
      const n = Number(t);
      if (n >= 100_000) rupees.push(n);
      else bare.push(n);
      continue;
    }
    const unit = CRORE.test(t) ? 1e7 : LAKH.test(t) ? 1e5 : 0;
    if (unit) {
      // "70 to 80 lakh": the unit belongs to both numbers.
      rupees.push(...bare.map((n) => Math.round(n * unit)));
      bare = [];
    } else if (!/^(to|or|and|se|से|या|[-–])$/i.test(t)) {
      loose.push(...bare);
      bare = [];
    }
  }
  loose.push(...bare);
  return { rupees, bare: loose };
}

const VAGUE =
  /\b(not (sure|decided|fixed)|no idea|don'?t know|depends?|flexible|any(thing)?|open|later|no (fixed )?(budget|limit|plan))\b|पता नहीं|सोचा नहीं|तय नहीं|कुछ भी/i;
const READY =
  /\bready|\bmove\b|construction|\bnew launch|\blaunch|possession|\bboth\b|\beither\b|\bany(thing)?\b|\bdono\b|koi bhi|chalega|tai?yaa?r|तैयार|रेडी|कंस्ट्रक्शन|दोनों|कोई भी|चलेगा/i;
const PURPOSE =
  /\bself\b|\bown\b|invest|\blive\b|\bliving\b|\bstay|\brent|resale|family|daughter|\bson\b|parents|\bfor (me|us|myself|ourselves)\b|\b(mere|apne|hamare|khud ke) (liye|use)|\brehn[ae]|\bbet[aie]\b|parivaar|खुद|अपने|रहने|निवेश|परिवार/i;
const BHK =
  /\bbhk\b|\bb\s?h\s?k\b|bedroom|\b(one|two|three|four|five|[1-5](\.5)?)\b|\bboth\b|\beither\b|\bany\b|\b(do|teen|char|chaar|dono)\b|studio|villa|plot|बीएचके|दो|तीन|चार|दोनों/i;

const FITS: Partial<Record<Topic, (text: string) => boolean>> = {
  budget: (t) => amountsIn(t).rupees.length > 0 || VAGUE.test(t),
  readiness: (t) => READY.test(t) || VAGUE.test(t),
  purpose: (t) => PURPOSE.test(t) || VAGUE.test(t),
  bhk: (t) => BHK.test(t) || VAGUE.test(t),
};

const ASKS_BACK =
  /\?\s*$|\b(sorry|pardon|what|who|why|which|repeat|again|didn'?t (get|hear|catch|understand))\b|\b(kya|kaun|kyun|phir se|dobara)\b|क्या|कौन|क्यों|फिर से/i;

/** They will come back themselves: no time for a call is needed (18 Dec: asked five times). */
const THEY_WILL_CALL =
  /\b(we|i)('| wi)?ll\b.{0,25}\b(come|get|revert|call|contact|let)\b.{0,12}\b(back|you)\b|\b(i|we) will (call|contact|inform|revert)\b|\blet (me|us) (first )?(go through|see|check|look|think|discuss)\b|\bgo through (it|them|that)\b|मैं (खुद )?(call|कॉल|बता|फोन|फ़ोन)|\b(main|hum|khud)\b.{0,30}\b(call|bata|phone) (kar|dunga|doonga|dungi|denge|karenge)|wapas (aate|aata|aati|aayenge|aaunga|aaungi)|(dekh|soch) ?kar bata|देखकर बता|सोचकर बता|देख लेते|सोच कर/i;

export interface CallState {
  /** How often the caller heard each question. */
  asked: Partial<Record<Topic, number>>;
  /** Things the caller's words answered. */
  answered: Set<Topic>;
  /** They said they will come back themselves. */
  theyWillCall: boolean;
  /** The last question the caller heard, with its topic if it is one of ours. */
  lastHeard: { topic: Topic | null; text: string } | null;
  /** Topic of a question in the last reply that was cut off before they heard it. */
  missed: Topic | null;
  /** Caller lines with the question each one answered. */
  replies: Array<{ text: string; topic: Topic | null }>;
}

const NOT_HEARD = /Not heard: "([\s\S]*)"\s*$/;
const squash = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

/** Takes the part the caller never heard off the end of the advisor's lines. */
function withoutMissed(lines: string[], missed: string): { heard: string[]; missed: string } {
  let left = squash(missed);
  const heard = [...lines];
  while (left && heard.length) {
    const last = squash(heard[heard.length - 1]!);
    if (!last || left.endsWith(last)) {
      heard.pop();
      left = left.slice(0, Math.max(0, left.length - last.length)).trim();
      continue;
    }
    // Cut inside this sentence: a question without its end was not asked.
    heard.pop();
    break;
  }
  return { heard, missed };
}

/**
 * The state of the call from its lines so far. `unheard`: what the caller talked over just
 * before their newest words, when that is not a line of the transcript yet.
 */
export function trackCall(lines: TrackedLine[], unheard?: string | null): CallState {
  const state: CallState = {
    asked: {},
    answered: new Set(),
    theyWillCall: false,
    lastHeard: null,
    missed: null,
    replies: [],
  };
  let said: string[] = [];
  let missedText = "";
  const settle = () => {
    const { heard, missed } = missedText
      ? withoutMissed(said, missedText)
      : { heard: said, missed: "" };
    state.missed = missed ? questionTopic(missed) : null;
    const question = [...heard].reverse().find((t) => /\?["')\]]*$/.test(t.trim()));
    if (question && !/still there/i.test(question)) {
      const topic = questionTopic(question);
      if (topic) state.asked[topic] = (state.asked[topic] ?? 0) + 1;
      state.lastHeard = { topic, text: question };
    }
    said = [];
    missedText = "";
  };
  const lastCaller = lines.findLastIndex((l) => l.speaker === "CALLER");
  lines.forEach((line, i) => {
    if (line.speaker === "AGENT") said.push(line.text);
    else if (line.speaker === "SYSTEM") {
      const m = NOT_HEARD.exec(line.text);
      if (m) missedText = m[1]!;
    } else if (line.speaker === "CALLER") {
      if (i === lastCaller && unheard && !missedText) missedText = unheard;
      settle();
      const topic = state.lastHeard?.topic ?? null;
      state.replies.push({ text: line.text, topic });
      if (THEY_WILL_CALL.test(line.text)) state.theyWillCall = true;
      if (topic && !ASKS_BACK.test(line.text)) {
        const fits = FITS[topic];
        if (fits ? fits(line.text) : line.text.trim().split(/\s+/).length > 0) {
          state.answered.add(topic);
        }
      }
      // Said without being asked: an amount or a BHK is an answer wherever it comes.
      if (amountsIn(line.text).rupees.length) state.answered.add("budget");
      if (/\bbhk\b|bedroom|बीएचके/i.test(line.text)) state.answered.add("bhk");
    }
  });
  // Lines after the caller's newest words: the reply being spoken now is not "asked" yet.
  return state;
}

/** Words that answer a question in part: "tomorrow morning" (which hour?), "Bengaluru" (where?). */
const PART_ANSWER: Partial<Record<Topic, RegExp>> = {
  callTime:
    /\b(today|tomorrow|tonight|morning|afternoon|evening|night|noon|weekend|next week|(mon|tues|wednes|thurs|fri|satur|sun)day|(in|after) \w+ (minutes?|hours?|days?)|(around )?(this|same) time|aaj|kal|parso|subah|dopahar|shaa?m|raat|(som|mangal|budh|guru|shukra|shani|ravi)vaa?r)\b|आज|कल|परसों|सुबह|दोपहर|शाम|रात|(सोम|मंगल|बुध|गुरु|शुक्र|शनि|रवि)वार/giu,
  location:
    /\b(bengaluru|bangalore|mumbai|pune|delhi|noida|gurgaon|gurugram|hyderabad|chennai|kolkata|ahmedabad|vadodara|baroda|dubai|(north|south|east|west)(?= (bengaluru|bangalore|side|delhi|mumbai)))\b|बेंगलुरु|बैंगलोर|मुंबई|पुणे|दिल्ली|हैदराबाद|चेन्नई/giu,
};
const REFUSES = /\b(no|not|don'?t|never|nahi|nahin|mat)\b|नहीं|मत(?![\p{L}\p{M}])/iu;

const partAnswers = (topic: Topic, text: string): string[] =>
  PART_ANSWER[topic] ? [...text.matchAll(PART_ANSWER[topic])].map((m) => m[0].toLowerCase()) : [];

/**
 * Their newest words answered part of it with something new, so asking for the rest is a fair
 * question, not a repeat ("Tomorrow morning." "What time in the morning?"; real calls, 11 to 14
 * Dec). The same words again open nothing, so this ends by itself.
 */
function answeredInPart(topic: Topic, state: CallState, text: string): boolean {
  if (REFUSES.test(text) || THEY_WILL_CALL.test(text)) return false;
  const earlier = state.replies.map((r) => r.text);
  if (earlier.at(-1) === text) earlier.pop();
  const known = new Set(earlier.flatMap((t) => partAnswers(topic, t)));
  return partAnswers(topic, text).some((w) => !known.has(w));
}

/**
 * Topics that must not be asked again, with why (in words for the model). `text`: the caller's
 * newest words.
 */
export function closedTopics(state: CallState, text?: string | null): Map<Topic, string> {
  const out = new Map<Topic, string>();
  for (const [topic, n] of Object.entries(state.asked) as Array<[Topic, number]>) {
    if (n >= MAX_ASKS) out.set(topic, `already asked ${n} times`);
  }
  if (state.theyWillCall) out.set("callTime", "they said they will come back to you themselves");
  if (text)
    for (const topic of [...out.keys()]) if (answeredInPart(topic, state, text)) out.delete(topic);
  return out;
}

/** The reason a sentence may not be said: it asks again what was already asked twice. */
export function repeatedQuestion(
  sentence: string,
  lines: TrackedLine[],
  callerText: string | null,
): string | null {
  const topic = questionTopic(sentence);
  if (!topic) return null;
  const why = closedTopics(trackCall(lines), callerText).get(topic);
  if (!why) return null;
  // They brought it up themselves just now ("call me", "my budget"): asking is right.
  if (
    callerText &&
    topic === "callTime" &&
    /\bcall (me|back)\b|callback|कॉल करो|फोन करना/i.test(callerText)
  )
    return null;
  return `another question about ${TOPIC_WORDS[topic]} (${why}; leave it, answer what they said and go on or end warmly)`;
}

/** Things about a home or its surroundings a caller asks about; only a tool can know them. */
const ABOUT_HOME =
  /\b(water|pa+ni|river|borewell|parking|lifts?|power|electricity|schools?|hospitals?|metro|station|traffic|gym|pool|garden|security|clubhouse|balcony|vaa?stu|rera|possession|loan)\b|पानी|पार्किंग|लिफ्ट|लिफ़्ट|बिजली|स्कूल|अस्पताल|मेट्रो|ट्रैफिक|जिम|सिक्योरिटी|गार्डन|बालकनी|वास्तु|लोन/iu;
const ASKS =
  /\?|\b(hai na|hain na|right|kya|kaisa|kaisi|is there|are there|do you have|does it|pehle (ye |yeh )?bata)|क्या|है ना|है न|कैसा|कैसी/iu;

/** "The river water comes there, right?": asked about the home itself. */
export function asksAboutProperty(text: string): boolean {
  return ABOUT_HOME.test(text) && ASKS.test(text);
}

const AFFIRMS =
  /^\W*(yes|yeah|of course|absolutely|haan|ji haan|bilkul)(?![\p{L}\p{M}])|^\W*(हाँ|हां|जी हाँ|जी हां|बिल्कुल|बिलकुल)(?![\p{L}\p{M}])|\b(is|are) (very |really |quite )?(good|great|fine|available|there)\b|\b(acch?[aeih]+|badh?iya|sahi|available) (hai|hain)\b|(अच्छ[ाीे]|सही|बढ़िया|बढ़िया|ठीक|उपलब्ध|available|मिलता|मिलती|मिल जाएगा|आता|आती)\s*(है|हैं)/iu;
const LEAVES_TO_TEAM = /\b(team|sure|know|confirm|check)\b|टीम|पता/iu;
const PRAISES =
  /\b(is|are) (very |really |quite )?(good|great|fine|available|there)\b|\b(acch?[aeih]+|badh?iya|sahi|available) (hai|hain)\b|(अच्छ[ाीे]|सही|बढ़िया|बढ़िया|ठीक|उपलब्ध|available|मिलता|मिलती|आता|आती)\s*(है|हैं)/iu;

/**
 * "Yes, the water there is good" when nobody told the advisor so (19 Dec, simulated call): an
 * answer about the home that no tool gave. Returns why it may not be said.
 */
export function madeUpAnswer(sentence: string, callerText: string | null): string | null {
  if (!callerText || !asksAboutProperty(callerText)) return null;
  if (/\?["')\]]*\s*$/.test(sentence) || !ABOUT_HOME.test(sentence)) return null;
  const claims =
    PRAISES.test(sentence) || (AFFIRMS.test(sentence) && !LEAVES_TO_TEAM.test(sentence));
  return claims
    ? "an answer about the property that no tool gave (say honestly that you don't know it and the team will tell them)"
    : null;
}

const ENGLISH_OR_HINDI = new Set(["en", "hi"]);

/** Notes for the model's next reply: facts about the call, not rules of conversation. */
export function trackerNotes(
  state: CallState,
  text: string,
  locale: string,
  pendingBudget: string | null,
): string[] {
  const notes: string[] = [];
  const heard = state.lastHeard;
  if (state.missed && state.missed !== heard?.topic) {
    notes.push(
      `They never heard your question about ${TOPIC_WORDS[state.missed]}: their words do not answer it, so save nothing about it.`,
    );
  }
  const fits = heard?.topic ? FITS[heard.topic] : undefined;
  if (
    heard?.topic &&
    fits &&
    ENGLISH_OR_HINDI.has(locale) &&
    !ASKS_BACK.test(text) &&
    !fits(text)
  ) {
    const bare = heard.topic === "budget" ? amountsIn(text).bare : [];
    notes.push(
      heard.topic === "budget"
        ? bare.length
          ? `They were asked the budget and a number was heard without its unit (${bare.join(", ")}): probably "crore" or "lakh" was misheard. Check it: "${bare[0]} crore, right?" or lakh, whichever fits.`
          : `They were asked the budget, but these words are not an amount: it was probably misheard ("one CR" can sound like "once a year"). Never repeat the words back as if they made sense. Unless they are clearly talking about something else, say sorry and ask how much that was, in lakhs or crores.`
        : `These words do not answer what you asked (${TOPIC_WORDS[heard.topic]}). Respond to what they did say; save nothing about it.`,
    );
  }
  const said = amountsIn(text).rupees;
  if (said.length) {
    notes.push("They said an amount: say it back in your reply, so they can correct it.");
  } else if (pendingBudget) {
    notes.push(
      `The budget ${pendingBudget} is not saved yet: they have not heard it back. Say it in your reply.`,
    );
  }
  const told = (["bhk", "readiness", "budget", "purpose"] as const).filter((t) =>
    state.answered.has(t),
  );
  if (told.length) {
    notes.push(
      `They have already told you: ${told.map((t) => TOPIC_WORDS[t]).join(", ")}. Asking it again annoys them.`,
    );
  }
  if (asksAboutProperty(text)) {
    notes.push(
      "They asked about the property and you do not know the answer unless a tool gave it: say so honestly in a few words, the team will tell them. Never yes, never that it is good.",
    );
  }
  const closed = closedTopics(state, text);
  if (closed.size) {
    notes.push(
      `Do not ask again: ${[...closed].map(([t, why]) => `${TOPIC_WORDS[t]} (${why})`).join("; ")}.`,
    );
  }
  if (state.theyWillCall && THEY_WILL_CALL.test(text)) {
    notes.push("They want to look first and come back to you: agree warmly and let them go.");
  }
  return notes;
}

/**
 * Takes out what the model wants to save but the caller never said: an answer to a question
 * they never heard, an amount nobody said, a "plot" heard once from someone buying flats.
 * Only English and Hindi calls are judged; other languages pass.
 */
export function guardFacts<T extends CallFactsInput>(
  input: T,
  lines: TrackedLine[],
  locale: string,
): { input: T; dropped: string[] } {
  const out = { ...input };
  const dropped: string[] = [];
  if (!ENGLISH_OR_HINDI.has(locale)) return { input: out, dropped };
  const state = trackCall(lines);
  const callerLines = state.replies.map((r) => r.text);
  const drop = (field: keyof CallFactsInput) => {
    delete out[field];
    dropped.push(field);
  };

  // "Both" or "any" answers only the question they heard; naming it counts wherever it is said.
  const answersReadiness = state.replies.some(
    (r) =>
      /\bready|construction|\blaunch|possession|तैयार|रेडी|कंस्ट्रक्शन/i.test(r.text) ||
      (r.topic === "readiness" && READY.test(r.text)) ||
      (r.topic === "readiness" &&
        /^\W*(yes|yeah|haan|हाँ|हां|जी)\b/i.test(r.text) &&
        r.text.split(/\s+/).length <= 3),
  );
  if (out.readiness && !answersReadiness) drop("readiness");
  if (out.purpose && !state.replies.some((r) => PURPOSE.test(r.text) || r.topic === "purpose")) {
    drop("purpose");
  }

  // Amounts must have been said on the call (by the caller, or by the advisor and agreed to).
  const amounts = lines.filter((l) => l.speaker !== "SYSTEM").map((l) => amountsIn(l.text));
  const rupees = amounts.flatMap((a) => a.rupees);
  const bare = amounts.flatMap((a) => a.bare);
  const wasSaid = (v: number) =>
    rupees.some((r) => Math.abs(r - v) <= v * 0.01) ||
    bare.some((n) => [1e5, 1e7].some((u) => Math.abs(n * u - v) <= v * 0.01));
  for (const f of ["budgetMinRupees", "budgetMaxRupees"] as const) {
    if (out[f] !== undefined && !wasSaid(out[f])) drop(f);
  }

  if (out.unitTypes?.includes("PLOT")) {
    const flats = callerLines.some((t) => /\bbhk\b|bedroom|\bflats?\b|apartment/i.test(t));
    const plots = callerLines.filter((t) => /\bplots?\b|\bsites?\b|\bland\b|प्लॉट/i.test(t)).length;
    if (flats && plots < 2) {
      out.unitTypes = out.unitTypes.filter((u) => u !== "PLOT");
      dropped.push("unitTypes.PLOT");
      if (!out.unitTypes.length) delete out.unitTypes;
    }
  }
  return { input: out, dropped };
}

/** A budget waiting to be heard back by the caller before it is saved. */
export interface PendingBudget {
  budgetMinRupees?: number;
  budgetMaxRupees?: number;
}

const NOT_RIGHT =
  /^\W*(no|nope|not|wrong|nahi|nahin|नहीं|गलत)\b|\b(wrong|not that|i said|i told)\b|गलत/i;

/**
 * What to do with a waiting budget when the caller speaks again: SAVE once they have heard it
 * back and did not object, DROP when they correct it, KEEP when it was not said back yet.
 */
export function settleBudget(
  pending: PendingBudget,
  lines: TrackedLine[],
  text: string,
  unheard: string | null,
): "SAVE" | "DROP" | "KEEP" {
  const values = [pending.budgetMinRupees, pending.budgetMaxRupees].filter(
    (v): v is number => v !== undefined,
  );
  const same = (a: number) => values.some((v) => Math.abs(a - v) <= v * 0.01);
  const now = amountsIn(text).rupees;
  if (now.length && !now.some(same)) return "DROP";
  const before = lines.findLastIndex((l) => l.speaker === "CALLER");
  const since = lines
    .slice(before + 1)
    .filter((l) => l.speaker === "AGENT")
    .map((l) => l.text);
  const heard = unheard ? withoutMissed(since, unheard).heard : since;
  const saidBack = heard.some((t) => amountsIn(t).rupees.some(same));
  if (!saidBack) return now.some(same) ? "SAVE" : "KEEP"; // said twice by them: sure enough
  return NOT_RIGHT.test(text) && !now.some(same) ? "DROP" : "SAVE";
}

/** How many questions were asked more often than they should be (for the call's score). */
export function extraAsks(lines: TrackedLine[]): number {
  return Object.values(trackCall(lines).asked).reduce((n, a) => n + Math.max(0, a - MAX_ASKS), 0);
}

/**
 * Whether the caller confirmed a budget on this call: they heard it back and did not object, or
 * said it twice. For the after-call record, which reads the whole call at once.
 */
export function budgetConfirmed(budget: PendingBudget, lines: TrackedLine[]): boolean {
  const values = [budget.budgetMinRupees, budget.budgetMaxRupees].filter(
    (v): v is number => v !== undefined,
  );
  let said = false;
  let confirmed = false;
  lines.forEach((line, i) => {
    if (line.speaker !== "CALLER") return;
    const now = amountsIn(line.text).rupees;
    if (said) {
      const before = lines.slice(0, i);
      const previous = before.findLastIndex((l) => l.speaker === "CALLER");
      const missed = before
        .slice(previous + 1)
        .map((l) => (l.speaker === "SYSTEM" ? NOT_HEARD.exec(l.text)?.[1] : undefined))
        .find((m) => m !== undefined);
      const verdict = settleBudget(budget, before, line.text, missed ?? null);
      if (verdict !== "KEEP") confirmed = verdict === "SAVE";
    }
    said ||= now.some((a) => values.some((v) => Math.abs(a - v) <= v * 0.01));
  });
  return confirmed;
}
