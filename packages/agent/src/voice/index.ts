import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  isSupportedLocale,
  type Locale,
  type TransferTarget,
  type WorkingHours,
} from "@eigen/shared";
import { buildFacts, checkGrounding, type GroundingReport } from "../guardrails/grounding.ts";
import { maskForModel, maskOutgoing, newVault, type SensitiveKind } from "../guardrails/mask.ts";
import { forbiddenInReply } from "../guardrails/safety.ts";
import { detectLanguage, type DetectedLanguage } from "../guardrails/language.ts";
import { CURRENT_PROMPT_VERSION, loadPrompts, promptsRoot } from "../prompt/prompts.ts";
import type { ToolSpec } from "../model/types.ts";
import { toolSpecs } from "../tools/index.ts";

/**
 * Voice (Prompt 6): what the Python voice agent needs from the advisor, defined once here so
 * the rules are the same as chat. The agent turns speech into text and back; prompts, phrases,
 * tools, the grounding check, masking and redaction all come from this package.
 */

export const VOICE_PHRASE_KEYS = [
  "opening",
  "openingNoRecording",
  "silencePrompt",
  "silenceGoodbye",
  "maxLengthWarning",
  "maxLengthGoodbye",
  "recordingStopped",
  "transferring",
  "transferFailed",
  "outsideHours",
  "callbackNoted",
  "dontCallConfirm",
  "sensitiveStop",
  "fallback",
  "apology",
  "goodbye",
  // v11+: nobody can take a call now, the team will call back (earlier versions lack it).
  "teamCallsBack",
  // v13+: brief introduction to a call-screening assistant before holding quietly.
  "screenerIntro",
  // v14+: a short polite goodbye when the caller is abusive; the call then ends.
  "abuseGoodbye",
  // v15+: the caller spoke but no words came through: "Yes, I'm here" (and the last question
  // again), then "not clear, please say it again".
  "notHeard",
  "notHeardAgain",
  // v20+: unsure of the caller's language, ask once: "Would you like to talk in Hindi?" (in
  // Hindi), then "Or shall we continue in English?" (in English). Empty in earlier versions.
  "languageOffer",
  "languageStay",
  // v26+: the transfer lines name the person ({{target}}); empty in earlier versions (ADR 0098):
  // "let me see if Radhe is free", "it's ringing", then busy, no answer or the line failed.
  "transferringTo",
  "transferRinging",
  "transferBusyTo",
  "transferNoAnswerTo",
  "transferFailedTo",
] as const;
export type VoicePhraseKey = (typeof VOICE_PHRASE_KEYS)[number];
/** Pieces of the outgoing lead-call opening (v4+, English and Hindi; others use "opening"). */
export const LEAD_PHRASE_KEYS = [
  "leadHello",
  "leadHelloNoName",
  "leadRecording",
  "leadProject",
  "leadRequirement",
  "leadGeneric",
  "leadWhere",
  "leadAskSame",
  "leadAskWhat",
  "leadWho",
] as const;
/** Lead pieces a version may add (v5: "is this a good time to talk?", ADR 0076; v17: "a
 * property in <city>" when nothing else is known; v18: the shorter line once the caller has
 * confirmed their name; v25: the second opening of the half-and-half test, ADR 0097). */
const OPTIONAL_LEAD_KEYS = [
  "leadAskTime",
  "leadGenericCity",
  "leadHelloConfirmed",
  "leadConfirmedCity",
  "leadTestCity",
  "leadTestAsk",
] as const;
export type LeadPhraseKey = (typeof LEAD_PHRASE_KEYS)[number] | (typeof OPTIONAL_LEAD_KEYS)[number];
export type VoicePhrases = Record<VoicePhraseKey, string>;

export interface VoicePromptSet {
  /** e.g. "v1@3fa2c1d0" (chat files plus the voice files). */
  id: string;
  /** v7+: voice-system.md; earlier: safety rules (system.md) then speech rules (voice.md). */
  system: string;
  /** What fills {{propertyRule}}: talking about homes allowed (on) or not (off). */
  propertyRule: { on: string; off: string };
  persona: string;
  context: string;
  correction: string;
  afterCall: string;
  phrases: Record<string, VoicePhrases>;
  /** Lead-call opening pieces, only for languages that have all of them. */
  leadPhrases: Record<string, Record<LeadPhraseKey, string>>;
  fillers: Record<string, string[]>;
  /** "complete" or "needs-review" per language (phrases). */
  review: Record<string, string>;
  /** Why an outgoing campaign or journey call is made: the frame and one block per goal. */
  campaignFrame: string;
  campaignGoals: Record<string, string>;
  /** v25+: code keeps count of questions and answers (tracker.ts, ADR 0096). */
  callTracking: boolean;
  /** v26+: honest handovers: who can join live is told, the model speaks them (ADR 0098). */
  honestHandover: boolean;
}

const cache = new Map<string, VoicePromptSet>();

export function loadVoicePrompts(version = CURRENT_PROMPT_VERSION): VoicePromptSet {
  const hit = cache.get(version);
  if (hit) return hit;
  const chat = loadPrompts(version);
  const dir = path.join(promptsRoot(), version);
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as {
    files: {
      voice: string;
      afterCall: string;
      voiceSystem?: string;
      voiceProperties?: string;
      voiceQualify?: string;
    };
    voiceDir: string;
    campaignGoalsDir?: string;
    callTracking?: boolean;
    honestHandover?: boolean;
  };
  const read = (f: string) => readFileSync(path.join(dir, f), "utf8");
  const voice = read(manifest.files.voice);
  const afterCall = read(manifest.files.afterCall);
  const phrases: Record<string, VoicePhrases> = {};
  const leadPhrases: Record<string, Record<LeadPhraseKey, string>> = {};
  const fillers: Record<string, string[]> = {};
  const review: Record<string, string> = {};
  for (const f of readdirSync(path.join(dir, manifest.voiceDir, "phrases")).sort()) {
    if (!f.endsWith(".json")) continue;
    const locale = f.slice(0, -5);
    const data = JSON.parse(read(path.join(manifest.voiceDir, "phrases", f))) as Record<
      string,
      string
    >;
    review[locale] = data.review ?? "needs-review";
    phrases[locale] = Object.fromEntries(
      VOICE_PHRASE_KEYS.map((k) => [k, data[k] ?? ""]),
    ) as VoicePhrases;
    if (LEAD_PHRASE_KEYS.every((k) => typeof data[k] === "string" && data[k])) {
      leadPhrases[locale] = Object.fromEntries(
        [...LEAD_PHRASE_KEYS, ...OPTIONAL_LEAD_KEYS].map((k) => [k, data[k] ?? ""]),
      ) as Record<LeadPhraseKey, string>;
    }
  }
  for (const f of readdirSync(path.join(dir, manifest.voiceDir, "fillers")).sort()) {
    if (!f.endsWith(".json")) continue;
    const data = JSON.parse(read(path.join(manifest.voiceDir, "fillers", f))) as {
      fillers: string[];
    };
    fillers[f.slice(0, -5)] = data.fillers;
  }
  let campaignFrame = "";
  const campaignGoals: Record<string, string> = {};
  if (manifest.campaignGoalsDir) {
    for (const f of readdirSync(path.join(dir, manifest.campaignGoalsDir)).sort()) {
      if (!f.endsWith(".md")) continue;
      const text = read(path.join(manifest.campaignGoalsDir, f)).trim();
      if (f === "_frame.md") campaignFrame = text;
      else campaignGoals[f.slice(0, -3)] = text;
    }
  }
  const voiceSystem = manifest.files.voiceSystem ? read(manifest.files.voiceSystem) : undefined;
  const propertyRule = {
    on: manifest.files.voiceProperties ? read(manifest.files.voiceProperties).trim() : "",
    off: manifest.files.voiceQualify ? read(manifest.files.voiceQualify).trim() : "",
  };
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        chat.id,
        voiceSystem,
        propertyRule,
        voice,
        afterCall,
        phrases,
        leadPhrases,
        fillers,
        campaignFrame,
        campaignGoals,
      ]),
    )
    .digest("hex")
    .slice(0, 8);
  const set: VoicePromptSet = {
    id: `${chat.version}@${hash}`,
    // v7+: one compact phone-only prompt; earlier versions: the chat rules plus the phone rules.
    system: voiceSystem ?? `${chat.system}\n\n${voice}`,
    propertyRule,
    persona: chat.persona,
    context: chat.context,
    correction: chat.correction,
    afterCall,
    phrases,
    leadPhrases,
    fillers,
    review,
    campaignFrame,
    campaignGoals,
    callTracking: manifest.callTracking ?? false,
    honestHandover: manifest.honestHandover ?? false,
  };
  cache.set(version, set);
  return set;
}

