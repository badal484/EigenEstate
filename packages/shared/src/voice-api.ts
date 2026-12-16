import { z } from "zod";
import { LOCALE_CODES } from "./locales.ts";

/** Voice advisor (Prompt 6): phone numbers, calls and voice settings, shared by API and web. */

export const PHONE_NUMBER_PURPOSES = [
  "INBOUND_ADVISOR",
  "OUTBOUND_SERVICE",
  "OUTBOUND_PROMOTIONAL",
] as const;
export type PhoneNumberPurpose = (typeof PHONE_NUMBER_PURPOSES)[number];

/**
 * Number series (see docs/setup/calling-rules-india.md):
 *  - SERIES_140: TRAI's series for promotional (telemarketing) calls; outbound only.
 *  - SERIES_1601: TRAI's series for service and transactional calls from entities outside
 *    banking, finance and government (allocated in phases by sector, 2026).
 *  - SERIES_1600: the same for banks, insurers, other regulated finance firms and government.
 *  - MOBILE / LANDLINE: ordinary 10-digit numbers; never for promotional calls.
 *  - TOLL_FREE: 1800 numbers; inbound only.
 */
export const NUMBER_SERIES = [
  "SERIES_140",
  "SERIES_1600",
  "SERIES_1601",
  "MOBILE",
  "LANDLINE",
  "TOLL_FREE",
] as const;
export type NumberSeries = (typeof NUMBER_SERIES)[number];

export const PHONE_NUMBER_PROVIDERS = ["PLIVO_PLATFORM", "PLIVO_COMPANY", "FAKE"] as const;
export const PHONE_NUMBER_STATUSES = ["ACTIVE", "PENDING", "DISABLED"] as const;

/** Which series each purpose may use. The code refuses anything else. */
export const ALLOWED_SERIES: Record<PhoneNumberPurpose, readonly NumberSeries[]> = {
  INBOUND_ADVISOR: ["MOBILE", "LANDLINE", "TOLL_FREE", "SERIES_1601", "SERIES_1600"],
  OUTBOUND_SERVICE: ["SERIES_1601", "SERIES_1600", "MOBILE", "LANDLINE"],
  OUTBOUND_PROMOTIONAL: ["SERIES_140"],
};

export function seriesFits(purpose: PhoneNumberPurpose, series: NumberSeries): boolean {
  return ALLOWED_SERIES[purpose].includes(series);
}

/** The calling number purpose needed for a call purpose (customer contact purpose). */
export function purposeForCall(contactPurpose: "SERVICE" | "MARKETING"): PhoneNumberPurpose {
  return contactPurpose === "MARKETING" ? "OUTBOUND_PROMOTIONAL" : "OUTBOUND_SERVICE";
}

/**
 * Guesses the series from an Indian number (+91...). 140xxxxxxx is promotional, 1600/1601xxxxxx
 * service, 1800 toll free; 10 digits starting 6-9 mobile; other 10 digits landline. The
 * company confirms it when adding the number.
 */
export function guessSeries(e164: string): NumberSeries | null {
  if (!e164.startsWith("+91")) return null;
  const n = e164.slice(3);
  if (n.startsWith("140")) return "SERIES_140";
  if (n.startsWith("1600")) return "SERIES_1600";
  if (n.startsWith("1601")) return "SERIES_1601";
  if (n.startsWith("1800")) return "TOLL_FREE";
  if (/^[6-9]\d{9}$/.test(n)) return "MOBILE";
  if (/^[1-5]\d{9}$/.test(n)) return "LANDLINE";
  return null;
}

export const CALL_DIRECTIONS = ["INBOUND", "OUTBOUND", "BROWSER"] as const;
export const CALL_STATUSES = [
  "RINGING",
  "IN_PROGRESS",
  "COMPLETED",
  "NO_ANSWER",
  "BUSY",
  "FAILED",
  "TRANSFERRED",
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
export const CALL_OUTCOMES = [
  "QUALIFIED",
  "VISIT_BOOKED",
  "CALLBACK_REQUESTED",
  "NOT_INTERESTED",
  "WRONG_NUMBER",
  "TRANSFERRED",
  "OTHER",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_MODES = ["PHONE", "BROWSER_AUDIO", "BROWSER_TEXT"] as const;
export const RECORDING_STATES = ["OFF", "RECORDING", "STORED", "OBJECTED", "DELETED"] as const;
export const CALL_SPEAKERS = ["CALLER", "AGENT", "HUMAN", "SYSTEM"] as const;

/** Final statuses: the call is over. */
export const CALL_FINAL_STATUSES: readonly CallStatus[] = [
  "COMPLETED",
  "NO_ANSWER",
  "BUSY",
  "FAILED",
  "TRANSFERRED",
];

const paise = z.string().regex(/^\d+$/);
const iso = z.string();
/** E.164 (+91...). Spaces, dashes, dots and brackets typed in a form are dropped first: "+91
 * 78924 93486" was refused with only "not valid" on the transfer list (owner, 16 Dec). */
const e164 = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/[\s().-]/g, "") : v),
  z.string().regex(/^\+[1-9]\d{7,14}$/, "Phone number in E.164 format (+91...)"),
);
const minute = z.number().int().min(0).max(1440);

