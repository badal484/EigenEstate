import { z } from "zod";
import { LOCALE_CODES } from "../locales.ts";
import { phoneSchema } from "../phone.ts";
import { calendarDateSchema } from "../time.ts";
import {
  ACTIVITY_TYPES,
  ATTRIBUTION_KINDS,
  BOOKING_STATUSES,
  CONSENT_STATUSES,
  CONTACT_CHANNELS,
  CONTACT_PURPOSES,
  CONTACT_TYPES,
  DUPLICATE_MODES,
  ENQUIRY_PURPOSES,
  FORMS_OF_ADDRESS,
  ENQUIRY_STATUSES,
  FACINGS,
  FIRM_STATUSES,
  FURNISHINGS,
  HOLD_STATUSES,
  IMPORT_KINDS,
  IMPORT_STATUSES,
  LEAD_SOURCES,
  LISTING_KINDS,
  LISTING_STATUSES,
  MANAGER_SCOPES,
  MANDATE_TYPES,
  MEDIA_KINDS,
  MILESTONE_DUE_RULES,
  PAYMENT_PLAN_KINDS,
  PROJECT_RELATIONSHIPS,
  PROJECT_STATUSES,
  REQUIREMENT_SOURCES,
  SITE_VISIT_STATUSES,
  STAGE_TYPES,
  TASK_PRIORITIES,
  UNIT_STATUSES,
  UNIT_TYPES,
} from "./enums.ts";
import { CONTACT_DECISION_REASONS } from "./contact-rules.ts";
import { requirementSchema } from "./requirements.ts";

/**
 * Request and response shapes of the CRM API (/api/v1/crm/...). Shared by the API
 * (validation + OpenAPI docs) and the web app (types). Amounts are paise as digit strings,
 * areas are hundredths of a square foot, dates are "YYYY-MM-DD", times are ISO strings.
 */

export const amountSchema = z.string().regex(/^\d+$/, "Amount in paise as a whole number");
const text = (max: number) => z.string().trim().max(max);
const name = z.string().trim().min(1).max(200);
const iso = z.string();
export const localizedTextSchema = z.partialRecord(z.enum(LOCALE_CODES), z.string().max(10_000));
export const okSchema = z.object({ ok: z.literal(true) });
export const idParamsSchema = z.object({ id: z.uuid() });
export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const pagedSchema = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.number().int() });

// ---------------------------------------------------------------- settings, teams, pipeline

export const crmSettingsSchema = z.object({
  quietEndsMinute: z.number().int().min(0).max(1440),
  quietStartsMinute: z.number().int().min(0).max(1440),
  avoidDays: z.array(z.number().int().min(0).max(6)).max(7),
  maxMarketingPerWeek: z.number().int().min(0).max(50),
  holdHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 30),
  protectionDays: z.number().int().min(1).max(365),
  siteVisitReminderMinutes: z
    .number()
    .int()
    .min(10)
    .max(24 * 60 * 3),
});
export type CrmSettingsDto = z.infer<typeof crmSettingsSchema>;

/** "Leads we add are consented" (ADR 0072): read by anyone who sees contacts. */
export const consentOnAddSchema = z.object({
  enabled: z.boolean(),
  /** Who turned it on and when (null while off or never turned on). */
  confirmedByUserId: z.uuid().nullable(),
  confirmedAt: z.iso.datetime().nullable(),
});
export type ConsentOnAddDto = z.infer<typeof consentOnAddSchema>;
/** Turning it on needs `confirm: true`: the owner confirms the people they add agreed. */
export const consentOnAddBodySchema = z
  .object({ enabled: z.boolean(), confirm: z.boolean().optional() })
  .refine((b) => !b.enabled || b.confirm === true, { message: "confirm required" });

export const teamSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  memberUserIds: z.array(z.uuid()),
});
export const teamBodySchema = z.object({
  name,
  memberUserIds: z.array(z.uuid()).max(500).default([]),
});
export const memberCrmScopeBodySchema = z.object({
  managerScope: z.enum(MANAGER_SCOPES).optional(),
  channelPartnerFirmId: z.uuid().nullable().optional(),
});

export const pipelineStageSchema = z.object({
  id: z.uuid(),
  key: z.string().nullable(),
  name: localizedTextSchema,
  type: z.enum(STAGE_TYPES),
  position: z.number().int(),
  probability: z.number().int(),
  isActive: z.boolean(),
});
export const pipelineBodySchema = z.object({
  stages: z
    .array(
      z.object({
        id: z.uuid().optional(),
        key: z.string().nullable().optional(),
        name: localizedTextSchema.default({}),
        type: z.enum(STAGE_TYPES),
        probability: z.number().int().min(0).max(100).default(0),
        isActive: z.boolean().default(true),
      }),
    )
    .min(2)
    .max(30),
});

