import {
  changeRequirement,
  createEnquiry,
  learnEnquiryPurpose,
  learnFormOfAddress,
  recordConsent,
  type TenantTx,
} from "@eigen/db";
import {
  ENQUIRY_PURPOSES,
  FINANCING,
  FORMS_OF_ADDRESS,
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
    "Save what the customer told you: area or city, home type (BHK), ready to move or under construction (readiness), budget, self use or investment (purpose), possession, loan, and formOfAddress (SIR or MAAM) only when it is plain from how they speak of themselves. Empty fields are filled; a value that differs from what the team saved becomes a suggestion for the owner and is never overwritten.",
  input: callFactsInput,
  output: changeOut,
  permission: "advisor.crm.write",
  needsContact: true,
  needsVerified: false,
  async run(ctx, input) {
    const change = toRequirement(input);
    if (!Object.keys(change).length && !input.purpose && !input.formOfAddress) {
      throw new ToolFailure("NOTHING_TO_SAVE");
    }
    return saveCallFacts(ctx.tx, ctx.orgId, ctx.session.contactId!, input, {
      actor: ctx.actor,
      lead: leadSource(ctx),
    });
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