export const workingHoursSchema = z.object({
  /** 0 = Sunday ... 6 = Saturday. */
  days: z.array(z.number().int().min(0).max(6)).max(7),
  startMinute: minute,
  endMinute: minute,
});
export type WorkingHours = z.infer<typeof workingHoursSchema>;

export const phoneNumberSchema = z.object({
  id: z.uuid(),
  e164: z.string(),
  label: z.string().nullable(),
  purpose: z.enum(PHONE_NUMBER_PURPOSES),
  series: z.enum(NUMBER_SERIES),
  provider: z.enum(PHONE_NUMBER_PROVIDERS),
  status: z.enum(PHONE_NUMBER_STATUSES),
  greeting: z.partialRecord(z.enum(LOCALE_CODES), z.string()),
  workingHours: workingHoursSchema.nullable(),
  /** Declared to the telecom provider for automated (AI) calls; outgoing AI calls need it. */
  a2pDeclared: z.boolean(),
  /** Last 7 days. */
  health: z.object({
    calls: z.number().int(),
    failed: z.number().int(),
    lastCallAt: iso.nullable(),
  }),
  createdAt: iso,
});
export type PhoneNumberView = z.infer<typeof phoneNumberSchema>;

export const phoneNumberBodySchema = z
  .object({
    e164,
    label: z.string().trim().max(60).nullable().default(null),
    purpose: z.enum(PHONE_NUMBER_PURPOSES),
    series: z.enum(NUMBER_SERIES),
    provider: z.enum(PHONE_NUMBER_PROVIDERS),
    status: z.enum(PHONE_NUMBER_STATUSES).default("ACTIVE"),
    greeting: z.partialRecord(z.enum(LOCALE_CODES), z.string().trim().max(300)).default({}),
    workingHours: workingHoursSchema.nullable().default(null),
    a2pDeclared: z.boolean().default(false),
  })
  .refine((b) => seriesFits(b.purpose, b.series), {
    message: "NUMBER_SERIES_MISMATCH",
    path: ["series"],
  });

export const pronunciationSchema = z.object({
  /** As written ("Godrej Woods"). */
  term: z.string().trim().min(1).max(80),
  /** How to say it ("go-rej woods"), in any script. */
  say: z.string().trim().min(1).max(120),
});

export const transferTargetSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: e164,
  userId: z.uuid().nullable().default(null),
  teamId: z.uuid().nullable().default(null),
  /** Languages this person speaks; empty = any. */
  locales: z.array(z.enum(LOCALE_CODES)).max(11).default([]),
  hours: workingHoursSchema.nullable().default(null),
});
export type TransferTarget = z.infer<typeof transferTargetSchema>;

/** Sarvam Bulbul v3 voices (re-check the list in docs/setup/sarvam.md). Any language can use them. */
export const SARVAM_VOICES = [
  "priya",
  "ritu",
  "pooja",
  "simran",
  "kavya",
  "ishita",
  "shreya",
  "neha",
  "roopa",
  "kavitha",
  "shubh",
  "rahul",
  "amit",
  "rohan",
  "dev",
  "manan",
  "sumit",
  "aditya",
  "kabir",
  "varun",
] as const;

/** Sarvam text-to-speech models (ADR 0066). */
export const SARVAM_TTS_V4 = "bulbul:v4-flash";
export const SARVAM_TTS_V3 = "bulbul:v3";

/**
 * Bulbul v4 Flash conversational and customer-care voices, per language (female first). Each v4
 * voice speaks only its own language. Tamil, Malayalam, Punjabi and Odia have no fitting v4
 * voice yet and use v3 (Tamil: narration and advert voices only; Punjabi: one male voice while
 * our Punjabi call lines are written in the female form).
 */