export const assignmentRuleSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  isActive: z.boolean(),
  position: z.number().int(),
  userIds: z.array(z.uuid()),
  projectId: z.uuid().nullable(),
  locale: z.string().nullable(),
  city: z.string().nullable(),
  assignedCount: z.number().int(),
});
export const assignmentRuleBodySchema = z.object({
  name,
  isActive: z.boolean().default(true),
  position: z.number().int().min(0).max(1000).default(0),
  userIds: z.array(z.uuid()).min(1).max(200),
  projectId: z.uuid().nullable().default(null),
  locale: z.enum(LOCALE_CODES).nullable().default(null),
  city: text(80).nullable().default(null),
});

// ---------------------------------------------------------------- properties

export const projectBodySchema = z.object({
  name,
  developerName: text(200).nullable().default(null),
  reraNumber: text(80).nullable().default(null),
  state: text(80).nullable().default(null),
  city: z.string().trim().min(1).max(80),
  locality: text(120).nullable().default(null),
  address: text(500).nullable().default(null),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  status: z.enum(PROJECT_STATUSES).default("UNDER_CONSTRUCTION"),
  possessionDate: calendarDateSchema.nullable().default(null),
  amenities: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
  description: localizedTextSchema.default({}),
  relationship: z.enum(PROJECT_RELATIONSHIPS).default("OWN"),
  mandateStart: calendarDateSchema.nullable().default(null),
  mandateEnd: calendarDateSchema.nullable().default(null),
  commissionTerms: text(2000).nullable().default(null),
});
export type ProjectBody = z.input<typeof projectBodySchema>;
export const projectSchema = projectBodySchema.extend({
  id: z.uuid(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  possessionDate: z.string().nullable(),
  mandateStart: z.string().nullable(),
  mandateEnd: z.string().nullable(),
  unitCounts: z.partialRecord(z.enum(UNIT_STATUSES), z.number().int()),
  createdAt: iso,
});
export type ProjectDto = z.infer<typeof projectSchema>;

export const towerBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  floors: z.number().int().min(0).max(300).nullable().default(null),
});
export const towerSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  name: z.string(),
  floors: z.number().int().nullable(),
});

export const unitBodySchema = z.object({
  towerId: z.uuid().nullable().default(null),
  unitNumber: z.string().trim().min(1).max(40),
  floor: z.number().int().min(-5).max(300).default(0),
  unitType: z.enum(UNIT_TYPES),
  carpetAreaHundredths: z.number().int().min(1).max(100_000_000),
  facing: z.enum(FACINGS).nullable().default(null),
  parkingSlots: z.number().int().min(0).max(20).default(0),
  status: z.enum(["AVAILABLE", "NOT_FOR_SALE"]).default("AVAILABLE"),
});
export const unitSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  projectName: z.string(),
  towerId: z.uuid().nullable(),
  towerName: z.string().nullable(),
  unitNumber: z.string(),
  floor: z.number().int(),
  unitType: z.enum(UNIT_TYPES),
  carpetAreaHundredths: z.number().int(),
  facing: z.enum(FACINGS).nullable(),
  parkingSlots: z.number().int(),
  status: z.enum(UNIT_STATUSES),
  priceOverrideMinor: amountSchema.nullable(),
  priceOverrideReason: z.string().nullable(),
  version: z.number().int(),
});
export type UnitDto = z.infer<typeof unitSchema>;
export const unitStatusBodySchema = z.object({
  status: z.enum(["AVAILABLE", "NOT_FOR_SALE", "SOLD"]),
  version: z.number().int(),
});
export const priceOverrideBodySchema = z.object({
  /** Price before GST in paise; null removes the override. */
  priceMinor: amountSchema.nullable(),
  reason: z.string().trim().min(3).max(500),
});

export const priceListBodySchema = z.object({
  name: text(120).nullable().default(null),
  effectiveFrom: calendarDateSchema,
  baseRateMinorPerSqft: amountSchema,
  floorRiseMinorPerSqftPerFloor: amountSchema.default("0"),
  floorRiseFromFloor: z.number().int().min(0).max(300).default(0),
  plcMinorPerSqft: z.partialRecord(z.enum(FACINGS), amountSchema).default({}),
  parkingMinorEach: amountSchema.default("0"),
  otherCharges: z
    .array(z.object({ label: z.string().trim().min(1).max(120), amountMinor: amountSchema }))
    .max(30)
    .default([]),
  gstRateBps: z.number().int().min(0).max(2800).default(500),
});
export const priceListSchema = priceListBodySchema.extend({
  id: z.uuid(),
  projectId: z.uuid(),
  version: z.number().int(),
  name: z.string().nullable(),
  createdAt: iso,
});