/** The call's system prompt with the company's choice about talking of homes filled in. */
export function voiceSystemFor(set: VoicePromptSet, propertyTalk: boolean): string {
  return set.system.replaceAll(
    "{{propertyRule}}",
    propertyTalk ? set.propertyRule.on : set.propertyRule.off,
  );
}

/** A call phrase in the caller's language (English when the language has none). */
export function voicePhrase(
  set: VoicePromptSet,
  key: VoicePhraseKey,
  locale: string,
  values: Record<string, string> = {},
): string {
  const text = set.phrases[locale]?.[key] || set.phrases.en![key];
  return text.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => values[k] ?? "");
}

/** What the CRM knows about a lead, for the opening of an outgoing call. */
export interface LeadOpeningFacts {
  /** A real first name, or null (only a phone number, "Unknown"...). */
  firstName: string | null;
  /** A project they showed interest in. */
  project?: string | null;
  /** What they asked for in words ("Baner में 2 BHK", "a 2 BHK in Baner"). */
  lookingFor?: string | null;
  /** Where the enquiry came from, as the team typed it ("MagicBricks", "99acres"). */
  source?: string | null;
  /** SIR or MAAM when the CRM knows it; otherwise "ji" (ADR 0076). */
  formOfAddress?: "SIR" | "MAAM" | null;
  /** The company's one city (advisor setting), said when nothing else is known (v17+). */
  city?: string | null;
}

/** The word after a first name: "sir", "ma'am", or "ji" while it is not known. */
export function honorificFor(formOfAddress: "SIR" | "MAAM" | null | undefined): string {
  return formOfAddress === "SIR" ? "sir" : formOfAddress === "MAAM" ? "ma'am" : "ji";
}

/**
 * The opening of an outgoing lead call, the way a person from the team would start it: hello
 * (by name when known), who is calling, the recording notice when recording, what they enquired
 * about (only what the CRM really holds) and one question. Null when this language has no lead
 * pieces: the normal opening is used then.
 */