export const SARVAM_V4_VOICES: Partial<Record<string, readonly string[]>> = {
  en: [
    "neha_en_customer",
    "simran_en_customer",
    "shalini_enhi_customer",
    "simran_enhi_customer",
    "ishita_enhi_customer",
    "ishita_enhi_customer_expressive",
    "simran_en_conversation",
    "roopa_en_conversational",
    "dev_en_conversational",
    "sunny_enhi_customer",
    "shubh_enhi_companion",
  ],
  hi: [
    // Hinglish voices (Sarvam's enhi personas): made for Hindi with English words, which
    // is how our Hindi lines are written; the same voice also speaks plain English.
    "simran_enhi_customer",
    "ishita_enhi_customer_expressive",
    "shalini_enhi_customer",
    "shubh_enhi_companion",
    "sunny_enhi_customer",
    "ratan_hi_customer_expressive",
    "ritu_hi_customer_warm",
    "ritu_hi_customer",
    "kavya_hi_conversational",
    "shreya_hi_conversational",
    "roopa_hi_conversational",
    "simran_hi_conversation",
    "aparna_hi_customer",
    "aarti_hi_customer",
    "aditya_hi_conversational",
    "rahul_hi_conversational",
    "tarun_hi_conversational",
    "shubh_hi_customer",
  ],
  mr: ["ishita_mr_conversational", "nilesh_mr_conversation"],
  gu: ["pooja_gu_customer", "pooja_gu_conversational", "bhavik_gu_conversation"],
  kn: ["chaitra_kn_conversation", "chetan_kn_conversation"],
  te: ["kavitha_te_conversation", "pooja_te_conversation"],
  bn: ["roopa_bn_conversational", "bappa_bn_conversation"],
};

/** The voice used per language until a company picks its own. */
export const DEFAULT_VOICES: Record<string, string> = {
  // English and Hindi are the same person (Roopa), so a call that switches language keeps
  // one voice (ADR 0068).
  en: "roopa_en_conversational",
  hi: "roopa_hi_conversational",
  mr: "ishita_mr_conversational",
  gu: "pooja_gu_customer",
  ta: "kavitha",
  te: "kavitha_te_conversation",
  kn: "chaitra_kn_conversation",
  bn: "roopa_bn_conversational",
  ml: "kavitha",
  pa: "simran",
  or: "ishita",
};

/** Earlier defaults (v3 before ADR 0066, v4 before ADR 0068): a saved one means "the default". */
const FORMER_DEFAULT_VOICES: Record<string, string[]> = {
  en: ["neha_en_customer"],
  hi: ["ritu_hi_customer_warm"],
};
const LEGACY_DEFAULT_VOICES: Record<string, string> = {
  en: "priya",
  hi: "priya",
  mr: "shreya",
  gu: "kavya",
  ta: "kavitha",
  te: "kavya",
  kn: "shreya",
  bn: "ritu",
  ml: "kavitha",
  pa: "simran",
  or: "ishita",
};

/**
 * Male voices, by the person's name (the part before the first "_" in v4 names). Everything
 * else (and every Koyal voice) is female. The call lines and the model follow the voice: a male
 * voice speaks as a man ("बोल रहा हूँ"), a female one as a woman ("बोल रही हूँ").
 */
const MALE_VOICE_PEOPLE = new Set([
  "shubh",
  "rahul",
  "amit",
  "rohan",
  "dev",
  "manan",
  "sumit",
  "aditya",
  "kabir",
  "varun",
  "sunny",
  "tarun",
  "nilesh",
  "bhavik",
  "chetan",
  "bappa",
  "ratan",
]);
export type VoiceGender = "MALE" | "FEMALE";
export function voiceGender(voice: string): VoiceGender {
  return MALE_VOICE_PEOPLE.has(voice.split("_")[0]!.toLowerCase()) ? "MALE" : "FEMALE";
}
/** The built-in assistant name (a woman's), used until a company picks its own. */
export const DEFAULT_ADVISOR_NAME = "Asha";
/**
 * The name the assistant gives on calls. A male voice still carrying the built-in woman's name
 * ("Asha") introduces itself with the voice's own name ("Rahul") instead; a name the company
 * chose itself is kept.
 */
export function speakingName(advisorName: string, voice: string): string {
  if (
    voiceGender(voice) === "MALE" &&
    advisorName.trim().toLowerCase() === DEFAULT_ADVISOR_NAME.toLowerCase()
  ) {
    const who = voice.split("_")[0]!;
    return who.charAt(0).toUpperCase() + who.slice(1).toLowerCase();
  }
  return advisorName;
}

/** v4 voice names always contain "_" (<name>_<language>_<style>); v3 names never do. */
export function ttsModelForVoice(voice: string): string {
  if (isKoyalVoice(voice)) return KOYAL_TTS_MODEL;
  return voice.includes("_") ? SARVAM_TTS_V4 : SARVAM_TTS_V3;
}

/**
 * Plivo Koyal voices (ADR 0069), named `koyal_<name>_<language>`: the name decides the engine,
 * just as it decides the Sarvam model. Each maps to Plivo's voice id and the voice's own
 * language. Hindi voices also speak English (sent without a language: Koyal detects it), so one
 * voice can carry a whole Hinglish call. Female voices only (our call lines use the female form);
 * Koyal has none for Telugu or Gujarati, and nothing for Malayalam, Punjabi or Odia.
 * Ids from GET /v1/Account/{id}/TTS/Voices/ (checked 7 December 2026); the voice agent keeps the
 * same list in apps/voice-agent/eigen_voice/speech.py (a test checks they match).
 */
