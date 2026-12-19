import {
  changeRequirement,
  createEnquiry,
  learnEnquiryPurpose,
  callbackTimeLabel,
  callbackTimeProblem,
  emitEvent,
  learnFormOfAddress,
  recordConsent,
  type TenantTx,
} from "@eigen/db";
import {
  ENQUIRY_PURPOSES,
  FINANCING,
  FORMS_OF_ADDRESS,
  formatIndianWords,
  money,
  POSSESSION_TIMELINES,
  READINESS,
  type Requirement,
  sqftToHundredths,
  UNIT_TYPES,
} from "@eigen/shared";
import { z } from "zod";
import { defineTool, type ToolContext, ToolFailure } from "./types.ts";

export const HANDOVER_REASONS = [
  "CUSTOMER_ASKED",
  "LEGAL_OR_TAX",
  "COMPLAINT",
  "ANGRY",
  "HIGH_VALUE",
  "UNSURE",
  "OUT_OF_SCOPE",
  "OTHER",
] as const;

export const requirementInput = z.object({
  budgetMinRupees: z.number().int().min(0).max(1e10).optional(),
  budgetMaxRupees: z.number().int().min(0).max(1e10).optional(),
  rentMinRupees: z.number().int().min(0).max(1e8).optional(),
  rentMaxRupees: z.number().int().min(0).max(1e8).optional(),
  unitTypes: z.array(z.enum(UNIT_TYPES)).max(6).optional(),
  localities: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
  cities: z.array(z.string().trim().min(1).max(80)).max(5).optional(),
  areaMinSqft: z.number().min(0).max(100000).optional(),
  areaMaxSqft: z.number().min(0).max(100000).optional(),
  possession: z.enum(POSSESSION_TIMELINES).optional(),
  readiness: z.enum(READINESS).optional(),
  financing: z.enum(FINANCING).optional(),
});
export type RequirementInput = z.infer<typeof requirementInput>;

/** What a call or chat learns beyond the requirement itself (ADR 0076). */
export const callFactsInput = requirementInput.extend({
  /** Buying to live in or as an investment, only when the customer said it. */
  purpose: z.enum(["SELF_USE", "INVESTMENT"]).optional(),
  /** Only when the customer made it plain (how they speak of themselves); never a guess. */
  formOfAddress: z.enum(FORMS_OF_ADDRESS).optional(),
});
export type CallFactsInput = z.infer<typeof callFactsInput>;