export const costLineSchema = z.object({
  kind: z.enum(["BASIC", "FLOOR_RISE", "PLC", "PARKING", "OTHER", "GST"]),
  label: z.string(),
  amountMinor: amountSchema,
});
export const costSheetSchema = z.object({
  lines: z.array(costLineSchema),
  subtotalMinor: amountSchema,
  gstMinor: amountSchema,
  totalMinor: amountSchema,
});
export const unitPriceSchema = z.object({
  unitId: z.uuid(),
  priceListId: z.uuid().nullable(),
  priceListVersion: z.number().int().nullable(),
  overridden: z.boolean(),
  overrideReason: z.string().nullable(),
  costSheet: costSheetSchema,
});

export const milestoneBodySchema = z.object({
  name: localizedTextSchema,
  percentBps: z.number().int().min(1).max(10_000),
  dueRule: z.enum(MILESTONE_DUE_RULES),
  dueDays: z.number().int().min(0).max(3650).nullable().default(null),
  dueDate: calendarDateSchema.nullable().default(null),
  stageName: text(120).nullable().default(null),
});
export const paymentPlanBodySchema = z.object({
  name,
  kind: z.enum(PAYMENT_PLAN_KINDS),
  isActive: z.boolean().default(true),
  milestones: z.array(milestoneBodySchema).min(1).max(60),
});
export const paymentPlanSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  name: z.string(),
  kind: z.enum(PAYMENT_PLAN_KINDS),
  isActive: z.boolean(),
  milestones: z.array(milestoneBodySchema.extend({ id: z.uuid(), position: z.number().int() })),
});