export const KOYAL_TTS_MODEL = "koyal-v1";
export const KOYAL_VOICES: Record<string, { id: string; language: string }> = {
  koyal_ritika_hi: { id: "Hiqcy02wuf8a4sCMcdNO", language: "hi" },
  koyal_meera_hi: { id: "6uWzc4xFj31t4jNJUaED", language: "hi" },
  koyal_prerna_en: { id: "3gVUACYdS3ibtu8qPruB", language: "en-IN" },
  koyal_nisha_en: { id: "H25SvwivznBqsIx1R7hX", language: "en-IN" },
  koyal_sanika_mr: { id: "KCWPtNGDMOQ5bI9SiaIm", language: "mr" },
  koyal_shravani_mr: { id: "WqKlYdzJonf6PWElzV6a", language: "mr" },
  koyal_nandhini_ta: { id: "wDPugzmr5HSlFv9MaXk0", language: "ta" },
  koyal_spoorthi_kn: { id: "Ba1rbMwhlf3aXyxKB99Q", language: "kn" },
  koyal_bhavana_kn: { id: "iNhbJlZPe4LFctxRtJPD", language: "kn" },
  koyal_ishani_bn: { id: "GKrPm1RIxbJRv4yYqAxX", language: "bn" },
  koyal_debasmita_bn: { id: "cZncSKHriH32h4IKwAF1", language: "bn" },
};
/** The Koyal voices offered per language (Hindi voices for English too: they speak both). */
export const KOYAL_VOICES_BY_LOCALE: Partial<Record<string, readonly string[]>> = {
  en: ["koyal_ritika_hi", "koyal_meera_hi", "koyal_prerna_en", "koyal_nisha_en"],
  hi: ["koyal_ritika_hi", "koyal_meera_hi"],
  mr: ["koyal_sanika_mr", "koyal_shravani_mr"],
  ta: ["koyal_nandhini_ta"],
  kn: ["koyal_spoorthi_kn", "koyal_bhavana_kn"],
  bn: ["koyal_ishani_bn", "koyal_debasmita_bn"],
};

export function isKoyalVoice(voice: string): boolean {
  return Object.hasOwn(KOYAL_VOICES, voice);
}

/**
 * The language to send to Koyal for a call language: the voice's own language when the call is
 * in it, otherwise none (Koyal detects it, for example English with a Hindi voice).
 */
export function koyalLanguage(voice: string, locale: string): string | undefined {
  const own = KOYAL_VOICES[voice]?.language;
  if (!own) return undefined;
  return own.split("-")[0] === locale ? own : undefined;
}

/** The voices offered for one language: Sarvam v4, then Plivo Koyal, then every Sarvam v3. */
export function voicesForLocale(locale: string): string[] {
  return [
    ...(SARVAM_V4_VOICES[locale] ?? []),
    ...(KOYAL_VOICES_BY_LOCALE[locale] ?? []),
    ...SARVAM_VOICES,
  ];
}

/** The voice to speak a language with: the saved one when it fits, otherwise the default. */
export function resolveVoice(locale: string, saved: string | null | undefined): string {
  const fallback = DEFAULT_VOICES[locale] ?? DEFAULT_VOICES.en!;
  if (
    !saved ||
    saved === LEGACY_DEFAULT_VOICES[locale] ||
    FORMER_DEFAULT_VOICES[locale]?.includes(saved)
  )
    return fallback;
  return voicesForLocale(locale).includes(saved) ? saved : fallback;
}

/** Minutes between two AI calls to the same person (a call that failed on our side before they
 * answered does not count). */
export const CALL_COOLDOWN_MINUTES = 10;

export const SPEECH_WARMTH_VALUES = ["calm", "warm", "energetic"] as const;
export const VAD_SENSITIVITY_VALUES = ["low", "normal", "high"] as const;
export const NOISE_PROFILE_VALUES = ["quiet", "phone", "noisy"] as const;