export function toRequirement(r: RequirementInput): Requirement {
  const minor = (v?: number) =>
    v === undefined ? undefined : String(BigInt(Math.round(v)) * 100n);
  const out: Requirement = {
    budgetMinMinor: minor(r.budgetMinRupees),
    budgetMaxMinor: minor(r.budgetMaxRupees),
    rentMinMinor: minor(r.rentMinRupees),
    rentMaxMinor: minor(r.rentMaxRupees),
    unitTypes: r.unitTypes,
    localities: r.localities,
    cities: r.cities,
    areaMinHundredths: r.areaMinSqft === undefined ? undefined : sqftToHundredths(r.areaMinSqft),
    areaMaxHundredths: r.areaMaxSqft === undefined ? undefined : sqftToHundredths(r.areaMaxSqft),
    possession: r.possession,
    readiness: r.readiness,
    financing: r.financing,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as Requirement;
}

const leadSource = (ctx: ToolContext) =>
  ctx.session.channel === "WHATSAPP"
    ? { source: "WHATSAPP" as const, sourceDetail: "AI advisor" }
    : ctx.session.channel === "VOICE"
      ? { source: "CALL" as const, sourceDetail: "AI advisor" }
      : { source: "WEBSITE_FORM" as const, sourceDetail: "AI web chat" };

async function openEnquiry(tx: TenantTx, contactId: string) {
  return tx.enquiry.findFirst({
    where: { contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
    orderBy: { createdAt: "desc" },
  });
}

const changeOut = z.object({
  enquiryId: z.string().nullable(),
  created: z.boolean(),
  savedFields: z.array(z.string()),
  /** Values that differ from what the team saved: sent to the owner as suggestions. */
  suggestedFields: z.number(),
});

export const updateRequirements = defineTool({
  name: "update_requirements",
  description:
    "Save what the customer told you: area or city, home type (BHK), ready to move or under construction (readiness), budget, self use or investment (purpose), possession, loan, and formOfAddress (SIR or MAAM) only when it is plain from how they speak of themselves. optionsOnWhatsApp: true only when they said yes to the team sending options on WhatsApp. Empty fields are filled; a value that differs from what the team saved becomes a suggestion for the owner and is never overwritten.",
  input: callFactsInput.extend({ optionsOnWhatsApp: z.boolean().optional() }),
  output: changeOut.extend({ optionsRequested: z.boolean() }),
  permission: "advisor.crm.write",
  needsContact: true,
  needsVerified: false,
  async run(ctx, input) {
    const { optionsOnWhatsApp, ...facts } = input;
    const change = toRequirement(facts);
    const hasFacts =
      Object.keys(change).length > 0 || Boolean(facts.purpose || facts.formOfAddress);
    if (!hasFacts && !optionsOnWhatsApp) throw new ToolFailure("NOTHING_TO_SAVE");
    const contactId = ctx.session.contactId!;
    const saved = hasFacts
      ? await saveCallFacts(ctx.tx, ctx.orgId, contactId, facts, {
          actor: ctx.actor,
          lead: leadSource(ctx),
        })
      : { enquiryId: null, created: false, savedFields: [], suggestedFields: 0 };
    if (!optionsOnWhatsApp) return { ...saved, optionsRequested: false };
    // The team sends the options (through the hub, canContact applies); the advisor never
    // does. Same transaction, so a rolled-back test call asks for nothing.
    const enquiry = await openEnquiry(ctx.tx, contactId);
    const summary = callbackSummary(
      (enquiry?.requirement as Requirement | null) ?? null,
      enquiry?.purpose ?? null,
      enquiry?.purposeConfirmed ?? true,
    );
    await emitEvent(ctx.tx, {
      type: "options.requested",
      organizationId: ctx.orgId,
      payload: { contactId, summary, callerWords: null },
      actor: ctx.actor,
      entity: { type: "contact", id: contactId },
      idempotencyKey: `options.requested:${contactId}:${ctx.customerMessage.id ?? ctx.now.getTime()}`,
    });
    return { ...saved, optionsRequested: true };
  },
});

/**
 * Saves a requirement, the purpose and the form of address for a contact: the live tool and
 * the after-call record share it, so both follow the same rules (never overwrite a person).
 */
export async function saveCallFacts(
  tx: TenantTx,
  orgId: string,
  contactId: string,
  input: CallFactsInput,
  opts: {
    actor: Parameters<typeof changeRequirement>[5];
    lead: { source: "WHATSAPP" | "CALL" | "WEBSITE_FORM"; sourceDetail: string };
  },
) {
  const change = toRequirement(input);
  const savedFields: string[] = [];
  let suggestedFields = 0;
  let enquiry = await openEnquiry(tx, contactId);
  let created = false;
  if (!enquiry && (Object.keys(change).length || input.purpose)) {
    const contact = await tx.contact.findUniqueOrThrow({ where: { id: contactId } });
    const rent = Boolean(change.rentMaxMinor || change.rentMinMinor);
    enquiry = await createEnquiry(
      tx,
      orgId,
      {
        contactId,
        purpose: rent ? "RENT" : input.purpose === "INVESTMENT" ? "BUY_INVESTMENT" : "BUY_SELF_USE",
        purposeConfirmed: rent || Boolean(input.purpose),
        ...opts.lead,
        ownerUserId: contact.ownerUserId,
        channelPartnerFirmId: null,
        requirement: {},
        projectIds: [],
        listingIds: [],
      },
      opts.actor,
    );
    created = true;
    if (input.purpose) savedFields.push("purpose");
  } else if (enquiry && input.purpose) {
    const r = await learnEnquiryPurpose(tx, orgId, enquiry.id, input.purpose, opts.actor);
    if (r === "SAVED") savedFields.push("purpose");
    if (r === "SUGGESTED") suggestedFields += 1;
  }
  if (enquiry && Object.keys(change).length) {
    const result = await changeRequirement(tx, orgId, enquiry.id, change, "AI_ADVISOR", opts.actor);
    savedFields.push(...result.changedFields);
    suggestedFields += result.suggestionIds.length;
  }
  if (input.formOfAddress) {
    if (await learnFormOfAddress(tx, orgId, contactId, input.formOfAddress, opts.actor)) {
      savedFields.push("formOfAddress");
    }
  }
  return { enquiryId: enquiry?.id ?? null, created, savedFields, suggestedFields };
}

const READINESS_WORDS: Record<string, string> = {
  READY_TO_MOVE: "ready to move",
  UNDER_CONSTRUCTION: "under construction",
  EITHER: "ready or under construction",
};
const PURPOSE_WORDS: Record<string, string> = {
  BUY_SELF_USE: "self use",
  BUY_INVESTMENT: "investment",
  RENT: "to rent",
};

/** One line for the person who calls back: what the buyer wants, from the saved enquiry. */
export function callbackSummary(
  requirement: Requirement | null,
  purpose: string | null,
  purposeConfirmed = true,
): string {
  const r = requirement ?? {};
  const parts: string[] = [];
  const bhks = (r.unitTypes ?? []).map((u) => {
    const m = /^BHK(\d)(_5|_PLUS)?$/.exec(u);
    return m ? `${m[1]}${m[2] === "_5" ? ".5" : m[2] === "_PLUS" ? "+" : ""} BHK` : u.toLowerCase();
  });
  if (bhks.length) parts.push(bhks.join(" or "));
  const where = [...(r.localities ?? []), ...(r.cities ?? [])];
  if (where.length) parts.push(`in ${where.join(", ")}`);
  if (r.readiness) parts.push(READINESS_WORDS[r.readiness] ?? r.readiness);
  const words = (v: string | number | bigint | null | undefined) =>
    v === null || v === undefined ? null : formatIndianWords(money(BigInt(v)));
  const lo = words(r.budgetMinMinor);
  const hi = words(r.budgetMaxMinor);
  if (lo && hi) parts.push(`budget ${lo} to ${hi}`);
  else if (hi) parts.push(`budget up to ${hi}`);
  else if (lo) parts.push(`budget from ${lo}`);
  if (purpose && purposeConfirmed) parts.push(PURPOSE_WORDS[purpose] ?? purpose);
  return parts.length
    ? `Looking for ${parts.join(", ")}.`
    : "Requirement not taken yet: please ask what they are looking for.";
}

export const scheduleCallbackTool = defineTool({
  name: "schedule_callback",
  description:
    "Book a call from a person on the team at the time the customer said they are free (India time, with +05:30). Ask them when they are free first; never pick the time yourself. Give their own words for the time too. The time must be between 09:00 and 21:00 and within 14 days; if the tool says the time cannot be used, ask for another time. A second call moves the booked time.",
  input: z.object({
    at: z.iso.datetime({ offset: true }),
    callerWords: z.string().trim().min(1).max(200),
    note: z.string().trim().max(300).optional(),
  }),
  output: z.object({ booked: z.boolean(), at: z.string(), timeLabel: z.string() }),
  permission: "advisor.crm.write",
  needsContact: true,
  needsVerified: false,
  async run(ctx, input) {
    const contactId = ctx.session.contactId!;
    const at = new Date(input.at);
    // The hour must come from the customer (owner, 10 Dec: "call me later" became "today at
    // 6" and "kal shaam" became 6 pm without asking).
    const problem = callbackTimeProblem(at, ctx.now) ?? callbackHourProblem(input.callerWords, at);
    if (problem) {
      const why: Record<string, string> = {
        NO_HOUR_GIVEN:
          "the customer has not said an hour yet; ask them what time suits them, never suggest one",
        LATER_THAN_THEY_SAID:
          "they said BEFORE that hour: book half an hour earlier than it and tell them that time",
        INVALID_TIME: "not a valid time",
        TOO_SOON: "too soon: the team needs at least 10 minutes; ask for a later time",
        TOO_FAR: "more than 14 days away; ask for a time in the next two weeks",
        OUTSIDE_HOURS:
          "the team calls only between 9 in the morning and 9 at night India time; ask for a time in that window",
      };
      throw new ToolFailure(problem, why[problem]);
    }
    const enquiry = await openEnquiry(ctx.tx, contactId);
    const summary = callbackSummary(
      (enquiry?.requirement as Requirement | null) ?? null,
      enquiry?.purpose ?? null,
      enquiry?.purposeConfirmed ?? true,
    );
    // The worker books the task for the right person and tells them (the advisor cannot see
    // the team): same transaction, so a rolled-back test call books nothing.
    await emitEvent(ctx.tx, {
      type: "callback.requested",
      organizationId: ctx.orgId,
      payload: {
        contactId,
        at: at.toISOString(),
        summary: (input.note ? `${summary}\nNote: ${input.note}` : summary).slice(0, 1000),
        callerWords: input.callerWords,
      },
      actor: ctx.actor,
      entity: { type: "contact", id: contactId },
      idempotencyKey: `callback.requested:${contactId}:${at.toISOString()}:${ctx.customerMessage.id ?? ctx.now.getTime()}`,
    });
    return { booked: true, at: at.toISOString(), timeLabel: callbackTimeLabel(at) };
  },
});

export const createEnquiryTool = defineTool({
  name: "create_enquiry",
  description:
    "Record the customer's enquiry (what they want and which projects interest them) so the team can follow up. If an open enquiry exists, it is updated instead of creating a second one.",
  input: z.object({
    purpose: z.enum(ENQUIRY_PURPOSES).default("BUY_SELF_USE"),
    projectIds: z.array(z.uuid()).max(5).default([]),
    requirement: requirementInput.default({}),
  }),
  output: changeOut,
  permission: "advisor.crm.write",
  needsContact: true,
  needsVerified: false,
  async run(ctx, input) {
    const contactId = ctx.session.contactId!;
    const change = toRequirement(input.requirement);
    const existing = await openEnquiry(ctx.tx, contactId);
    if (existing) {
      for (const projectId of input.projectIds) {
        const has = await ctx.tx.enquiryInterest.findFirst({
          where: { enquiryId: existing.id, projectId },
        });
        if (!has && (await ctx.tx.project.findUnique({ where: { id: projectId } }))) {
          await ctx.tx.enquiryInterest.createMany({
            data: [{ organizationId: ctx.orgId, enquiryId: existing.id, projectId }],
          });
        }
      }
      const result = Object.keys(change).length
        ? await changeRequirement(ctx.tx, ctx.orgId, existing.id, change, "AI_ADVISOR", ctx.actor)
        : { changedFields: [], suggestionIds: [] };
      return {
        enquiryId: existing.id,
        created: false,
        savedFields: result.changedFields,
        suggestedFields: result.suggestionIds.length,
      };
    }
    const contact = await ctx.tx.contact.findUniqueOrThrow({ where: { id: contactId } });
    const enquiry = await createEnquiry(
      ctx.tx,
      ctx.orgId,
      {
        contactId,
        purpose: input.purpose,
        ...leadSource(ctx),
        ownerUserId: contact.ownerUserId,
        channelPartnerFirmId: null,
        requirement: {},
        projectIds: input.projectIds,
        listingIds: [],
      },
      ctx.actor,
    );
    const result = Object.keys(change).length
      ? await changeRequirement(ctx.tx, ctx.orgId, enquiry.id, change, "AI_ADVISOR", ctx.actor)
      : { changedFields: [] as string[], suggestionIds: [] as string[] };
    return {
      enquiryId: enquiry.id,
      created: true,
      savedFields: result.changedFields,
      suggestedFields: result.suggestionIds.length,
    };
  },
});

export const recordConsentTool = defineTool({
  name: "record_consent",
  description:
    "Record the customer's own yes or no to being contacted (for example 'yes, send me offers on WhatsApp' or 'stop sending me messages'). Use only when the customer has clearly said it in their latest message; their exact words are stored as evidence.",
  input: z.object({
    channel: z.enum(["WHATSAPP", "SMS", "EMAIL", "CALL"]),
    purpose: z.enum(["MARKETING", "SERVICE"]),
    granted: z.boolean(),
  }),
  output: z.object({
    recorded: z.boolean(),
    channel: z.string(),
    purpose: z.string(),
    status: z.string(),
  }),
  permission: "advisor.crm.write",
  needsContact: true,
  needsVerified: false,
  async run(ctx, input) {
    if (!ctx.customerMessage.id || !ctx.customerMessage.text.trim()) {
      throw new ToolFailure("NO_CUSTOMER_WORDS", "consent needs the customer's own message");
    }
    const status = input.granted ? "GRANTED" : "WITHDRAWN";
    await recordConsent(
      ctx.tx,
      ctx.orgId,
      {
        contactId: ctx.session.contactId!,
        channel: input.channel,
        purpose: input.purpose,
        status,
        source: `AI advisor (${ctx.session.channel.toLowerCase().replace("_", " ")})`,
        evidence: `The customer wrote: "${ctx.customerMessage.text.trim().slice(0, 300)}" (advisor message ${ctx.customerMessage.id}).`,
        recordedAt: ctx.now,
      },
      ctx.actor,
    );
    return { recorded: true, channel: input.channel, purpose: input.purpose, status };
  },
});

export const handoffToHuman = defineTool({
  name: "handoff_to_human",
  description:
    "Pass the conversation to a person from the team. Use when the customer asks for a person, for legal, tax, loan-eligibility, complaint or refund questions, when the customer is upset, or when you cannot help with the tools you have. Give a short summary and what the customer needs.",
  input: z.object({
    reason: z.enum(HANDOVER_REASONS),
    summary: z.string().max(600).optional(),
    needs: z.string().max(300).optional(),
  }),
  output: z.object({ handedOver: z.boolean() }),
  permission: "advisor.handover",
  needsContact: false,
  needsVerified: false,
  async run(ctx, input) {
    ctx.effects.handover = {
      reason: input.reason,
      summary: input.summary?.trim() || null,
      needs: input.needs?.trim() || null,
    };
    return { handedOver: true };
  },
});

const HOUR_WORDS: Record<string, number> = {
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
  noon: 12,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  che: 6,
  chh: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
  gyarah: 11,
  barah: 12,
  baarah: 12,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पांच: 5,
  पाँच: 5,
  छह: 6,
  छः: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
  ग्यारह: 11,
  बारह: 12,
  dopahar: 12,
  दोपहर: 12,
};

const MONTHS =
  "jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december|जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर";
/** A day of the month, not an hour: "16th", "15 December", "Dec 15", "15 tarikh". */
const DATE_NUMBER = new RegExp(
  // Letters on either side are checked with \\p{L}: \\b does not see Devanagari letters.
  `(?<![\\p{L}\\d])(\\d{1,2}\\s*(st|nd|rd|th|${MONTHS}|tarikh|tareekh|तारीख)|(${MONTHS})\\s*\\d{1,2})(?![\\p{L}\\p{M}\\d])`,
  "giu",
);
/** Words that make a number a time of day ("6 baje", "6 pm", "evening 6", "6:00"). */
const TIME_CUE =
  /\b(am|pm|a\.m\.|p\.m\.|o'?clock|baje|bje|morning|evening|night|afternoon|noon|subah|shaam|sham|raat|dopahar)\b|बजे|सुबह|शाम|रात|दोपहर|\d:\d/iu;
/** Words for the minutes past the hour: "half past", "saade" (x:30), "sava" (x:15), "paune" (x:45). */
const MINUTE_WORDS: Record<number, RegExp> = {
  30: /\b(half|saade|sade|saadhe)\b|साढ़े|साढे/iu,
  15: /\b(quarter past|sava|savaa)\b|सवा/iu,
  45: /\b(quarter to|paune|pone)\b|पौने/iu,
};

/** The hour in "before 4", "4 se pehle", "चार बजे से पहले"; null when they gave no such limit. */
function hourBefore(words: string): number | null {
  const m =
    /\bbefore\s+(?:about\s+|around\s+)?([\p{L}\p{M}]+|\d{1,2})/iu.exec(words) ??
    /(\d{1,2}|[\p{L}\p{M}]+)\s*(?:baje|बजे|o'?clock|pm)?\s*(?:se|ke|से|के)\s*(?:pehle|pahle|पहले)/iu.exec(
      words,
    );
  if (!m) return null;
  const n = /^\d/.test(m[1]!) ? Number(m[1]) : HOUR_WORDS[m[1]!];
  return n && n <= 24 ? n : null;
}

/**
 * NO_HOUR_GIVEN unless the customer's own words name the booked time ("7", "seven", "सात
 * बजे", "6:30", "saade 6"). Owner, 11 Dec (Vinod's call): "coming back to Ahmedabad after 6.
 * 16th. 15." was booked as 6:30 pm. So: a day of the month is never an hour, minutes other than
 * :00 must be said too, and when they give a date without any time word, a bare number is not
 * taken as the hour (the advisor asks what time instead).
 */
export function callbackHourProblem(
  callerWords: string,
  at: Date,
): "NO_HOUR_GIVEN" | "LATER_THAN_THEY_SAID" | null {
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
    timeZone: "Asia/Kolkata",
  }).formatToParts(at);
  const hour24 = Number(parts.find((p) => p.type === "hour")!.value);
  const minute = Number(parts.find((p) => p.type === "minute")!.value);
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const words = callerWords.toLowerCase();
  const hadDate = new RegExp(DATE_NUMBER.source, "iu").test(words);
  const timeWords = words.replace(DATE_NUMBER, " ");
  if (hadDate && !TIME_CUE.test(timeWords)) return "NO_HOUR_GIVEN";
  // "Before 4": any time that day up to then is theirs; 4 itself is too late (18 Dec: "before
  // four o'clock, I need to go to yoga class" was booked at 4:00).
  const limit = hourBefore(timeWords);
  if (limit !== null) {
    const limit24 = limit <= 12 && limit < 9 ? limit + 12 : limit;
    return hour24 + minute / 60 < limit24 ? null : "LATER_THAN_THEY_SAID";
  }
  const said = new Set<number>();
  for (const d of timeWords.match(/\d{1,2}/g) ?? []) said.add(Number(d));
  for (const w of timeWords.split(/[^\p{L}\p{M}]+/u)) {
    const n = HOUR_WORDS[w];
    if (n) said.add(n);
  }
  if (!said.has(hour12) && !said.has(hour24)) return "NO_HOUR_GIVEN";
  if (minute === 0) return null;
  const minuteSaid =
    new RegExp(`(^|[^\\d])${String(minute).padStart(2, "0")}([^\\d]|$)`).test(timeWords) ||
    (MINUTE_WORDS[minute]?.test(timeWords) ?? false);
  return minuteSaid ? null : "NO_HOUR_GIVEN";
}