export function leadOpening(
  set: VoicePromptSet,
  locale: string,
  names: { name: string; company: string },
  facts: LeadOpeningFacts,
  recording: boolean,
  /** The caller just said yes to "am I speaking with X?": no second hello by name (owner,
   * 11 Dec: "Hi Rahul ji, Ram this side, from PinClick" took too long right after it). */
  confirmed = false,
): string | null {
  const p = set.leadPhrases[locale];
  if (!p) return null;
  const fill = (t: string, v: Record<string, string>) =>
    t.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => v[k] ?? "");
  const where = facts.source ? fill(p.leadWhere, { source: facts.source }) : "";
  const honorific = honorificFor(facts.formOfAddress);
  // v5 (ADR 0076): first "is this a good time to talk?", the way the sales team rings; the
  // requirement questions follow only once they say yes.
  const askTime = p.leadAskTime;
  // v18: name confirmed and only the city known: one flowing sentence, without the pauses of
  // "Hi <name> ji, <advisor> this side, from <company>."
  if (confirmed && !facts.project && !facts.lookingFor && facts.city && p.leadConfirmedCity) {
    const parts = [fill(p.leadConfirmedCity, { ...names, city: facts.city })];
    if (recording) parts.push(p.leadRecording);
    parts.push(askTime || p.leadAskWhat);
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }
  const parts = [
    confirmed && p.leadHelloConfirmed
      ? fill(p.leadHelloConfirmed, names)
      : facts.firstName
        ? fill(p.leadHello, { ...names, firstName: facts.firstName, honorific })
        : fill(p.leadHelloNoName, names),
  ];
  if (recording) parts.push(p.leadRecording);
  if (facts.project) {
    parts.push(fill(p.leadProject, { project: facts.project, where }), askTime || p.leadAskSame);
  } else if (facts.lookingFor) {
    parts.push(
      fill(p.leadRequirement, { lookingFor: facts.lookingFor, where }),
      askTime || p.leadAskSame,
    );
  } else {
    const generic =
      facts.city && p.leadGenericCity
        ? fill(p.leadGenericCity, { city: facts.city })
        : fill(p.leadGeneric, { where });
    parts.push(generic, askTime || p.leadAskWhat);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** The two openings of the half-and-half test (ADR 0097): A is today's, B the new one. */
export type OpeningArm = "A" | "B";

/** The same person always hears the same opening; over many people it is half and half. */
export function openingArm(contactId: string): OpeningArm {
  return createHash("sha256").update(`opening-test-1:${contactId}`).digest()[0]! % 2 ? "B" : "A";
}

/**
 * Opening B, once the caller has confirmed their name: who, which enquiry and "are you still
 * looking?" instead of "is this a good time?". Null when the version or language has no such
 * line or the company's one city is not known; the call is then not part of the test.
 */
export function leadTestOpening(
  set: VoicePromptSet,
  locale: string,
  names: { name: string; company: string },
  facts: LeadOpeningFacts,
  recording: boolean,
): string | null {
  const p = set.leadPhrases[locale];
  if (!p?.leadTestCity || !p.leadTestAsk) return null;
  if (!facts.city || facts.project || facts.lookingFor) return null;
  const values: Record<string, string> = { ...names, city: facts.city };
  const who = p.leadTestCity.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => values[k] ?? "");
  return [who, recording ? p.leadRecording : "", p.leadTestAsk]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The instruction block for an outgoing campaign or journey call: the fixed frame, the goal's
 * versioned text and the company's own context (at most 500 characters), which is marked as
 * information only and stripped of anything that looks like markup or a new section.
 */
export function campaignGoalBlock(
  set: VoicePromptSet,
  goal: string,
  companyContext: string | null,
): string | null {
  const goalText = set.campaignGoals[goal];
  if (!goalText || !set.campaignFrame) return null;
  const context = (companyContext ?? "")
    .replace(/[<>{}#`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return set.campaignFrame
    .replace("{{goal}}", goalText)
    .replace("{{context}}", context ? `"${context}"` : "(none)");
}

/** Tools offered on calls: everything except sending files into the chat. */
/** Tools that talk about specific homes: on a call only when the company allows it. */
export const PROPERTY_TOOLS = new Set([
  "search_properties",
  "get_project_details",
  "get_price_quote",
  "search_knowledge",
  "get_visit_slots",
  "schedule_site_visit",
]);
/** Tools for people who already bought (or have a visit booked). */
export const SERVICE_TOOLS = new Set([
  "verify_customer",
  "get_my_booking_summary",
  "get_my_document_answer",
  "get_next_payment",
  "create_service_request",
  "get_service_request_status",
  "reschedule_site_visit",
  "cancel_site_visit",
]);

/**
 * The tools a call offers the model. Every tool description is sent with every model request,
 * so a lead call carries only what it can use (cost, ADR 0079): taking the requirement,
 * booking the team's call, consent and a hand-over. Homes only when the company allows it;
 * service tools only for an existing buyer or a service call. No options: every voice tool.
 */
export function voiceToolSpecs(opts?: { propertyTalk: boolean; service: boolean }): ToolSpec[] {
  return toolSpecs("VOICE").filter(
    (t) =>
      t.name !== "send_media" &&
      t.name !== "create_enquiry" &&
      (!opts ||
        ((opts.propertyTalk || !PROPERTY_TOOLS.has(t.name)) &&
          (opts.service || !SERVICE_TOOLS.has(t.name)))),
  );
}

// ---------------------------------------------------------------------------------------
// What the caller said: requests the call system acts on itself.
// ---------------------------------------------------------------------------------------

const any = (patterns: RegExp[], text: string) => patterns.some((p) => p.test(text));

/** "Don't call me" in the supported languages (and common Roman spellings). */
const DONT_CALL: RegExp[] = [
  /\b(don'?t|do not|never|stop)\s+(ever\s+)?(call|calling|phone|ring)(ing)?\s+(me|us|this number)\b/i,
  /\bno more (calls|calling)\b/i,
  /\b(remove|take) (me|my number) (from|off) (your|the) (list|calling list)\b/i,
  /\bmujhe\s+(phir\s+se\s+|dobara\s+)?(call|phone)\s+(mat|na)\s+(karo|karna|kijiye|karein)\b/i,
  /\b(call|phone)\s+(mat|na)\s+(karo|karna|kijiye|karein)\b/i,
  /(मुझे\s+)?(दोबारा\s+|फिर\s+से\s+)?(कॉल|फ़ोन|फोन)\s+(मत|न)\s+(करो|करें|करना|कीजिए|कीजिये)/,
  /(मला\s+)?(पुन्हा\s+)?(कॉल|फोन)\s+करू\s+नका/,
  /(મને\s+)?(ફરી\s+)?(કૉલ|ફોન)\s+(ન|ના)\s+કરશો/,
  /(என்னை\s+)?(மீண்டும்\s+)?(அழைக்க|கால்\s+செய்ய)\s+வேண்டாம்/,
  /(నాకు\s+)?(మళ్ళీ\s+)?(కాల్|ఫోన్)\s+చేయ(కండి|వద్దు)/,
  /(ನನಗೆ\s+)?(ಮತ್ತೆ\s+)?(ಕರೆ|ಕಾಲ್)\s+ಮಾಡಬೇಡಿ/,
  /(আমাকে\s+)?(আর\s+)?(ফোন|কল)\s+করবেন\s+না/,
  /(എന്നെ\s+)?(ഇനി\s+)?(വിളിക്കരുത്|വിളിക്കേണ്ട)/,
  /(ਮੈਨੂੰ\s+)?(ਦੁਬਾਰਾ\s+)?(ਕਾਲ|ਫ਼ੋਨ|ਫੋਨ)\s+(ਨਾ|ਨ)\s+ਕਰੋ/,
  /(ମୋତେ\s+)?(ଆଉ\s+)?(କଲ୍|ଫୋନ)\s+କରନ୍ତୁ\s+ନାହିଁ/,
];
export const detectDontCall = (text: string) => any(DONT_CALL, text);

/**
 * An answering machine or a network message instead of a person (outgoing calls). LiveKit's
 * SIP dial-out has no answering-machine detection, so the gateway listens to what "answered":
 * voicemail greetings and operator messages in English and Hindi. The agent then hangs up and
 * says nothing more (no message is ever left; see ADR 0043).
 */
const VOICEMAIL: RegExp[] = [
  /\b(leave|record) (a |your )?(message|voicemail)\b/i,
  /\b(after|at) the (tone|beep)\b/i,
  /\bvoice ?mail\b/i,
  /\b(is |are )?(not available|unavailable) (right now|at the moment|to take your call)\b/i,
  /\b(trying to reach|you'?re calling|you are calling) is (not available|unavailable|busy)\b/i,
  /\b(switched off|not reachable|out of (the )?coverage area|does not exist|is busy on another call)\b/i,
  /\bthe (number|subscriber) you (have )?(dialled|dialed|called)\b/i,
  /(बीप|टोन)\s+के\s+बाद/,
  /(संदेश|मैसेज)\s+(छोड़ें|छोड़िए|रिकॉर्ड\s+करें)/,
  /(जिस\s+नंबर|आप\s+जिस\s+व्यक्ति).{0,30}(उपलब्ध\s+नहीं|बंद\s+है|पहुँच\s+से\s+बाहर|व्यस्त\s+है)/,
  /(स्विच\s+ऑफ|पहुँच\s+से\s+बाहर|कवरेज\s+क्षेत्र\s+से\s+बाहर)/,
];
export const detectVoicemail = (text: string) => any(VOICEMAIL, text);

/**
 * Words only a machine says, checked at any point of an outgoing call (16 Dec: greetings split
 * over several turns, and network messages after a person's "hello", were answered with "Okay,
 * sure." and "I see." because only the first words were checked). A person never says these.
 */
const MACHINE_ANYTIME: RegExp[] = [
  /\b(after|at) the (tone|beep)\b/i,
  /\brecord (a |your )?(message|voicemail)\b/i,
  /\b(please leave|would you like to leave|if you would like to leave) (a |your |an additional )?message\b/i,
  /\bwhen you (have )?finish(ed)? recording\b/i,
  /\bvoice ?mail\b/i,
  /\b(person|subscriber|number) you('re| are)? (trying to reach|calling|have called|dialled|dialed)\b/i,
  /\bi'?ll let (them|him|her) know you called\b/i,
  /\b(press|then press) (hash|pound|the hash key|star)\b/i,
  /(बीप|टोन)\s+के\s+बाद/,
  /(संदेश|मैसेज)\s+(छोड़ें|छोड़िए|रिकॉर्ड\s+करें)/,
];
export const detectMachineAnytime = (text: string) => any(MACHINE_ANYTIME, text);

/**
 * Call-screening assistants on outgoing calls (iPhone Call Screening, Google Pixel Call Screen,
 * Truecaller Assistant, Samsung Bixby Text Call). Narrow enough that a real person asking
 * "who's calling?" or "why are you calling?" never matches.
 *
 * Exact wording sources:
 * - iPhone Call Screening (iOS 26+): "Hi, if you record your name and reason for calling, I'll
 *   see if this person is available." (vmhunter.com, retellai.com)
 * - Google Pixel Call Screen: "Hi, the person you're calling is using a screening service from
 *   Google and will get a transcript of this call. Go ahead and say your name and why you're
 *   calling." (safina.ai)
 * - Truecaller Assistant (EN/HI/Hinglish): "Hi, I'm <name>'s assistant from Truecaller. May I
 *   know who's calling and why?", "नमस्ते, आपने Truecaller के असिस्टेंट को कॉल किया है।",
 *   "मैं [नाम] का असिस्टेंट हूँ। मैं देखता हूँ कि [नाम] उपलब्ध है या नहीं।" (truecaller.com,
 *   newsbytesapp.com)
 * - Samsung Bixby Text Call: "I'm using Bixby text call to convert your voice into text and
 *   respond to you. If you want to continue, say who you are and why you're calling." (samsung.com)
 */
const CALL_SCREENER: RegExp[] = [
  /\btruecaller\b/i,
  /\bbixby\s+text\s+call\b/i,
  /\bscreening\s+service\s+(from\s+)?google\b/i,
  /\bcall\s+screen(ing)?\b/i,
  /\bassistant\s+(from|answering\s+calls?\s+for)\b/i,
  /('s|\bka|\bki)\s+assistant\b/i,
  /\brecord\s+your\s+name\s+and\s+(reason|why)\b/i,
  /\b(say|state)\s+your\s+name\s+and\s+(why\s+you'?re\s+calling|reason)\b/i,
  /\bsee\s+if\s+this\s+person\s+is\s+available\b/i,
  /\bthe\s+person\s+you'?re\s+calling\b/i,
  /\bget\s+a\s+(copy\s+of\s+this\s+conversation|transcript\s+of\s+this\s+call)\b/i,
  /\bconvert\s+your\s+voice\s+into\s+text\b/i,
  /\bplease\s+stay\s+on\s+the\s+line\b/i,
  /\bplease\s+hold.{0,40}(checking|available|take\s+your\s+call|connect)/i,
  /\bchecking\s+if\s+(they|he|she|the\s+person)\s+(are|is|can)\s+(available|take\s+your\s+call)\b/i,
  /\bconnecting\s+you(\s+now)?\b/i,
  /(ट्रूकॉलर|असिस्टेंट).{0,40}(कॉल|कौन|उपलब्ध|कारण|बोल\s+रहा|नाम|देख)/,
  /का\s+असिस्टेंट\s+(हूँ|बोल)/,
  /(कृपया\s+)?(होल्ड\s+करें|लाइन\s+पर\s+रहें).{0,30}(देख|उपलब्ध|कनेक्ट|चेक)/,
  /देखता\s+हूँ\s+कि.{0,30}उपलब्ध/,
  /\b(main|mai)\s+.{1,30}\s+ka\s+assistant\s+(hoon|hun|hu|bol)\b/i,
  /\b(please\s+)?hold.{0,30}(check\s+kar|available|connect)\b/i,
];
export const detectCallScreener = (text: string) => any(CALL_SCREENER, text);

/** Screener lines while holding that mean the person will not pick up (hang up, no message). */
const SCREENER_UNAVAILABLE: RegExp[] = [
  /\b(the\s+person|they|he|she)\s+(is|are|'s|'re)\s+(not\s+available|unavailable|busy(\s+right\s+now)?)\b/i,
  /\bwould\s+you\s+like\s+to\s+leave\s+a\s+message\b/i,
  /\b(leave|record)\s+(a|your)\s+message\b/i,
  /\b(not\s+available|unavailable)\s+(right\s+now|at\s+the\s+moment)\b/i,
  /(उपलब्ध\s+नहीं|व्यस्त\s+हैं|संदेश\s+छोड़ना|मैसेज\s+छोड़ना)/,
  /\b(available\s+nahi|busy\s+hain|message\s+chhodna)\b/i,
];
export const detectScreenerUnavailable = (text: string) => any(SCREENER_UNAVAILABLE, text);

/** The caller does not want the call recorded. */
const NO_RECORDING: RegExp[] = [
  /\b(don'?t|do not|please don'?t|stop)\s+record(ing)?\b/i,
  /\bi (do not|don'?t) (want|agree to) (this call |the call )?(to be )?record(ed|ing)\b/i,
  /\brecord(ing)?\s+(mat|na)\s+(karo|karna|kijiye|karein)\b/i,
  /(रिकॉर्ड|रिकॉर्डिंग)\s+(मत|न)\s+(करो|करें|कीजिए)/,
  /(रेकॉर्ड|रेकॉर्डिंग)\s+करू\s+नका/,
];
export const detectRecordingObjection = (text: string) => any(NO_RECORDING, text);

/** The caller mentions recording ("is this call recorded?"): the model is told the truth, so it
 * never denies a recording even when the opening did not mention it (ADR 0083). */
export const mentionsRecording = (text: string) => /record|रिकॉर्ड|रेकॉर्ड|रिकार्ड/i.test(text);

/** What the model is told when the caller mentions recording (null when they did not). */
export function recordingTruthNote(text: string, recording: boolean): string | null {
  if (!mentionsRecording(text)) return null;
  return recording
    ? "The caller mentions recording: this call IS being recorded. If they ask, say so truthfully and kindly; if they do not want it, say you will stop recording."
    : "The caller mentions recording: this call is NOT being recorded. If they ask, say so truthfully.";
}

/**
 * A caller line for the transcript: Aadhaar, card numbers, PAN, passwords and one-time codes
 * removed (phone numbers and emails stay; they are the contact's own details).
 */
export function redactForTranscript(text: string): { text: string; found: SensitiveKind[] } {
  const vault = newVault();
  const masked = maskForModel(text, vault);
  const restored = masked.text.replace(/\[(?:PHONE|EMAIL|CODE)_\d+\]/g, (t) =>
    t.startsWith("[CODE") ? "[CODE]" : (vault.values.get(t) ?? t),
  );
  return { text: restored, found: masked.found };
}

/** An agent line for the transcript (never repeats such numbers either). */
export const redactAgentLine = (text: string) => maskOutgoing(text);

const plainWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

/**
 * The caller cut the advisor off: what they never heard, as a note for the model (11 Dec
 * call: the advisor stopped, went on to the next question and acted as if the caller had
 * heard the rest). A last question the caller never heard is not "the last question" for the
 * no-repeat rule, so the advisor may ask it again.
 */
export function cutOffNote(
  unheard: string | null | undefined,
  lastAsked: string | undefined,
): { note: string; lastAsked: string | undefined } {
  const missed = unheard ? redactAgentLine(unheard).replace(/\s+/g, " ").trim().slice(0, 300) : "";
  if (!plainWords(missed)) return { note: "", lastAsked };
  const notHeard = Boolean(lastAsked && plainWords(missed).includes(plainWords(lastAsked)));
  return {
    note: `The caller spoke over you and did not hear the end of your last reply: "${missed}". Answer what they said first; then, if it still matters, say the part they missed again in short (never claim they were told it).`,
    lastAsked: notHeard ? undefined : lastAsked,
  };
}

/**
 * The caller has started saying an Aadhaar or card number (8+ digits in a row, said as
 * digits or as digit words): the agent interrupts and asks them not to share it.
 */
export function looksLikeSensitiveNumber(partial: string): boolean {
  const text = digitWordsToDigits(partial);
  const digits = (text.match(/[\d\s-]{4,}/g) ?? []).map((d) => d.replace(/[\s-]/g, ""));
  const longest = digits.sort((a, b) => b.length - a.length)[0] ?? "";
  if (SENSITIVE_WORD.test(partial) && longest.length >= 4) return true;
  if (longest.length >= 13) return true; // card numbers
  // 12 digits that are not +91 and a mobile number: Aadhaar.
  return longest.length === 12 && !/^91[6-9]/.test(longest);
}
const SENSITIVE_WORD =
  /aadha+r|adhar|\bcard\b|\bpan\b|\bpin\b|\botp\b|password|cvv|आधार|कार्ड|पिन|ओटीपी|पासवर्ड/i;

// ---------------------------------------------------------------------------------------
// Spoken numbers back to digits, so the grounding check reads "one crore twenty-five lakh".
// ---------------------------------------------------------------------------------------

const EN_SMALL: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const HI_WORDS = (
  "शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस " +
  "बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस " +
  "पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस " +
  "सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ " +
  "इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर " +
  "पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी " +
  "अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे"
).split(" ");
const SMALL: Record<string, number> = { ...EN_SMALL, पांच: 5, छः: 6 };
HI_WORDS.forEach((w, i) => (SMALL[w] = i));
const SCALE: Record<string, number> = {
  hundred: 100,
  सौ: 100,
  thousand: 1000,
  हज़ार: 1000,
  हजार: 1000,
  lakh: 100_000,
  lakhs: 100_000,
  लाख: 100_000,
  crore: 10_000_000,
  crores: 10_000_000,
  करोड़: 10_000_000,
  करोड: 10_000_000,
};
/** Hindi time words that mean a fraction of an hour. */
const HALF_HOURS: Record<string, string> = { डेढ़: "1:30", ढाई: "2:30" };

function wordValue(token: string): number | null {
  const t = token.toLowerCase();
  if (t in SMALL) return SMALL[t]!;
  // "twenty-five"
  const m = /^([a-z]+)-([a-z]+)$/.exec(t);
  if (m && m[1]! in EN_SMALL && m[2]! in EN_SMALL) return EN_SMALL[m[1]!]! + EN_SMALL[m[2]!]!;
  return null;
}

/** Hindi numbers in English letters; only read as numbers next to "point", lakh or crore. */
const ROMAN_HINDI: Record<string, number> = {
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  chhah: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
  pandrah: 15,
  bees: 20,
  pachees: 25,
  pachis: 25,
  tees: 30,
  paintees: 35,
  chalis: 40,
  chalees: 40,
  pachas: 50,
  pachaas: 50,
  saath: 60,
  sattar: 70,
  pachhattar: 75,
  assi: 80,
  nabbe: 90,
};
const UNIT = "crores?|cr|karod|karor|lakhs?|lacs?|करोड़|करोड़|करोड|लाख";
const NUMBER = "[\\p{L}\\p{M}]+|\\d+";
const DECIMAL = new RegExp(
  `(?<![\\p{L}\\p{M}\\d.])(${NUMBER})\\s+(?:point|पॉइंट|पॉइन्ट|दशमलव)\\s+(${NUMBER})(?:\\s+(${NUMBER}))?(?=\\s+(?:${UNIT})(?![\\p{L}\\p{M}]))`,
  "giu",
);
const ROMAN_AMOUNT = new RegExp(
  `(?<![\\p{L}\\p{M}])(${Object.keys(ROMAN_HINDI).join("|")})(?=\\s+(?:(?:se|to|ya)\\s+[a-z]+\\s+)?(?:${UNIT})(?![\\p{L}\\p{M}]))`,
  "giu",
);

/** "ek point eight crore" is "1.8 crore"; "do crore" is "2 crore". */
function joinDecimals(text: string): string {
  const value = (w: string) =>
    /^\d+$/.test(w) ? Number(w) : (ROMAN_HINDI[w.toLowerCase()] ?? wordValue(w));
  return text
    .replace(DECIMAL, (all, whole: string, first: string, second?: string) => {
      const digits = [whole, first, ...(second ? [second] : [])].map(value);
      return digits.some((d) => d === null) ? all : `${digits[0]}.${digits.slice(1).join("")}`;
    })
    .replace(ROMAN_AMOUNT, (w) => String(ROMAN_HINDI[w.toLowerCase()]));
}

/** Replaces runs of number words ("one crore twenty-five lakh") with digits ("12500000"). */
export function digitizeSpoken(spoken: string): string {
  const text = joinDecimals(spoken);
  const tokens = text.split(/(\s+|[,.;:!?।])/);
  const out: string[] = [];
  let total = 0;
  let current = 0;
  let inNumber = false;
  let pending: string[] = [];
  /** The scale word that ended the number ("lakh"), if nothing smaller came after it. */
  let endScale = 0;
  const flush = () => {
    if (inNumber) {
      const value = total + current;
      // "around seventy-three lakh" keeps its unit, so the check allows its rounding (half a
      // lakh) just as it does for "73 lakh"; an exact number stays a plain number.
      const unit = endScale === 10_000_000 ? "crore" : endScale === 100_000 ? "lakh" : "";
      out.push(unit ? `${value / endScale} ${unit}` : String(value), ...pending);
    }
    total = 0;
    current = 0;
    inNumber = false;
    pending = [];
    endScale = 0;
  };
  for (const tok of tokens) {
    if (/^\s+$/.test(tok) || tok === "") {
      if (inNumber) pending.push(tok);
      else out.push(tok);
      continue;
    }
    const lower = tok.toLowerCase();
    const small = wordValue(tok);
    if (small !== null) {
      inNumber = true;
      pending = [];
      current += small;
      endScale = 0;
      continue;
    }
    if (lower in SCALE && inNumber) {
      const s = SCALE[lower]!;
      pending = [];
      if (s === 100) current = (current || 1) * 100;
      else if (s === 10_000_000) {
        total = (total + current) * s;
        current = 0;
      } else {
        total += (current || 1) * s;
        current = 0;
      }
      endScale = s;
      continue;
    }
    if (lower === "and" && inNumber) {
      pending.push(tok);
      continue;
    }
    if (tok in HALF_HOURS) {
      flush();
      out.push(HALF_HOURS[tok]!);
      continue;
    }
    flush();
    out.push(tok);
  }
  flush();
  return out.join("");
}

/** Digit words read one by one ("nine eight seven") become digits ("987"). */
export function digitWordsToDigits(text: string): string {
  return text
    .split(/(\s+)/)
    .map((t) => {
      const v = wordValue(t);
      return v !== null && v < 10 ? String(v) : t;
    })
    .join("")
    .replace(/(\d)\s+(?=\d)/g, "$1");
}

function digitizeDeep(value: unknown): unknown {
  if (typeof value === "string") return digitizeSpoken(value);
  if (Array.isArray(value)) return value.map(digitizeDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, digitizeDeep(v)]),
    );
  }
  return value;
}

export interface VoiceFactSources {
  /** Outputs of the tools that ran on this call (with their spoken versions). */
  toolResults: unknown[];
  /** What the caller said (masked). */
  callerText: string;
  /** Company settings the advisor may repeat (reply time, office hours, today). */
  context: string[];
  /** The call's language now (the caller's last turn), for wrongLanguage. */
  locale?: string | null;
}

/**
 * The grounding check for one spoken sentence: the same checkGrounding and forbiddenInReply
 * as chat, after spoken numbers are turned back into digits in both the sentence and the facts.
 */
export function checkSpokenSentence(sentence: string, sources: VoiceFactSources): GroundingReport {
  const facts = buildFacts({
    toolResults: sources.toolResults.map(digitizeDeep),
    passages: [],
    customerText: digitizeSpoken(sources.callerText),
    context: sources.context.map(digitizeSpoken),
  });
  const digitized = digitizeSpoken(sentence);
  const g = checkGrounding(digitized, facts);
  const claims = [
    ...forbiddenInReply(sentence),
    ...mixedScriptWords(sentence),
    ...instructionLeak(sentence),
    ...wrongLanguage(sentence, sources.locale ?? null),
  ];
  return claims.length
    ? {
        ok: false,
        checked: g.checked,
        misses: [...g.misses, ...claims.map((c) => ({ kind: "CLAIM" as const, text: c }))],
      }
    : g;
}

/**
 * Text that is the model's instructions or notes, never words for the caller (16 Dec call: "*(The
 * call system detects an answering machine / voicemail. Never leave a message." was spoken).
 * Not softened by "never"/"not" like forbiddenInReply: the whole sentence is written again.
 */
const INSTRUCTION_LEAK: RegExp[] = [
  /[*#`{}<>]|\[(?!UNSURE\])|^\s*\(/,
  /\b(call system|the caller|the advisor|system prompt|my instructions|the briefing|tool call)\b/i,
  /\b(answering machine|voice ?mail)\b/i,
  /\b(update_requirements|schedule_callback|handoff_to_human|search_properties)\b/i,
];
export function instructionLeak(sentence: string): string[] {
  return INSTRUCTION_LEAK.some((p) => p.test(sentence)) ? ["instructions, not speech"] : [];
}

/** Indian scripts by Unicode block (Devanagari, Bengali, Gurmukhi... Malayalam). */
const INDIC_BLOCKS: Array<[number, number]> = [
  [0x0900, 0x097f],
  [0x0980, 0x09ff],
  [0x0a00, 0x0a7f],
  [0x0a80, 0x0aff],
  [0x0b00, 0x0b7f],
  [0x0b80, 0x0bff],
  [0x0c00, 0x0c7f],
  [0x0c80, 0x0cff],
  [0x0d00, 0x0d7f],
];
const blockOf = (ch: string) => {
  const c = ch.codePointAt(0)!;
  return INDIC_BLOCKS.findIndex(([a, b]) => c >= a && c <= b);
};

/**
 * Words in a second Indian script inside one sentence ("Ready to move, ঠিক है।": a Bengali word
 * in Hindi, which the voice reads wrongly; 10 Dec replay of call 32649862). The sentence is
 * written again. Returns the stray words.
 */
export function mixedScriptWords(sentence: string): string[] {
  // Letters only: the full stop "।" is shared by Hindi, Bengali, Odia and Punjabi.
  const letters = (w: string) => [...w].filter((ch) => /[\p{L}\p{M}]/u.test(ch));
  const words = sentence.split(/\s+/).map((w) => ({ w, blocks: new Set(letters(w).map(blockOf)) }));
  const count = new Map<number, number>();
  for (const { blocks } of words)
    for (const b of blocks) if (b >= 0) count.set(b, (count.get(b) ?? 0) + 1);
  if (count.size < 2) return [];
  // On a tie Devanagari (Hindi, Marathi) is the sentence's own script.
  const main = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  return words
    .filter(({ blocks }) => [...blocks].some((b) => b >= 0 && b !== main))
    .map(({ w }) => `wrong script: ${w}`);
}

/** The script each language is written in (an index into INDIC_BLOCKS). */
const SCRIPT_OF: Record<string, number> = {
  hi: 0,
  mr: 0,
  bn: 1,
  pa: 2,
  gu: 3,
  or: 4,
  ta: 5,
  te: 6,
  kn: 7,
  ml: 8,
};

/**
 * A sentence in another Indian language than the call's (16 Dec: a Kannada caller who said
 * "ಏನು ನನಗೆ ಅರ್ಥ ಆಗಲ್ಲ" was answered "Sir, बेंगलुरु में आप किस area में property देख रहे हैं?").
 * The sentence is written again in the call's language. English words are always fine.
 */
export function wrongLanguage(sentence: string, locale: string | null): string[] {
  // An English call wants no Indian script at all (-1 matches no block): 214 of 2,916 advisor
  // lines in English calls in 7 days were Hindi ("कोई बात नहीं, राजेश जी।" to "No, I'm not
  // interested").
  const want = locale === "en" ? -1 : locale ? SCRIPT_OF[locale] : undefined;
  if (want === undefined) return [];
  const count = new Map<number, number>();
  for (const w of sentence.split(/\s+/)) {
    const b = new Set([...w].filter((ch) => /\p{L}/u.test(ch)).map(blockOf));
    for (const x of b) if (x >= 0) count.set(x, (count.get(x) ?? 0) + 1);
  }
  const others = [...count.entries()].filter(([b]) => b !== want).reduce((n, [, c]) => n + c, 0);
  if (others < 2) return [];
  const name = new Intl.DisplayNames(["en"], { type: "language" }).of(locale!) ?? locale!;
  return [`wrong language: answer only in ${name}, in its own script`];
}

// ---------------------------------------------------------------------------------------
// Transfers.
// ---------------------------------------------------------------------------------------

/** Minutes after midnight and weekday in India time. */
export function istClock(at: Date): { day: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

export function withinHours(hours: WorkingHours, at: Date): boolean {
  const { day, minute } = istClock(at);
  return hours.days.includes(day) && minute >= hours.startMinute && minute < hours.endMinute;
}

/**
 * Who a call is transferred to: people on the transfer list who are working now (their own
 * hours, else the company's), preferring someone who speaks the caller's language and the
 * contact's team. Null when nobody is working.
 */
export function pickTransferTarget(
  list: TransferTarget[],
  input: { at: Date; locale: string; companyHours: WorkingHours; teamIds?: string[] },
): TransferTarget | null {
  const working = list.filter((t) => withinHours(t.hours ?? input.companyHours, input.at));
  if (!working.length) return null;
  const score = (t: TransferTarget) =>
    (t.locales.length === 0 || t.locales.includes(input.locale as never) ? 2 : 0) +
    (t.teamId && input.teamIds?.includes(t.teamId) ? 1 : 0);
  return [...working].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Whisper for the team member before the caller is joined in: two short lines. */
export function whisperSummary(input: {
  contactName: string | null;
  locale: string;
  reason: string;
  needs: string | null;
}): string {
  return [
    `AI call transfer: ${input.contactName ?? "new caller"}, speaks ${input.locale}.`,
    `Reason: ${input.reason.replace(/_/g, " ").toLowerCase()}${input.needs ? `. Needs: ${input.needs}` : ""}.`,
  ].join(" ");
}

/**
 * Splits a reply into speakable sentences (each is checked before it is spoken). Ends on
 * . ! ? and the Devanagari danda; decimals ("2.5") and short forms ("Rs.") do not end one.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let current = "";
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    current += ch;
    const next = chars[i + 1];
    const end =
      /[!?।]/.test(ch) ||
      (ch === "." &&
        !/\d/.test(next ?? "") &&
        !/\b(Rs|Dr|Mr|Mrs|Ms|No|St|approx|sq|ft)\.$/i.test(current));
    if (end && (next === undefined || /\s/.test(next))) {
      if (current.trim()) out.push(current.trim());
      current = "";
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** A filler for a slow tool: never the same one twice in a row. */
export function pickFiller(
  fillers: string[],
  last: string | null,
  random = Math.random,
): string | null {
  const options = fillers.filter((f) => f !== last);
  if (!options.length) return fillers[0] ?? null;
  return options[Math.floor(random() * options.length)] ?? null;
}

/** How long a tool may take before the caller hears a filler. */
export const FILLER_AFTER_MS = 550;

/**
 * The first beat of a lead call when the name is known, as a person would ring someone:
 * "Hello, am I speaking with Manan?". The lead details follow only after they answer
 * (leadOpening), so the caller is not hit with four things at once. Null when the name is
 * unknown or the language has no lead pieces.
 */
const CLOSING: RegExp[] = [
  /\b(good ?bye|bye( bye)?|take care)\b/i,
  /\bhave a (good|great|nice|lovely|wonderful) (day|evening|night|weekend|one)\b/i,
  /\btalk (to you )?(soon|later|then|tomorrow)\b/i,
  /अलविदा|बाय|आपका दिन (शुभ|अच्छा)|शुभ दिन|(ध्यान|ख्याल) रखि(ए|ये|एगा|येगा)|(फिर|शाम को|कल) (बात करते|मिलते) हैं/,
  // A last "नमस्ते।" or "नमस्कार।" on its own is the goodbye (10 Dec: the line stayed open and
  // the advisor asked "हैलो? आप line पर हैं?" after it).
  /^(जी[,\s]*)?(नमस्ते|नमस्कार)( (जी|सर|sir|ma'?am))?[।.!\s]*$/iu,
  /\b(thanks? (you )?for your time|see you)\b/i,
];

/** A sentence that closes the call ("Goodbye!", "Have a good day, Badal."). When the advisor's
 * last sentence of a turn closes the call, the call ends after it is spoken (9 Dec: the
 * advisor said goodbye and the line stayed open, asking "are you still there?"). A question
 * never closes the call. */
export function closesCall(sentence: string): boolean {
  const t = sentence.trim();
  if (!t || /[?？]\s*$/.test(t)) return false;
  return CLOSING.some((p) => p.test(t));
}

const CALLER_DONE: RegExp[] = [
  /\b(bye|good ?bye|hang up|cut the call|disconnect|that'?s (all|it)|nothing (else|more)|no more questions|i'?m (done|good)|all good|thanks?|thank you|no)\b/i,
  /बाय|धन्यवाद|शुक्रिया|थैंक|बस इतना|बस यही|और कुछ नहीं|कुछ नहीं|नहीं|फ़ोन रख|फोन रख|रखता हूँ|रखती हूँ|काट दो|ठीक है बस/,
];

/** The caller's last line says they are done ("Thanks, bye", "No, that's all", "Hang up").
 * Only then does the advisor's goodbye end the call at once; a goodbye the advisor says on its
 * own waits for the caller (owner, 9 Dec: "if the buyer has to ask something, how can he?"). */
export function callerIsDone(text: string | null | undefined): boolean {
  const t = (text ?? "").trim();
  return Boolean(t) && CALLER_DONE.some((p) => p.test(t));
}

/** How a checked sentence closes the call: NOW (a goodbye after the caller said they were
 * done), WAIT (a goodbye on the advisor's own: listen a few seconds, then hang up quietly
 * unless the caller speaks), or null (not a goodbye). */
export function closingOf(sentence: string, lastCallerLine: string | null): "NOW" | "WAIT" | null {
  if (!closesCall(sentence)) return null;
  return callerIsDone(lastCallerLine) ? "NOW" : "WAIT";
}

/** Words that mention a time: "no, call me tomorrow" still asks for a call back. */
const CALL_TIME =
  /\b(after|later|tomorrow|tonight|evening|morning|afternoon|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|baje|kal|shaam|subah)\b|\d|बजे|कल|शाम|सुबह|दोपहर|बाद में|घंटे/i;
const NO_THANKS =
  /^(no|nope|nah|nahi|nahin|नहीं|नही|ना|मत)(\b|\s|[,.!?।]|$)|\b(don'?t|do not) (need|want)|\bno need\b|\bnot (needed|interested|required)\b|ज़रूरत नहीं|जरूरत नहीं|नहीं चाहिए|मत करो|मत कीजिए/i;

/** The caller's answer names a time or a day ("tomorrow 5", "शाम को", "after lunch"). After a
 * failed transfer the next words were taken as the time, whatever they were: on 10 Dec the
 * caller was still answering the last question and "Investment." became the preferred time. */
export function mentionsCallTime(text: string | null): boolean {
  return (
    CALL_TIME.test((text ?? "").trim()) || /\b(lunch|anytime|any time|noon)\b/i.test(text ?? "")
  );
}

/** Asked when to call back, the caller declined ("No, I don't need"): no call back is
 * promised and no task is made (9 Dec call: "No, I don't need" was saved as the time). */
export function declinesCallback(text: string | null): boolean {
  const t = (text ?? "").trim().toLowerCase();
  if (!t || !NO_THANKS.test(t)) return false;
  return !CALL_TIME.test(t) || /\b(don'?t|do not) (need|want)\b|no need|नहीं चाहिए/i.test(t);
}

export function leadWhoLine(
  set: VoicePromptSet,
  locale: string,
  firstName: string | null,
  formOfAddress?: "SIR" | "MAAM" | null,
): string | null {
  const p = set.leadPhrases[locale];
  if (!p || !firstName) return null;
  return p.leadWho
    .replace(/\{\{firstName\}\}/g, firstName)
    .replace(/\{\{honorific\}\}/g, honorificFor(formOfAddress))
    .trim();
}

const WRONG_PERSON =
  /^(no|nope|nahi|nahin|नहीं|नही|ना)(\b|\s|[,.!?।]|$)|wrong number|wrong person|not me|गलत|ग़लत|रॉन्ग|रॉंग/i;
const BAD_TIME =
  /\b(busy|later|meeting|driving|call back|not now)\b|बाद में|बिज़ी|बिजी|busy|मीटिंग|गाड़ी|ड्राइव|अभी नहीं|फिर से/i;

/**
 * How the caller answered "am I speaking with X?". CONFIRMED (yes, haan, speaking, "बोलिए",
 * "कौन?") lets the fixed lead line follow at once; WRONG_PERSON and BAD_TIME go to the model,
 * which handles them in its own words; LONG (they said more than a short answer) also goes to
 * the model, so nothing they said is talked over.
 */
export function classifyWhoReply(text: string): "CONFIRMED" | "WRONG_PERSON" | "BAD_TIME" | "LONG" {
  const t = text.trim().toLowerCase();
  if (BAD_TIME.test(t)) return "BAD_TIME";
  // "कौन बोल रहा है?" / "who is this?" is not a no: the lead line introduces us.
  if (/कौन|^who\b|who('s| is) (this|calling|speaking)|^no (problem|worries|issue)/i.test(t))
    return "CONFIRMED";
  if (WRONG_PERSON.test(t)) return "WRONG_PERSON";
  if (t.split(/\s+/).length > 6) return "LONG";
  return "CONFIRMED";
}

/**
 * A call line in the speaker's grammatical gender. The prompt files are written as a woman
 * speaks; Hindi verbs change with the speaker ("बोल रही हूँ" / "बोल रहा हूँ"), so a male voice
 * gets the male forms. Other languages' lines are left as written.
 */
export function forSpeaker(text: string, locale: string, gender: "MALE" | "FEMALE"): string {
  if (gender === "FEMALE" || locale !== "hi") return text;
  return text
    .replace(/रही हूँ/g, "रहा हूँ")
    .replace(/रही थी/g, "रहा था")
    .replace(/(\S+)ती हूँ/g, "$1ता हूँ")
    .replace(/(\S+)ूँगी/g, "$1ूँगा")
    .replace(/समझ गई/g, "समझ गया")
    .replace(/की (एआई|AI) (असिस्टेंट|assistant)/g, "का $1 $2");
}

/** Words in the text written in a script other than Latin (Devanagari, Kannada...). */
function nativeWords(text: string): number {
  return text
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w) && !/^[\p{Script=Latin}\p{N}\p{P}]+$/u.test(w)).length;
}

/** Words that count for a language seen in a turn: native-script words, or every word when the
 * language was read from Latin letters ("mujhe flat chahiye"). */
function wordsFor(text: string, detected: DetectedLanguage): number {
  if (detected.script === "native") return nativeWords(text);
  // Mostly English words with one Hindi word is not Hindi (owner, 11 Dec: "Kya? What what
  // what? What?" switched the call to Hindi): at least 4 in 10 words must be the language's.
  if ((detected.share ?? 1) < ROMAN_SWITCH_SHARE) return 0;
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).length;
}

/** Share of a Latin-letter turn's words that must be Hindi (Marathi, Tamil) to count for it. */
export const ROMAN_SWITCH_SHARE = 0.4;

/** Real words that move a call between English and Hindi (both written plainly by the speech
 * engine, so a misheard word in another script is not a risk here). */
export const SWITCH_EN_HI_WORDS = 3;

/** Words Hindi speakers say in English all the time: they say nothing about the language. */
const SHARED_WORDS =
  /^(bhk|rk|budget|lakh|lakhs|lac|lacs|crore|crores|cr|ready|move|to|under|construction|flat|flats|plot|plots|villa|villas|apartment|property|properties|investment|self|use|site|visit|loan|option|options|area|team|call|ok|okay|yes|yeah|yep|no|sir|madam|maam|hello|hi|thank|thanks|sq|ft|square|feet|east|west|north|south|road|layout|nagar|city|bangalore|bengaluru|whitefield|one|two|three|four|five|and|or|the|a)$/i;
function realEnglishWords(text: string): number {
  return (text.toLowerCase().match(/[a-z']+/g) ?? []).filter((w) => !SHARED_WORDS.test(w)).length;
}

/** A turn long enough to change the call's language on its own. */
export const SWITCH_ALONE_WORDS = 5;
/** Two turns in a row, each with at least this many words, change it too. */
export const SWITCH_TWO_TURNS_WORDS = 3;

/** Language names as callers say them (English and own script), for "speak in X". */
const LANGUAGE_WORDS: Array<[Locale, RegExp]> = [
  ["en", /english|इंग्लिश|अंग्रेज़ी|अंग्रेजी/i],
  ["hi", /hindi|हिंदी|हिन्दी/i],
  ["mr", /marathi|मराठी/i],
  ["gu", /gujarati|ગુજરાતી|गुजराती/i],
  ["ta", /tamil|தமிழ்/i],
  ["te", /telugu|తెలుగు/i],
  ["kn", /kannada|ಕನ್ನಡ/i],
  ["bn", /bengali|bangla|বাংলা/i],
  ["ml", /malayalam|മലയാളം/i],
  ["pa", /punjabi|ਪੰਜਾਬੀ/i],
  ["or", /odia|oriya|ଓଡ଼ିଆ|ଓଡିଆ/i],
];
/** "I don't know English" / "English nahi aata" / "ಇಂಗ್ಲೀಷ್ ಬರಲ್ಲ": not English, whichever
 * language they then name or speak (16 Dec: "Hamara toh English nahi aata. Telugu, Odia." was
 * answered in English). */
const NO_ENGLISH =
  /(english|इंग्लिश|अंग्रेज़ी|अंग्रेजी|ಇಂಗ್ಲೀಷ್|ಇಂಗ್ಲಿಷ್|ఇంగ్లీష్|ஆங்கிலம்)\s*(nahi|nahin|नहीं|नही|baralla|baralla|ಬರಲ್ಲ|ಬರೋದಿಲ್ಲ|ಗೊತ್ತಿಲ್ಲ|రాదు|తెలియదు|தெரியாது)|(don'?t|do not|can'?t|cannot)\s+(know|speak|understand)\s+english/i;
/** Words that make a language name a request ("speak", "बात करो", "में बोलिए"). */
const ASK_WORDS =
  /speak|talk|continue|please|only|language|बात|बोल|बोलो|बोलिए|बोलें|करें|करो|कीजिए|में|me\b|mein\b|madhe|मध्ये|मधे|मध्ये|ಮಾತಾಡಿ|ಮಾತನಾಡಿ|ಮಾತಾಡ್ತೀರಾ|ಬೇಕು|ಮಾತ್ರ|మాట్లాడండి|మాట్లాడు|பேசுங்க|பேசுங்கள்/i;

/** The language the caller plainly asked for ("speak in English", "हिंदी में बात करो"), if any. */
export function askedLanguage(text: string): Locale | null {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  // A short turn that is little more than a language name is a request too (owner, 11 Dec,
  // Yogesh's call: "Kannada." and "For Kannada." left the call in English while the advisor
  // said "Sure, we can continue in Kannada").
  if (words > 14) return null;
  if (NO_ENGLISH.test(text)) {
    // The first other language they name ("Telugu, Odia" → Telugu), else the one they speak
    // in, else Hindi.
    const named = LANGUAGE_WORDS.filter(([l, re]) => l !== "en" && re.test(text))
      .map(([l, re]) => ({ l, at: text.search(re) }))
      .sort((a, b) => a.at - b.at)[0]?.l;
    if (named) return named;
    const spoken = detectLanguage(text);
    return spoken.locale !== "en" && isSupportedLocale(spoken.locale) ? spoken.locale : "hi";
  }
  if (words > 3 && !ASK_WORDS.test(text)) return null;
  if (/tamil\s*nadu/i.test(text)) return null; // a place, not a language
  const hits = LANGUAGE_WORDS.filter(([, re]) => re.test(text));
  if (hits.length !== 1) return null;
  // "Why are you talking in Hindi?" is a complaint, not a request: answer in English (10 Dec
  // replay of call 32649862 switched to Hindi on it).
  if (/\bwhy\b|kyu|kyon|क्यों|क्यूँ/i.test(text) && hits[0]![0] !== "en") return "en";
  return hits[0]![0];
}

/** "Boliye" / "ಹೇಳಿ" / "చెప్పండి": the words a person uses to say "go ahead" in their own language. */
const GREETING_WORDS: Array<[Locale, RegExp]> = [
  [
    "hi",
    /(?<![\p{L}\p{M}])(boliye|bolie|boliyee|bataiye|bataie|batayiye|bataye|bolo|batao|kahiye|बोलिए|बोलिये|बोलीए|बताइए|बताइये|बताईए|बोलो|बताओ|कहिए)(?![\p{L}\p{M}])/iu,
  ],
  ["kn", /ಹೇಳಿ|ಹೇಳ್ರಿ|ಹೇಳು/u],
  ["te", /చెప్పండి|చెప్పు/u],
  ["ta", /சொல்லுங்க|சொல்லு/u],
  ["mr", /सांगा|बोला ना/u],
  ["gu", /બોલો|કહો/u],
  ["bn", /বলুন|বলো/u],
  ["ml", /പറയൂ|പറഞ്ഞോളൂ/u],
];

/**
 * The language of a short "go ahead" ("Haan ji boliye", "ಹಾ ಹೇಳಿ"), which says plainly what the
 * caller speaks even in two words (owner, 16 Dec: 25 Hindi greetings were answered with the
 * English introduction, where most callers hang up). Null for longer turns or none.
 */
export function greetingLanguage(text: string): Locale | null {
  if (text.trim().split(/\s+/).filter(Boolean).length > 6) return null;
  const hits = GREETING_WORDS.filter(([, re]) => re.test(text));
  return hits.length === 1 ? hits[0]![0] : null;
}

/**
 * A short turn written in another script than the call's language is almost always misheard
 * speech ("ಹೌದು" for "हाँ"): the advisor treats it as a short reply and never talks about
 * languages (10 Dec call 26eaac10: "I could not understand your language, shall we continue in
 * Hindi?").
 */
export function looksMisheard(text: string, detected: DetectedLanguage, locale: string): boolean {
  return detected.locale !== locale && text.trim().split(/\s+/).length <= 3;
}

/**
 * The language of a caller's turn, which the advisor answers in.
 *
 * The first turn sets it. After that the call keeps its language unless the caller plainly
 * changed: one long turn in the new language (5 words or more), or two turns in a row of at
 * least 3 words each. Speech-to-text guesses the language of every short reply on its own, and
 * it guesses wrong: on 10 Dec an English caller's "nothing like that, investing" came back in
 * Kannada letters and the call went on in Kannada, then Marathi.
 */
export function chooseCallLocale(input: {
  text: string;
  /** The caller's previous turn as stored (its text and the language it was given). */
  previous: { text: string; locale: string | null } | null;
  /** The speech engine's guess ("en-IN"), used only on a first turn we cannot read. */
  sttLocale?: string | null;
  fallback: Locale;
}): { locale: Locale; detected: DetectedLanguage } {
  const detected = detectLanguage(input.text);
  // "Please speak in English" / "हिंदी में बात करो" wins over everything (10 Dec call
  // 26eaac10: the caller asked for English twice and the call stayed in Hindi).
  const asked = askedLanguage(input.text);
  if (asked) return { locale: asked, detected };
  const words = input.text.trim().split(/\s+/).filter(Boolean).length;
  const confident = detected.confidence >= 0.6;
  const stt = input.sttLocale?.split("-")[0];
  const established =
    input.previous?.locale && isSupportedLocale(input.previous.locale)
      ? input.previous.locale
      : null;
  // "Haan ji boliye" / "ಹಾ ಹೇಳಿ" moves an English (or Hindi, for a regional "go ahead") call to
  // that language; a regional-language call is never moved to Hindi by it.
  const greeted = greetingLanguage(input.text);
  if (
    greeted &&
    greeted !== established &&
    (!established || established === "en" || (established === "hi" && greeted !== "hi"))
  ) {
    return { locale: greeted, detected };
  }
  if (!established) {
    const locale =
      (confident && words >= 2 ? detected.locale : null) ??
      (stt && isSupportedLocale(stt) ? stt : null) ??
      input.fallback;
    return { locale, detected };
  }
  // Three Hindi words in Devanagari make a Hindi sentence, whatever English names are around
  // them ("Fixture Heights में 2 BHK कितने का है?": its letters are mostly English).
  if (established === "en") {
    const dev = input.text.split(/\s+/).filter((w) => /\p{Script=Devanagari}/u.test(w));
    if (dev.length >= SWITCH_EN_HI_WORDS) {
      const l = detectLanguage(dev.join(" ")).locale;
      // Hindi only: Marathi in Devanagari was heard for English words (10 Dec, "हो बरोबर आहे").
      if (l === "hi") return { locale: l, detected };
    }
  }
  if (!confident || detected.locale === established) return { locale: established, detected };
  // English and Hindi: follow the language the caller speaks now, on three real words (owner,
  // 16 Dec: "Yeah, who is this?" got "मैं Ram हूँ, PinClick से।"; a person follows whichever
  // language the buyer is using right now). Words both languages use (BHK, budget, ready to
  // move, lakh) do not count, so "Budget 80 lakhs" never moves a Hindi call to English.
  if (established === "hi" && detected.locale === "en" && detected.script !== "native") {
    if (realEnglishWords(input.text) >= SWITCH_EN_HI_WORDS) return { locale: "en", detected };
  }
  if (established === "en" && detected.locale === "hi") {
    if (wordsFor(input.text, detected) >= SWITCH_EN_HI_WORDS) return { locale: "hi", detected };
  }
  const own = wordsFor(input.text, detected);
  // The caller's first reply to an English opening: a plain sentence (3 words or more) in their
  // language switches the call; "हाँ जी" does not (owner, 10 Dec: start in English).
  const firstReply = input.previous !== null && input.previous.text === "";
  if (own >= (firstReply ? SWITCH_TWO_TURNS_WORDS : SWITCH_ALONE_WORDS)) {
    return { locale: detected.locale, detected };
  }
  if (own >= SWITCH_TWO_TURNS_WORDS && input.previous) {
    const before = detectLanguage(input.previous.text);
    if (
      before.locale === detected.locale &&
      before.confidence >= 0.6 &&
      wordsFor(input.previous.text, before) >= SWITCH_TWO_TURNS_WORDS
    ) {
      return { locale: detected.locale, detected };
    }
  }
  return { locale: established, detected };
}

/**
 * Unsure of the language (owner, 11 Dec: "if you are unsure, ask, in all 11 languages"): a short
 * reply (4 words at most) that hints at another supported language, without switching the call,
 * gets one question per call instead of a silent guess. Returns the language to offer, or null.
 */
export function languageToOffer(input: {
  text: string;
  detected: DetectedLanguage;
  /** The call's language after this turn (chooseCallLocale). */
  locale: string;
  /** The call's language before this turn. */
  before: string;
  alreadyAsked: boolean;
}): Locale | null {
  const { text, detected, locale, before } = input;
  if (input.alreadyAsked || locale !== before || detected.locale === locale) return null;
  if (!isSupportedLocale(detected.locale) || askedLanguage(text)) return null;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words === 0 || words > 4) return null;
  // Two real words in that language: "yes", "no", "ji", "sir" and "hello" do not count (owner,
  // 16 Dec: "हाँ साहेब" written in Gujarati letters asked "talk in Gujarati?" mid-Hindi call).
  const real = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}']+/u)
    .filter((w) => w && !YES_WORDS.test(w) && !NO_WORDS.test(w) && !NOT_REAL_WORDS.test(w));
  const own =
    detected.script === "native"
      ? real.filter((w) => !/^[\p{Script=Latin}']+$/u.test(w)).length
      : (detected.share ?? 0) < 0.15
        ? 0
        : real.length;
  if (own < 2) return null;
  return detected.locale;
}

/** Words that say nothing about a caller's language: titles, greetings, fillers. */
const NOT_REAL_WORDS =
  /^(sir|saar|sar|madam|maam|ma'am|mam|saheb|sahab|saab|ji|hello|hallo|helo|hi|ok|okay|hmm|hm|haa|haan|ha|accha|acha|हेलो|हैलो|हलो|सर|साहेब|साहब|मैडम|जी|ओके|ಸರ್|ಸಾರ್|ಮೇಡಂ|ಹಲೋ|ಹಾ|ಹಾಂ|ಓಕೆ|సార్|సర్|మేడం|హలో|ఆ|సార్|சார்|மேடம்|ஹலோ|ஓகே|സർ|സാർ|ഹലോ|সার|স্যার|ম্যাডাম|হ্যালো|સર|સાહેબ|મેડમ|હેલો|ਸਰ|ਜੀ|ਹੈਲੋ|ସାର|ହେଲୋ)$/iu;

const YES_WORDS =
  /^(yes|yeah|yep|ya|ok|okay|sure|haan|han|ha|haa|hanji|ji|theek|thik|chalega|hoy|ho|houdu|haudu|sari|aamaa|avunu|accha|acha)$|^(हाँ|हां|हा|जी|ठीक|चलेगा|हो|होय|ಹೌದು|ಹೂಂ|ಸರಿ|ஆமா|ஆம்|சரி|అవును|సరే|ഉവ്വ്|അതെ|ശരി|হ্যাঁ|হ্যা|ঠিক|হ্যাঁ|હા|જી|ਹਾਂ|ਜੀ|ହଁ|ହଉ)$/iu;
const NO_WORDS =
  /^(no|nope|nahi|nahin|na|nako|illa|beda|vendam|vaddu|venda)$|^(नहीं|नही|ना|नको|ಇಲ್ಲ|ಬೇಡ|இல்லை|வேண்டாம்|లేదు|వద్దు|ഇല്ല|വേണ്ട|না|ના|ਨਹੀਂ|ନା)$/iu;

/**
 * The caller's answer to "Would you like to talk in X?": "to" (yes, or they answer in X),
 * "from" (no), or null (not an answer to it: the call's usual language rules decide).
 */
export function answerToLanguageOffer(
  text: string,
  offer: { to: Locale; from: Locale },
): Locale | null {
  const asked = askedLanguage(text);
  if (asked) return asked;
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
  if (words.length === 0) return null;
  // A reply in a third language answers nothing ("हो बरोबर आहे" after "Kannada?").
  const d = detectLanguage(text);
  if (d.script === "native" && d.locale !== offer.to && d.locale !== offer.from) return null;
  if (words.some((w) => NO_WORDS.test(w))) return offer.from;
  if (words.length <= 4 && words.some((w) => YES_WORDS.test(w))) return offer.to;
  if (d.locale === offer.to && d.confidence >= 0.5) return offer.to;
  return null;
}

const WHICH_WORDS =
  /(?<![\p{L}\p{M}])(which|what|kaun\p{L}*|kon\p{L}*|kis|कौन\p{L}*|किस|कोणत\p{L}*|ಯಾವ\p{L}*|எந்த|ఏ|ఏది|কোন\p{L}*|ഏത്\p{L}*|કયો|કયું|કઈ|ਕਿਹੜ\p{L}*|କେଉଁ\p{L}*)(?![\p{L}\p{M}])/iu;
const PROJECT_WORDS =
  /(project|property|properties|building|society|apartment|site|प्रोजेक्ट|प्रॉपर्टी|प्रोपर्टी|बिल्डिंग|सोसाइटी|ಪ್ರಾಜೆಕ್ಟ್|ಪ್ರಾಪರ್ಟಿ|ப்ராஜெக்ட்|ப்ராப்பர்ட்டி|ప్రాజెక్ట్|ప్రాపర్టీ|প্রজেক্ট|প্রপার্টি|പ്രോജക്ട്|പ്രോപ്പർട്ടി|પ્રોજેક્ટ|પ્રોપર્ટી|ਪ੍ਰੋਜੈਕਟ|ਪ੍ਰਾਪਰਟੀ|ପ୍ରୋଜେକ୍ଟ|ପ୍ରପର୍ଟି)/iu;

/**
 * "Which project?" / "कौन सा प्रोजेक्ट?" / "project ka naam?": the caller asked, in any language,
 * which project or property the call is about. Only then is the project's name given to the
 * advisor (owner, 13 Dec: "don't say the property name first; only if they ask explicitly").
 * "What is it regarding?" or "why are you calling?" is not this question.
 */
export function askedWhichProject(text: string): boolean {
  if (text.split(/\s+/).length > 20 || !PROJECT_WORDS.test(text)) return false;
  return WHICH_WORDS.test(text) || /(naam|name|नाम)/iu.test(text);
}