export const voiceSettingsSchema = z.object({
  /** Voice name per language (Sarvam Bulbul speakers). */
  voices: z.partialRecord(z.enum(LOCALE_CODES), z.string()),
  /** Opening line per language; empty = the built-in one (company, AI, recording). */
  openingLine: z.partialRecord(z.enum(LOCALE_CODES), z.string()),
  recordingEnabled: z.boolean(),
  /** Recorded calls say so in the opening (ADR 0083). */
  recordingNotice: z.boolean().default(true),
  recordingRetentionDays: z.number().int(),
  maxCallMinutes: z.number().int(),
  silencePromptSeconds: z.number().int(),
  silenceMaxPrompts: z.number().int(),
  pronunciations: z.array(pronunciationSchema),
  transferList: z.array(transferTargetSchema),
  speechSpeed: z.number().min(0.75).max(1.3).default(1.0),
  speechWarmth: z.enum(SPEECH_WARMTH_VALUES).default("warm"),
  vadSensitivity: z.enum(VAD_SENSITIVITY_VALUES).default("normal"),
  noiseProfile: z.enum(NOISE_PROFILE_VALUES).default("phone"),
  /** May the AI talk about specific homes on calls (off: requirement and the team's call). */
  propertyTalk: z.boolean().default(false),
  /** Read-only: the fillers per language (prompts/advisor/<version>/voice/fillers). */
  fillers: z.record(z.string(), z.array(z.string())),
  /** Read-only: what the voice agent uses. */
  usingFakeSpeech: z.boolean(),
  liveKitConfigured: z.boolean(),
});
export type VoiceSettings = z.infer<typeof voiceSettingsSchema>;

export const voiceSettingsBodySchema = z.object({
  voices: z.partialRecord(z.enum(LOCALE_CODES), z.string().trim().min(1).max(60)),
  openingLine: z.partialRecord(z.enum(LOCALE_CODES), z.string().trim().max(300)),
  recordingEnabled: z.boolean(),
  recordingNotice: z.boolean().default(true),
  recordingRetentionDays: z.number().int().min(1).max(3650),
  maxCallMinutes: z.number().int().min(2).max(60),
  silencePromptSeconds: z.number().int().min(3).max(30),
  silenceMaxPrompts: z.number().int().min(1).max(5),
  pronunciations: z.array(pronunciationSchema).max(200),
  transferList: z.array(transferTargetSchema).max(50),
  speechSpeed: z.number().min(0.75).max(1.3).default(1.0),
  speechWarmth: z.enum(SPEECH_WARMTH_VALUES).default("warm"),
  vadSensitivity: z.enum(VAD_SENSITIVITY_VALUES).default("normal"),
  noiseProfile: z.enum(NOISE_PROFILE_VALUES).default("phone"),
  propertyTalk: z.boolean().default(false),
});

export const turnMetricsSchema = z.object({
  endOfSpeechMs: z.number().int().nullable().optional(),
  turnDecisionMs: z.number().int().nullable().optional(),
  sttFinalMs: z.number().int().nullable(),
  llmFirstTokenMs: z.number().int().nullable(),
  groundingMs: z.number().int().nullable(),
  ttsFirstAudioMs: z.number().int().nullable(),
  networkMs: z.number().int().nullable().optional(),
  callerSideMs: z.number().int().nullable().optional(),
  totalMs: z.number().int().nullable(),
});
export type TurnMetrics = z.infer<typeof turnMetricsSchema>;

export const callTurnSchema = z.object({
  seq: z.number().int(),
  speaker: z.enum(CALL_SPEAKERS),
  text: z.string(),
  locale: z.string().nullable(),
  /** Milliseconds from the start of the call. */
  atMs: z.number().int(),
  metrics: turnMetricsSchema.nullable(),
  grounding: z.string().nullable(),
  playbookStage: z.string().nullable().optional(),
  bargeIn: z.boolean().optional(),
  tools: z.array(z.object({ name: z.string(), ok: z.boolean(), ms: z.number().int() })),
});

export const callCostSchema = z.object({
  telephonyMinor: paise,
  sttMinor: paise,
  ttsMinor: paise,
  modelMinor: paise,
  totalMinor: paise,
});

export const callSummarySchema = z.object({
  id: z.uuid(),
  direction: z.enum(CALL_DIRECTIONS),
  mode: z.enum(CALL_MODES),
  status: z.enum(CALL_STATUSES),
  outcome: z.enum(CALL_OUTCOMES).nullable(),
  failureReason: z.string().nullable().optional(),
  fromNumber: z.string().nullable(),
  toNumber: z.string().nullable(),
  contact: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  phoneNumberId: z.uuid().nullable(),
  startedAt: iso,
  durationSeconds: z.number().int().nullable(),
  languages: z.array(z.string()),
  testMode: z.boolean(),
  costMinor: paise,
  qualityScore: z.number().int().nullable().optional(),
  needsCoaching: z.boolean().optional(),
});
export type CallSummary = z.infer<typeof callSummarySchema>;