export const crmFileSchema = z.object({
  id: z.uuid(),
  kind: z.enum(MEDIA_KINDS),
  locale: z.string().nullable(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  createdAt: iso,
});

export const listingBodySchema = z.object({
  kind: z.enum(LISTING_KINDS),
  title: name,
  ownerContactId: z.uuid().nullable().default(null),
  agentUserId: z.uuid().nullable().default(null),
  address: text(500).nullable().default(null),
  locality: text(120).nullable().default(null),
  city: z.string().trim().min(1).max(80),
  unitType: z.enum(UNIT_TYPES),
  carpetAreaHundredths: z.number().int().min(1).nullable().default(null),
  askingPriceMinor: amountSchema.nullable().default(null),
  monthlyRentMinor: amountSchema.nullable().default(null),
  depositMinor: amountSchema.nullable().default(null),
  availableFrom: calendarDateSchema.nullable().default(null),
  furnishing: z.enum(FURNISHINGS).nullable().default(null),
  status: z.enum(LISTING_STATUSES).default("ACTIVE"),
  mandateType: z.enum(MANDATE_TYPES).default("NONE"),
  mandateStart: calendarDateSchema.nullable().default(null),
  mandateEnd: calendarDateSchema.nullable().default(null),
});
export const listingSchema = listingBodySchema.extend({
  id: z.uuid(),
  availableFrom: z.string().nullable(),
  mandateStart: z.string().nullable(),
  mandateEnd: z.string().nullable(),
  createdAt: iso,
});
export type ListingDto = z.infer<typeof listingSchema>;

// ---------------------------------------------------------------- contacts and consent

export const contactBodySchema = z.object({
  name,
  phones: z
    .array(
      z.object({
        phone: phoneSchema,
        label: text(40).nullable().optional(),
        isPrimary: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(10),
  emails: z
    .array(z.object({ email: z.email().max(254), label: text(40).nullable().optional() }))
    .max(10)
    .default([]),
  types: z.array(z.enum(CONTACT_TYPES)).max(10).default([]),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  preferredLocale: z.enum(LOCALE_CODES).default("en"),
  city: text(80).nullable().default(null),
  source: z.enum(LEAD_SOURCES).default("OTHER"),
  sourceDetail: text(200).nullable().default(null),
  ownerUserId: z.uuid().nullable().optional(),
  channelPartnerFirmId: z.uuid().nullable().optional(),
  notes: text(5000).nullable().default(null),
  isNri: z.boolean().default(false),
  country: z.string().length(2).toUpperCase().nullable().default(null),
});
export type ContactBody = z.input<typeof contactBodySchema>;
export const contactPatchSchema = contactBodySchema
  .omit({ phones: true, emails: true, ownerUserId: true, channelPartnerFirmId: true })
  .partial()
  .extend({
    phones: contactBodySchema.shape.phones.optional(),
    emails: contactBodySchema.shape.emails.optional(),
    /** Sir or Ma'am for calls; null = not known, the advisor says "<name> ji" (ADR 0076). */
    formOfAddress: z.enum(FORMS_OF_ADDRESS).nullable().optional(),
  });

export const contactSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  primaryPhone: z.string().nullable(),
  primaryEmail: z.string().nullable(),
  types: z.array(z.string()),
  tags: z.array(z.string()),
  city: z.string().nullable(),
  source: z.enum(LEAD_SOURCES),
  ownerUserId: z.uuid().nullable(),
  ownerName: z.string().nullable(),
  channelPartnerFirmId: z.uuid().nullable(),
  optedOutAll: z.boolean(),
  mergedIntoId: z.uuid().nullable(),
  createdAt: iso,
});
export type ContactSummaryDto = z.infer<typeof contactSummarySchema>;
export const contactSchema = contactSummarySchema.extend({
  phones: z.array(
    z.object({
      id: z.uuid(),
      e164: z.string(),
      label: z.string().nullable(),
      isPrimary: z.boolean(),
    }),
  ),
  emails: z.array(
    z.object({
      id: z.uuid(),
      email: z.string(),
      label: z.string().nullable(),
      isPrimary: z.boolean(),
    }),
  ),
  preferredLocale: z.string(),
  formOfAddress: z.enum(FORMS_OF_ADDRESS).nullable(),
  sourceDetail: z.string().nullable(),
  notes: z.string().nullable(),
  isNri: z.boolean(),
  country: z.string().nullable(),
  optedOutAt: iso.nullable(),
  mergedAt: iso.nullable(),
});
export type ContactDto = z.infer<typeof contactSchema>;
export const duplicateDetailsSchema = z.object({
  contactId: z.uuid(),
  visible: z.boolean(),
  name: z.string().nullable(),
});
export const mergeBodySchema = z.object({ mergeContactId: z.uuid() });
export const assignBodySchema = z.object({
  ownerUserId: z.uuid().nullable(),
  reason: z.string().trim().min(3).max(500),
});
export const shareBodySchema = z.object({ userId: z.uuid() });

export const consentBodySchema = z.object({
  channel: z.enum(CONTACT_CHANNELS),
  purpose: z.enum(CONTACT_PURPOSES),
  status: z.enum(CONSENT_STATUSES),
  source: z.string().trim().min(2).max(200),
  evidence: z.string().trim().min(3).max(2000),
});
export const consentRecordSchema = z.object({
  id: z.uuid(),
  channel: z.enum(CONTACT_CHANNELS),
  purpose: z.enum(CONTACT_PURPOSES),
  status: z.enum(CONSENT_STATUSES),
  recordedAt: iso,
  source: z.string(),
  evidence: z.string(),
  recordedByUserId: z.uuid().nullable(),
});
export const suppressionBodySchema = z.object({
  kind: z.enum(["PHONE", "EMAIL"]),
  value: z.string().trim().min(3).max(254),
  reason: z.string().trim().min(2).max(500),
});
export const suppressionSchema = z.object({
  id: z.uuid(),
  kind: z.enum(["PHONE", "EMAIL"]),
  value: z.string(),
  reason: z.string(),
  createdAt: iso,
  liftedAt: iso.nullable(),
});
export const canContactQuerySchema = z.object({
  channel: z.enum(CONTACT_CHANNELS),
  purpose: z.enum(CONTACT_PURPOSES),
  at: z.iso.datetime({ offset: true }).optional(),
});
export const canContactSchema = z.object({
  allowed: z.boolean(),
  reason: z.enum(CONTACT_DECISION_REASONS),
  nextAllowedAt: iso.nullable().optional(),
  channel: z.enum(CONTACT_CHANNELS),
  purpose: z.enum(CONTACT_PURPOSES),
});

// ---------------------------------------------------------------- enquiries

export const enquiryBodySchema = z.object({
  contactId: z.uuid(),
  purpose: z.enum(ENQUIRY_PURPOSES),
  source: z.enum(LEAD_SOURCES).default("OTHER"),
  sourceDetail: text(200).nullable().default(null),
  ownerUserId: z.uuid().nullable().optional(),
  channelPartnerFirmId: z.uuid().nullable().optional(),
  requirement: requirementSchema.default({}),
  projectIds: z.array(z.uuid()).max(20).default([]),
  listingIds: z.array(z.uuid()).max(20).default([]),
});
export const enquiryPatchSchema = z.object({
  status: z.enum(ENQUIRY_STATUSES).optional(),
  lostReason: text(500).nullable().optional(),
  purpose: z.enum(ENQUIRY_PURPOSES).optional(),
});
export const enquirySchema = z.object({
  id: z.uuid(),
  contactId: z.uuid(),
  contactName: z.string(),
  purpose: z.enum(ENQUIRY_PURPOSES),
  status: z.enum(ENQUIRY_STATUSES),
  lostReason: z.string().nullable(),
  source: z.enum(LEAD_SOURCES),
  sourceDetail: z.string().nullable(),
  ownerUserId: z.uuid().nullable(),
  ownerName: z.string().nullable(),
  channelPartnerFirmId: z.uuid().nullable(),
  requirement: requirementSchema,
  requirementVersion: z.number().int(),
  pendingSuggestions: z.number().int(),
  projectIds: z.array(z.uuid()),
  listingIds: z.array(z.uuid()),
  createdAt: iso,
});
export type EnquiryDto = z.infer<typeof enquirySchema>;
/** A person's change. (The AI advisor and imports use the service directly, never this route.) */
export const requirementChangeBodySchema = z.object({
  requirement: requirementSchema,
  /** The version the person saw; a newer one means someone else changed it meanwhile. */
  baseVersion: z.number().int().min(0),
});
export const requirementVersionSchema = z.object({
  version: z.number().int(),
  requirement: requirementSchema,
  changedFields: z.array(z.string()),
  source: z.enum(REQUIREMENT_SOURCES),
  changedByUserId: z.uuid().nullable(),
  createdAt: iso,
});
export const suggestionSchema = z.object({
  id: z.uuid(),
  field: z.string(),
  currentValue: z.unknown(),
  suggestedValue: z.unknown(),
  source: z.enum(REQUIREMENT_SOURCES),
  status: z.enum(["PENDING", "ACCEPTED", "REJECTED"]),
  createdAt: iso,
});
export const matchSchema = z.object({
  kind: z.enum(["UNIT", "LISTING"]),
  id: z.uuid(),
  title: z.string(),
  priceMinor: amountSchema.nullable(),
  unitType: z.enum(UNIT_TYPES).nullable(),
  areaHundredths: z.number().int().nullable(),
  locality: z.string().nullable(),
  city: z.string().nullable(),
  score: z.number(),
  reasons: z.array(z.string()),
});

// ---------------------------------------------------------------- deals, visits, tasks

export const dealBodySchema = z.object({
  title: name,
  enquiryId: z.uuid().nullable().default(null),
  unitId: z.uuid().nullable().default(null),
  listingId: z.uuid().nullable().default(null),
  ownerUserId: z.uuid().nullable().optional(),
  channelPartnerFirmId: z.uuid().nullable().optional(),
  stageId: z.uuid().optional(),
  valueMinor: amountSchema.nullable().default(null),
  expectedCloseDate: calendarDateSchema.nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  /** Main buyer first, then co-applicants. */
  contactIds: z.array(z.uuid()).min(1).max(6),
});
export const dealPatchSchema = z.object({
  title: name.optional(),
  unitId: z.uuid().nullable().optional(),
  listingId: z.uuid().nullable().optional(),
  stageId: z.uuid().optional(),
  valueMinor: amountSchema.nullable().optional(),
  expectedCloseDate: calendarDateSchema.nullable().optional(),
  lostReason: text(500).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  contactIds: z.array(z.uuid()).min(1).max(6).optional(),
});
export const dealSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  enquiryId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  unitLabel: z.string().nullable(),
  listingId: z.uuid().nullable(),
  ownerUserId: z.uuid().nullable(),
  ownerName: z.string().nullable(),
  channelPartnerFirmId: z.uuid().nullable(),
  stageId: z.uuid(),
  stageType: z.enum(STAGE_TYPES),
  valueMinor: amountSchema.nullable(),
  expectedCloseDate: z.string().nullable(),
  probability: z.number().int(),
  lostReason: z.string().nullable(),
  tags: z.array(z.string()),
  contacts: z.array(z.object({ id: z.uuid(), name: z.string(), isMain: z.boolean() })),
  activeHoldId: z.uuid().nullable(),
  activeBookingId: z.uuid().nullable(),
  createdAt: iso,
  updatedAt: iso,
});
export type DealDto = z.infer<typeof dealSchema>;
export const dealFiltersSchema = z.object({
  stageId: z.uuid().optional(),
  ownerUserId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  channelPartnerFirmId: z.uuid().optional(),
  stageType: z.enum(STAGE_TYPES).optional(),
  contactId: z.uuid().optional(),
  tag: z.string().trim().max(40).optional(),
  q: z.string().trim().max(100).optional(),
});
export const dealBulkBodySchema = z.object({
  dealIds: z.array(z.uuid()).min(1).max(200),
  action: z.enum(["MOVE_STAGE", "ASSIGN", "ADD_TAG"]),
  stageId: z.uuid().optional(),
  ownerUserId: z.uuid().optional(),
  tag: z.string().trim().min(1).max(40).optional(),
  reason: z.string().trim().max(500).optional(),
});
export const savedViewBodySchema = z.object({
  entity: z.enum(["DEALS", "CONTACTS"]),
  name: z.string().trim().min(1).max(80),
  filters: z.record(z.string(), z.unknown()),
});
export const savedViewSchema = savedViewBodySchema.extend({ id: z.uuid() });

export const siteVisitBodySchema = z.object({
  contactId: z.uuid(),
  dealId: z.uuid().nullable().default(null),
  enquiryId: z.uuid().nullable().default(null),
  projectId: z.uuid().nullable().default(null),
  listingId: z.uuid().nullable().default(null),
  scheduledAt: z.iso.datetime({ offset: true }),
  hostUserId: z.uuid().nullable().default(null),
});
export const siteVisitUpdateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("RESCHEDULE"), scheduledAt: z.iso.datetime({ offset: true }) }),
  z.object({ action: z.literal("DONE"), feedback: text(2000).nullable().default(null) }),
  z.object({ action: z.literal("NO_SHOW"), feedback: text(2000).nullable().default(null) }),
  z.object({ action: z.literal("CANCEL"), feedback: text(2000).nullable().default(null) }),
]);
export const siteVisitSchema = z.object({
  id: z.uuid(),
  contactId: z.uuid(),
  contactName: z.string(),
  dealId: z.uuid().nullable(),
  enquiryId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  listingId: z.uuid().nullable(),
  scheduledAt: iso,
  hostUserId: z.uuid().nullable(),
  ownerUserId: z.uuid().nullable(),
  status: z.enum(SITE_VISIT_STATUSES),
  feedback: z.string().nullable(),
  rescheduleCount: z.number().int(),
});