export const qualityBreakdownSchema = z.object({
  greetingAndDisclosure: z.number().int().min(0).max(15),
  noRepeatQuestions: z.number().int().min(0).max(15),
  languageMatch: z.number().int().min(0).max(15),
  groundingAndAccuracy: z.number().int().min(0).max(20),
  clearNextStep: z.number().int().min(0).max(15),
  warmthAndConciseness: z.number().int().min(0).max(10),
  compliance: z.number().int().min(0).max(10),
});
export type QualityBreakdown = z.infer<typeof qualityBreakdownSchema>;

export const callDetailSchema = callSummarySchema.extend({
  endedAt: iso.nullable(),
  summary: z.string().nullable(),
  nextStep: z.string().nullable(),
  recordingState: z.enum(RECORDING_STATES),
  hasRecording: z.boolean(),
  transcript: z.array(callTurnSchema),
  handover: z
    .object({
      reason: z.string(),
      target: z.string().nullable(),
      result: z.string(),
    })
    .nullable(),
  cost: callCostSchema,
  failureReason: z.string().nullable(),
  afterCallDone: z.boolean(),
  advisorSessionId: z.uuid().nullable(),
  playbookGoal: z.string().nullable().optional(),
  playbookStage: z.string().nullable().optional(),
  briefing: z.record(z.string(), z.unknown()).nullable().optional(),
  qualityScore: z.number().int().nullable().optional(),
  qualityBreakdown: qualityBreakdownSchema.nullable().optional(),
  coachingNotes: z.string().nullable().optional(),
  needsCoaching: z.boolean().optional(),
  latencyP50Ms: z.number().int().nullable().optional(),
  latencyP95Ms: z.number().int().nullable().optional(),
  /** Caller lines heard a second time (ADR 0086): words in that second listen, and how many
   * the live speech-to-text got wrong. Null when no line was measured. */
  hearing: z
    .object({ lines: z.number().int(), words: z.number().int(), edits: z.number().int() })
    .nullable()
    .optional(),
});
export type CallDetail = z.infer<typeof callDetailSchema>;