export const activityBodySchema = z.object({
  type: z.enum(["NOTE", "CALL_LOG"]),
  contactId: z.uuid().nullable().default(null),
  dealId: z.uuid().nullable().default(null),
  enquiryId: z.uuid().nullable().default(null),
  body: z.string().trim().min(1).max(5000),
});
export const activitySchema = z.object({
  id: z.uuid(),
  type: z.enum(ACTIVITY_TYPES),
  contactId: z.uuid().nullable(),
  dealId: z.uuid().nullable(),
  enquiryId: z.uuid().nullable(),
  body: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  channel: z.enum(CONTACT_CHANNELS).nullable(),
  purpose: z.enum(CONTACT_PURPOSES).nullable(),
  actorUserId: z.uuid().nullable(),
  actorName: z.string().nullable(),
  occurredAt: iso,
});

export const taskBodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  contactId: z.uuid().nullable().default(null),
  dealId: z.uuid().nullable().default(null),
  ownerUserId: z.uuid().optional(),
  dueDate: calendarDateSchema,
  priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
});
export const taskSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  contactId: z.uuid().nullable(),
  dealId: z.uuid().nullable(),
  ownerUserId: z.uuid(),
  dueDate: z.string(),
  priority: z.enum(TASK_PRIORITIES),
  status: z.enum(["OPEN", "DONE"]),
  doneAt: iso.nullable(),
});

// ---------------------------------------------------------------- holds and bookings

export const holdBodySchema = z.object({
  unitId: z.uuid(),
  dealId: z.uuid().nullable().default(null),
  hours: z
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .optional(),
});
export const holdSchema = z.object({
  id: z.uuid(),
  unitId: z.uuid(),
  dealId: z.uuid().nullable(),
  status: z.enum(HOLD_STATUSES),
  expiresAt: iso,
  createdByUserId: z.uuid().nullable(),
  endedAt: iso.nullable(),
});
export const bookingBodySchema = z.object({
  dealId: z.uuid(),
  unitId: z.uuid().optional(),
  bookingDate: calendarDateSchema,
  bookingAmountMinor: amountSchema,
  paymentPlanId: z.uuid().nullable().default(null),
});
export const bookingSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  unitId: z.uuid(),
  unitLabel: z.string(),
  dealId: z.uuid(),
  status: z.enum(BOOKING_STATUSES),
  bookingDate: z.string(),
  bookingAmountMinor: amountSchema,
  costSheet: costSheetSchema,
  paymentSchedule: z.array(
    z.object({
      position: z.number().int(),
      name: localizedTextSchema,
      percentBps: z.number().int(),
      amountMinor: amountSchema,
      dueRule: z.enum(MILESTONE_DUE_RULES),
      dueDate: z.string().nullable(),
      stageName: z.string().nullable(),
    }),
  ),
  paymentPlanId: z.uuid().nullable(),
  applicantContactIds: z.array(z.uuid()),
  channelPartnerFirmId: z.uuid().nullable(),
  cancelReason: z.string().nullable(),
  refundMinor: amountSchema.nullable(),
  cancelledOn: z.string().nullable(),
  createdAt: iso,
});
export type BookingDto = z.infer<typeof bookingSchema>;
export const bookingCancelBodySchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  refundMinor: amountSchema.default("0"),
  cancelledOn: calendarDateSchema,
  unitStatusAfter: z.enum(["AVAILABLE", "NOT_FOR_SALE"]).default("AVAILABLE"),
});

// ---------------------------------------------------------------- channel partners

export const firmBodySchema = z.object({
  name,
  contactPerson: text(120).nullable().default(null),
  phone: phoneSchema.nullable().default(null),
  email: z.email().max(254).nullable().default(null),
  reraAgentNumber: text(80).nullable().default(null),
  reraState: text(80).nullable().default(null),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z0-9]{13}$/, "GSTIN has 15 characters")
    .nullable()
    .default(null),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN looks like ABCDE1234F")
    .nullable()
    .default(null),
  status: z.enum(FIRM_STATUSES).default("APPLIED"),
  commissionTerms: text(2000).nullable().default(null),
});
export const firmSchema = firmBodySchema.extend({
  id: z.uuid(),
  memberCount: z.number().int(),
  createdAt: iso,
});
export const leadRegistrationBodySchema = z.object({
  name,
  phone: phoneSchema,
  email: z.email().max(254).nullable().default(null),
  projectId: z.uuid().nullable().default(null),
  purpose: z.enum(ENQUIRY_PURPOSES).default("BUY_SELF_USE"),
  requirement: requirementSchema.default({}),
  /** Only managers registering on behalf of a firm; partners always use their own firm. */
  firmId: z.uuid().optional(),
  consentEvidence: z.string().trim().min(3).max(1000),
});
export const leadRegistrationSchema = z.object({
  id: z.uuid(),
  firmId: z.uuid(),
  contactId: z.uuid(),
  enquiryId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  registeredAt: iso,
  protectionEndsAt: iso,
});
export const leadRegistrationResultSchema = z.discriminatedUnion("result", [
  z.object({ result: z.literal("REGISTERED"), registration: leadRegistrationSchema }),
  z.object({ result: z.literal("ALREADY_YOURS"), protectionEndsAt: iso }),
  /** Neutral: does not say who holds the lead. */
  z.object({ result: z.literal("NOT_ACCEPTED") }),
]);
export const attributionBodySchema = z.object({
  firmId: z.uuid(),
  kind: z.enum(ATTRIBUTION_KINDS),
  note: text(1000).nullable().default(null),
});
export const attributionSchema = z.object({
  id: z.uuid(),
  dealId: z.uuid(),
  firmId: z.uuid(),
  kind: z.enum(ATTRIBUTION_KINDS),
  details: z.record(z.string(), z.unknown()),
  recordedByUserId: z.uuid().nullable(),
  recordedAt: iso,
});

// ---------------------------------------------------------------- website lead capture

export const leadCaptureKeyBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  allowedDomains: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$|^localhost$/, "A domain like example.com"),
    )
    .min(1)
    .max(20),
  consentText: localizedTextSchema.refine(
    (v) => !!v.en?.trim(),
    "English consent text is required",
  ),
  consentVersion: z.string().trim().min(1).max(40),
  defaultProjectId: z.uuid().nullable().default(null),
});
export const leadCaptureKeySchema = z.object({
  id: z.uuid(),
  siteKey: z.string(),
  name: z.string(),
  allowedDomains: z.array(z.string()),
  consentText: localizedTextSchema,
  consentVersion: z.string(),
  defaultProjectId: z.uuid().nullable(),
  revokedAt: iso.nullable(),
  createdAt: iso,
});
export const publicLeadBodySchema = z.object({
  siteKey: z.string().min(10).max(100),
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(6).max(30),
  email: z.string().trim().max(254).optional().default(""),
  company: z.string().trim().max(200).optional().default(""),
  role: z.string().trim().max(120).optional().default(""),
  city: z.string().trim().max(120).optional().default(""),
  teamSize: z.string().trim().max(60).optional().default(""),
  message: z.string().trim().max(2000).optional().default(""),
  locale: z.enum(LOCALE_CODES).optional().default("en"),
  consent: z.boolean(),
  /** Hidden field: people leave it empty, bots fill it. */
  website: z.string().max(500).optional().default(""),
});

// ---------------------------------------------------------------- import, export, search