export const callListQuerySchema = z.object({
  direction: z.enum(CALL_DIRECTIONS).optional(),
  outcome: z.enum(CALL_OUTCOMES).optional(),
  phoneNumberId: z.uuid().optional(),
  contactId: z.uuid().optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  testMode: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export const canCallResultSchema = z.object({
  allowed: z.boolean(),
  /** Machine reason from canContact or the number check. */
  reason: z.string(),
  purpose: z.enum(["SERVICE", "MARKETING"]),
  callingNumber: z.string().nullable(),
  /** CALLED_RECENTLY: when the next AI call to this person is allowed. */
  retryAt: z.iso.datetime().nullable().optional(),
});
export type CanCallResult = z.infer<typeof canCallResultSchema>;

export const stagePercentileSchema = z.object({
  p50: z.number().nullable(),
  p90: z.number().nullable(),
  p95: z.number().nullable(),
  n: z.number().int(),
});
export type StagePercentile = z.infer<typeof stagePercentileSchema>;

export const voiceHealthSchema = z.object({
  days: z.number().int(),
  calls: z.number().int(),
  turns: z.number().int(),
  percentiles: z.record(z.string(), stagePercentileSchema),
  byLocale: z.record(z.string(), z.record(z.string(), stagePercentileSchema)).default({}),
  byProvider: z.record(z.string(), z.record(z.string(), stagePercentileSchema)).default({}),
  alerts: z
    .array(
      z.object({
        kind: z.string(),
        severity: z.enum(["LOW", "MEDIUM", "HIGH"]),
        message: z.string(),
      }),
    )
    .default([]),
  costPerMinute: z
    .array(
      z.object({
        profile: z.string(),
        minutes: z.number(),
        sttPaisePerMin: z.number(),
        ttsPaisePerMin: z.number(),
        modelPaisePerMin: z.number(),
        telephonyPaisePerMin: z.number(),
        totalPaisePerMin: z.number(),
      }),
    )
    .default([]),
  failures: z.record(z.string(), z.number().int()),
  targets: z.object({ p50Ms: z.number().int(), p95Ms: z.number().int() }),
});
export type VoiceHealth = z.infer<typeof voiceHealthSchema>;

/** Latency targets for "caller stops talking -> agent starts talking" (p50 <= 800 ms, p95 <= 1300 ms). */
export const VOICE_LATENCY_TARGETS = { p50Ms: 800, p95Ms: 1300 } as const;

/** The person a voice belongs to: "shubh" for both "shubh_enhi_companion" and v3 "shubh". */
export function voicePerson(voice: string): string {
  const parts = voice.toLowerCase().split("_");
  return (isKoyalVoice(voice) ? parts[1] : parts[0]) ?? voice;
}

/** Whether a voice can speak a language (enhi voices speak English and Hindi, v3 voices all). */
export function voiceSpeaks(voice: string, locale: string): boolean {
  return voicesForLocale(locale).includes(voice);
}

/**
 * The voice for every language of ONE call, so the caller always hears the same person
 * (ADR 0071). The call's first language decides the main voice; for another language it keeps:
 * 1. the main voice, if it speaks that language (Shubh's Hinglish voice speaks English and Hindi);
 * 2. the same person's voice in that language (Roopa English, then Roopa Hindi);
 * 3. a voice of the same gender: the company's choice for that language, else its default,
 *    else the first natural (v4 or Koyal) voice of that gender;
 * 4. the same person's older v3 voice (any language), else any v3 voice of that gender.
 * The gender never changes mid-call: the call lines and the Hindi verb forms follow it.
 */
export function callVoices(
  startLocale: string,
  saved: Partial<Record<string, string>>,
): Record<string, string> {
  const main = resolveVoice(startLocale, saved[startLocale]);
  const person = voicePerson(main);
  const gender = voiceGender(main);
  const pick = (locale: string): string => {
    if (locale === startLocale || voiceSpeaks(main, locale)) return main;
    const natural = [
      ...(SARVAM_V4_VOICES[locale] ?? []),
      ...(KOYAL_VOICES_BY_LOCALE[locale] ?? []),
    ];
    const samePerson = natural.find((v) => voicePerson(v) === person);
    if (samePerson) return samePerson;
    const chosen = resolveVoice(locale, saved[locale]);
    const sameGender = [chosen, DEFAULT_VOICES[locale] ?? "", ...natural].find(
      (v) => v && voiceSpeaks(v, locale) && voiceGender(v) === gender,
    );
    if (sameGender) return sameGender;
    const older: readonly string[] = SARVAM_VOICES;
    return (
      older.find((v) => v === person) ?? older.find((v) => voiceGender(v) === gender) ?? chosen
    );
  };
  return Object.fromEntries(Object.keys(DEFAULT_VOICES).map((l) => [l, pick(l)]));
}

/**
 * Call quality (ADR 0088): the automatic flags (ADR 0085, "AUTO_") and the call judge's tags
 * (ADR 0087, "AI_") counted per problem, language and prompt version, and the worst calls.
 * How much each problem counts toward a call's score; anything not listed counts 1.
 */
export const QUALITY_TAG_WEIGHT: Readonly<Record<string, number>> = {
  AUTO_NO_REPLY: 3,
  AUTO_FAILURE: 3,
  AI_MADE_UP: 3,
  AI_CALLER_UNHAPPY: 3,
  AI_MISSED_PERSON: 3,
  AUTO_LONG_WAIT: 2,
  AI_WRONG_LANGUAGE: 2,
  AI_IGNORED_CALLER: 2,
  AI_MISUNDERSTOOD: 2,
  AI_PUSHY: 2,
};
/** Marks a reviewed call (its notes hold the verdict); not a problem. */
export const QUALITY_VERDICT_TAG = "AI_REVIEWED";

/** Is this review tag a problem the system found (not a person's tag, not the verdict)? */
export function isQualityProblem(tag: string, reviewerUserId: string | null): boolean {
  return (
    reviewerUserId === null &&
    tag !== QUALITY_VERDICT_TAG &&
    (tag.startsWith("AUTO_") || tag.startsWith("AI_"))
  );
}

/** A call's score: the weights of its problems added up (0 = nothing found). */
export function callProblemScore(tags: readonly string[]): number {
  return tags.reduce((sum, tag) => sum + (QUALITY_TAG_WEIGHT[tag] ?? 1), 0);
}

const qualityGroupSchema = z.object({
  key: z.string(),
  calls: z.number().int(),
  /** Calls with at least one problem. */
  callsWithProblems: z.number().int(),
  problems: z.number().int(),
});

export const voiceQualitySchema = z.object({
  days: z.number().int(),
  /** Ended calls in the period where the caller spoke. */
  calls: z.number().int(),
  /** Of those, calls the judge reviewed. */
  reviewed: z.number().int(),
  callsWithProblems: z.number().int(),
  /** Per problem: how many calls had it, and how often it happened. Most calls first. */
  byProblem: z.array(
    z.object({ tag: z.string(), calls: z.number().int(), count: z.number().int() }),
  ),
  /** Per call language (its first language), with hearing measured on its caller lines. */
  byLanguage: z.array(
    qualityGroupSchema.extend({ hearingWords: z.number().int(), hearingEdits: z.number().int() }),
  ),
  /** Per advisor prompt version ("v19@<hash>"; "unknown" for calls before it was recorded). */
  byPromptVersion: z.array(qualityGroupSchema),
  /** The 5 calls with the highest score, worst first; only calls with a problem. */
  worst: z.array(
    z.object({
      callId: z.uuid(),
      startedAt: z.string(),
      language: z.string().nullable(),
      durationSeconds: z.number().int().nullable(),
      testMode: z.boolean(),
      score: z.number().int(),
      problems: z.array(z.object({ tag: z.string(), turnSeq: z.number().int().nullable() })),
      verdict: z.string().nullable(),
    }),
  ),
});
export type VoiceQuality = z.infer<typeof voiceQualitySchema>;

export interface QualityCallInput {
  id: string;
  startedAt: Date;
  languages: readonly string[];
  promptVersion: string | null;
  durationSeconds: number | null;
  testMode: boolean;
  tags: ReadonlyArray<{
    tag: string;
    turnSeq: number | null;
    notes: string | null;
    reviewerUserId: string | null;
  }>;
  /** Measured caller lines only (ADR 0086). */
  hearing: ReadonlyArray<{ words: number; edits: number }>;
}

/** The quality page's numbers from the period's calls (see voiceQualitySchema). */
export function summarizeQuality(days: number, calls: readonly QualityCallInput[]): VoiceQuality {
  const byProblem = new Map<string, { calls: number; count: number }>();
  type Group = z.infer<typeof qualityGroupSchema> & { hearingWords: number; hearingEdits: number };
  const byLanguage = new Map<string, Group>();
  const byVersion = new Map<string, Group>();
  const group = (map: Map<string, Group>, key: string) => {
    let g = map.get(key);
    if (!g) {
      g = { key, calls: 0, callsWithProblems: 0, problems: 0, hearingWords: 0, hearingEdits: 0 };
      map.set(key, g);
    }
    return g;
  };
  let reviewed = 0;
  let callsWithProblems = 0;
  const scored: VoiceQuality["worst"] = [];
  for (const c of calls) {
    const problems = c.tags.filter((t) => isQualityProblem(t.tag, t.reviewerUserId));
    const verdict = c.tags.find((t) => t.reviewerUserId === null && t.tag === QUALITY_VERDICT_TAG);
    if (verdict) reviewed += 1;
    if (problems.length) callsWithProblems += 1;
    for (const tag of new Set(problems.map((p) => p.tag))) {
      const p = byProblem.get(tag) ?? { calls: 0, count: 0 };
      p.calls += 1;
      p.count += problems.filter((x) => x.tag === tag).length;
      byProblem.set(tag, p);
    }
    const language = c.languages[0] ?? null;
    const version = c.promptVersion ?? "unknown";
    for (const g of [group(byLanguage, language ?? "unknown"), group(byVersion, version)]) {
      g.calls += 1;
      g.problems += problems.length;
      if (problems.length) g.callsWithProblems += 1;
    }
    const lang = group(byLanguage, language ?? "unknown");
    for (const h of c.hearing) {
      lang.hearingWords += h.words;
      lang.hearingEdits += Math.min(h.edits, h.words);
    }
    const score = callProblemScore(problems.map((p) => p.tag));
    if (score > 0) {
      scored.push({
        callId: c.id,
        startedAt: c.startedAt.toISOString(),
        language,
        durationSeconds: c.durationSeconds,
        testMode: c.testMode,
        score,
        problems: [...problems]
          .sort((a, b) => (a.turnSeq ?? 0) - (b.turnSeq ?? 0))
          .map((p) => ({ tag: p.tag, turnSeq: p.turnSeq })),
        verdict: verdict?.notes ?? null,
      });
    }
  }
  const bySize = (a: Group, b: Group) => b.calls - a.calls || a.key.localeCompare(b.key);
  return {
    days,
    calls: calls.length,
    reviewed,
    callsWithProblems,
    byProblem: [...byProblem.entries()]
      .map(([tag, v]) => ({ tag, ...v }))
      .sort((a, b) => b.calls - a.calls || b.count - a.count || a.tag.localeCompare(b.tag)),
    byLanguage: [...byLanguage.values()].sort(bySize),
    byPromptVersion: [...byVersion.values()]
      .sort(bySize)
      .map(({ key, calls, callsWithProblems, problems }) => ({
        key,
        calls,
        callsWithProblems,
        problems,
      })),
    worst: scored
      .sort((a, b) => b.score - a.score || b.startedAt.localeCompare(a.startedAt))
      .slice(0, 5),
  };
}

/** A replay test (ADR 0089): a bad moment of a call, replayed against new advisor versions. */
export const replayCaseSchema = z.object({
  id: z.uuid(),
  callId: z.uuid(),
  callStartedAt: z.string(),
  turnSeq: z.number().int(),
  tag: z.string(),
  expectation: z.string().nullable(),
  lastVersion: z.string().nullable(),
  lastPassed: z.boolean().nullable(),
  lastWhy: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ReplayCase = z.infer<typeof replayCaseSchema>;