export const importJobSchema = z.object({
  id: z.uuid(),
  kind: z.enum(IMPORT_KINDS),
  status: z.enum(IMPORT_STATUSES),
  fileName: z.string(),
  mapping: z.record(z.string(), z.string()),
  duplicateMode: z.enum(DUPLICATE_MODES),
  projectId: z.uuid().nullable(),
  audienceId: z.uuid().nullable(),
  totalRows: z.number().int(),
  processedRows: z.number().int(),
  createdCount: z.number().int(),
  updatedCount: z.number().int(),
  skippedCount: z.number().int(),
  failedCount: z.number().int(),
  errors: z.array(
    z.object({ row: z.number().int(), error: z.string(), field: z.string().optional() }),
  ),
  createdAt: iso,
});
export type ImportJobDto = z.infer<typeof importJobSchema>;
export const importPreviewSchema = z.object({
  job: importJobSchema,
  headers: z.array(z.string()),
  sampleRows: z.array(z.array(z.string())),
  fields: z.array(z.object({ field: z.string(), required: z.boolean() })),
  suggestedMapping: z.record(z.string(), z.string()),
});
export const importConfirmBodySchema = z.object({
  mapping: z.record(z.string(), z.string()),
  duplicateMode: z.enum(DUPLICATE_MODES).default("SKIP"),
  consentEvidence: z.string().trim().max(1000).nullable().default(null),
  /** Only check the rows and fill the error report; save nothing. */
  dryRun: z.boolean().default(false),
});
export const exportQuerySchema = z.object({
  entity: z.enum(["CONTACTS", "DEALS", "ENQUIRIES"]),
});
export const searchQuerySchema = z.object({ q: z.string().trim().min(2).max(100) });
export const searchResultSchema = z.object({
  contacts: z.array(
    z.object({ id: z.uuid(), name: z.string(), primaryPhone: z.string().nullable() }),
  ),
  deals: z.array(z.object({ id: z.uuid(), title: z.string() })),
  units: z.array(
    z.object({
      id: z.uuid(),
      label: z.string(),
      projectId: z.uuid(),
      status: z.enum(UNIT_STATUSES),
    }),
  ),
  listings: z.array(z.object({ id: z.uuid(), title: z.string(), city: z.string() })),
});
export const crmHomeSchema = z.object({
  projects: z.number().int(),
  units: z.number().int(),
  availableUnits: z.number().int(),
  contacts: z.number().int(),
  openEnquiries: z.number().int(),
  openDeals: z.number().int(),
  tasksDueToday: z.number().int(),
  visitsToday: z.number().int(),
  activeHolds: z.number().int(),
  bookingsThisMonth: z.number().int(),
  newEnquiriesToday: z.number().int(),
  /** Scheduled visits from Monday to Sunday of this week (India time). */
  visitsThisWeek: z.number().int(),
  myOverdueTasks: z.number().int(),
  /** Active holds that lapse within the next 24 hours. */
  holdsExpiringSoon: z.number().int(),
  /** Open enquiries nobody owns yet (only counted for people who see all or team records). */
  unassignedEnquiries: z.number().int(),
  /** The latest timeline entries I may see (newest first, at most 6). No message bodies. */
  recentActivity: z.array(
    z.object({
      id: z.uuid(),
      type: z.enum(ACTIVITY_TYPES),
      occurredAt: z.iso.datetime({ offset: true }),
      contactId: z.uuid().nullable(),
      contactName: z.string().nullable(),
      dealId: z.uuid().nullable(),
    }),
  ),
  /** Open-pipeline deals per active stage, in stage order. */
  dealsByStage: z.array(
    z.object({
      stageId: z.uuid(),
      key: z.string().nullable(),
      name: localizedTextSchema,
      type: z.enum(STAGE_TYPES),
      count: z.number().int(),
    }),
  ),
});

// ---------------------------------------------------------------- types for the web app

export type PipelineStageDto = z.infer<typeof pipelineStageSchema>;
export type TeamDto = z.infer<typeof teamSchema>;
export type AssignmentRuleDto = z.infer<typeof assignmentRuleSchema>;
export type TowerDto = z.infer<typeof towerSchema>;
export type PriceListDto = z.infer<typeof priceListSchema>;
export type PriceListBody = z.input<typeof priceListBodySchema>;
export type UnitPriceDto = z.infer<typeof unitPriceSchema>;
export type CostSheetDto = z.infer<typeof costSheetSchema>;
export type PaymentPlanDto = z.infer<typeof paymentPlanSchema>;
export type MilestoneBody = z.input<typeof milestoneBodySchema>;
export type CrmFileDto = z.infer<typeof crmFileSchema>;
export type ConsentRecordDto = z.infer<typeof consentRecordSchema>;
export type SuppressionDto = z.infer<typeof suppressionSchema>;
export type CanContactDto = z.infer<typeof canContactSchema>;
export type RequirementVersionDto = z.infer<typeof requirementVersionSchema>;
export type SuggestionDto = z.infer<typeof suggestionSchema>;
export type MatchDto = z.infer<typeof matchSchema>;
export type SavedViewDto = z.infer<typeof savedViewSchema>;
export type SiteVisitDto = z.infer<typeof siteVisitSchema>;
export type ActivityDto = z.infer<typeof activitySchema>;
export type TaskDto = z.infer<typeof taskSchema>;
export type HoldDto = z.infer<typeof holdSchema>;
export type FirmDto = z.infer<typeof firmSchema>;
export type LeadRegistrationDto = z.infer<typeof leadRegistrationSchema>;
export type LeadRegistrationResult = z.infer<typeof leadRegistrationResultSchema>;
export type AttributionDto = z.infer<typeof attributionSchema>;
export type LeadCaptureKeyDto = z.infer<typeof leadCaptureKeySchema>;
export type ImportPreviewDto = z.infer<typeof importPreviewSchema>;
export type SearchResultDto = z.infer<typeof searchResultSchema>;
export type CrmHomeDto = z.infer<typeof crmHomeSchema>;
export interface Paged<T> {
  items: T[];
  total: number;
}
