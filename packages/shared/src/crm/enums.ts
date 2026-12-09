/** CRM value lists. The database enums (packages/db) use exactly these values. */

export const PROJECT_STATUSES = [
  "PRE_LAUNCH",
  "UNDER_CONSTRUCTION",
  "READY_TO_MOVE",
  "COMPLETED",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** OWN: we are the developer. REPRESENTED: we sell it under a mandate. */
export const PROJECT_RELATIONSHIPS = ["OWN", "REPRESENTED"] as const;
export type ProjectRelationship = (typeof PROJECT_RELATIONSHIPS)[number];

export const UNIT_TYPES = [
  "STUDIO",
  "BHK1",
  "BHK1_5",
  "BHK2",
  "BHK2_5",
  "BHK3",
  "BHK3_5",
  "BHK4",
  "BHK4_5",
  "BHK5_PLUS",
  "VILLA",
  "PLOT",
  "SHOP",
  "OFFICE",
  "OTHER",
] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

/**
 * Size order for matching ("BHK2" -> 2). Not a bedroom count for the ".5" types: in this market
 * 2.5 BHK is 3 bedrooms and 2 toilets, 3.5 BHK 4 bedrooms and 3 toilets, 4.5 BHK 5 bedrooms
 * (or 4 and a studio) and 4 toilets (ADR 0077). Non-residential types have none.
 */
export const UNIT_TYPE_BEDROOMS: Partial<Record<UnitType, number>> = {
  STUDIO: 0,
  BHK1: 1,
  BHK1_5: 1.5,
  BHK2: 2,
  BHK2_5: 2.5,
  BHK3: 3,
  BHK3_5: 3.5,
  BHK4: 4,
  BHK4_5: 4.5,
  BHK5_PLUS: 5,
};

export const UNIT_STATUSES = ["AVAILABLE", "ON_HOLD", "BOOKED", "SOLD", "NOT_FOR_SALE"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

export const FACINGS = [
  "NORTH",
  "SOUTH",
  "EAST",
  "WEST",
  "NORTH_EAST",
  "NORTH_WEST",
  "SOUTH_EAST",
  "SOUTH_WEST",
] as const;
export type Facing = (typeof FACINGS)[number];

export const MEDIA_KINDS = ["BROCHURE", "FLOOR_PLAN", "PHOTO", "DOCUMENT", "OTHER"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const PAYMENT_PLAN_KINDS = ["CONSTRUCTION_LINKED", "TIME_LINKED"] as const;
export type PaymentPlanKind = (typeof PAYMENT_PLAN_KINDS)[number];

export const MILESTONE_DUE_RULES = [
  "ON_BOOKING",
  "DAYS_AFTER_BOOKING",
  "ON_CONSTRUCTION_STAGE",
  "FIXED_DATE",
] as const;
export type MilestoneDueRule = (typeof MILESTONE_DUE_RULES)[number];

export const LISTING_KINDS = ["RESALE", "RENT"] as const;
export type ListingKind = (typeof LISTING_KINDS)[number];
export const LISTING_STATUSES = ["ACTIVE", "UNDER_OFFER", "CLOSED", "WITHDRAWN"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];
export const FURNISHINGS = ["UNFURNISHED", "SEMI_FURNISHED", "FURNISHED"] as const;
export const MANDATE_TYPES = ["NONE", "OPEN", "EXCLUSIVE"] as const;
export type MandateType = (typeof MANDATE_TYPES)[number];

export const CONTACT_TYPES = [
  "BUYER",
  "SELLER",
  "OWNER",
  "TENANT",
  "LANDLORD",
  "INVESTOR",
  "OTHER",
] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export const LEAD_SOURCES = [
  "WEBSITE_FORM",
  "WHATSAPP",
  "CALL",
  "WALK_IN",
  "PORTAL",
  "REFERRAL",
  "CHANNEL_PARTNER",
  "IMPORT",
  "OTHER",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const CONTACT_CHANNELS = ["CALL", "WHATSAPP", "SMS", "EMAIL"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
export const CONTACT_PURPOSES = ["MARKETING", "SERVICE"] as const;
export type ContactPurpose = (typeof CONTACT_PURPOSES)[number];
export const CONSENT_STATUSES = ["GRANTED", "WITHDRAWN"] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const ENQUIRY_PURPOSES = [
  "BUY_SELF_USE",
  "BUY_INVESTMENT",
  "RENT",
  "SELL",
  "LET_OUT",
] as const;
export type EnquiryPurpose = (typeof ENQUIRY_PURPOSES)[number];
export const ENQUIRY_STATUSES = ["NEW", "ACTIVE", "ON_HOLD", "CLOSED_WON", "CLOSED_LOST"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const FINANCING = ["LOAN", "SELF", "UNDECIDED"] as const;
export const POSSESSION_TIMELINES = [
  "IMMEDIATE",
  "WITHIN_6_MONTHS",
  "WITHIN_1_YEAR",
  "WITHIN_2_YEARS",
  "ANY",
] as const;
export type PossessionTimeline = (typeof POSSESSION_TIMELINES)[number];
/** Ready to move in, still being built, or either (ADR 0076: asked on every first call). */
export const READINESS = ["READY_TO_MOVE", "UNDER_CONSTRUCTION", "EITHER"] as const;
export type Readiness = (typeof READINESS)[number];
/** How the advisor addresses a customer once it is clear (ADR 0076); unknown = "<name> ji". */
export const FORMS_OF_ADDRESS = ["SIR", "MAAM"] as const;
export type FormOfAddress = (typeof FORMS_OF_ADDRESS)[number];
/** Who changed an enquiry's requirement. */
export const REQUIREMENT_SOURCES = ["USER", "AI_ADVISOR", "IMPORT", "AUTOMATION"] as const;
export type RequirementSource = (typeof REQUIREMENT_SOURCES)[number];

export const STAGE_TYPES = ["OPEN", "WON", "LOST"] as const;
export type StageType = (typeof STAGE_TYPES)[number];
/** Default pipeline for new companies (names are translated by key in the apps). */
export const DEFAULT_PIPELINE: ReadonlyArray<{
  key: string;
  type: StageType;
  probability: number;
}> = [
  { key: "NEW", type: "OPEN", probability: 5 },
  { key: "CONTACTED", type: "OPEN", probability: 10 },
  { key: "QUALIFIED", type: "OPEN", probability: 20 },
  { key: "SITE_VISIT_SCHEDULED", type: "OPEN", probability: 30 },
  { key: "SITE_VISIT_DONE", type: "OPEN", probability: 45 },
  { key: "NEGOTIATION", type: "OPEN", probability: 60 },
  { key: "BOOKED", type: "OPEN", probability: 80 },
  { key: "AGREEMENT_SIGNED", type: "OPEN", probability: 90 },
  { key: "REGISTERED", type: "OPEN", probability: 95 },
  { key: "WON", type: "WON", probability: 100 },
  { key: "LOST", type: "LOST", probability: 0 },
];

export const SITE_VISIT_STATUSES = ["SCHEDULED", "DONE", "NO_SHOW", "CANCELLED"] as const;
export type SiteVisitStatus = (typeof SITE_VISIT_STATUSES)[number];

export const ACTIVITY_TYPES = [
  "NOTE",
  "CALL_LOG",
  "TASK",
  "SITE_VISIT",
  "STAGE_CHANGE",
  "ASSIGNMENT",
  "CONSENT",
  "MESSAGE_SENT",
  "AUTOMATED_CALL",
  "SYSTEM",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const HOLD_STATUSES = ["ACTIVE", "RELEASED", "EXPIRED", "CONVERTED"] as const;
export const BOOKING_STATUSES = ["ACTIVE", "CANCELLED", "REGISTERED"] as const;

export const FIRM_STATUSES = ["APPLIED", "EMPANELLED", "SUSPENDED", "ENDED"] as const;
export type FirmStatus = (typeof FIRM_STATUSES)[number];
export const ATTRIBUTION_KINDS = [
  "REGISTRATION",
  "SITE_VISIT_CONFIRMED",
  "BOOKING",
  "NOTE",
] as const;

/** Managers see the whole company or only their teams. */
export const MANAGER_SCOPES = ["COMPANY", "TEAMS"] as const;
export type ManagerScope = (typeof MANAGER_SCOPES)[number];
/** What the database lets a person see of CRM records. */
export const CRM_SCOPES = ["ALL", "TEAM", "OWN", "PARTNER"] as const;
export type CrmScope = (typeof CRM_SCOPES)[number];

export const IMPORT_KINDS = ["CONTACTS", "ENQUIRIES", "UNITS"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const DUPLICATE_MODES = ["SKIP", "FILL_EMPTY", "CREATE_NEW"] as const;
export type DuplicateMode = (typeof DUPLICATE_MODES)[number];
export const IMPORT_STATUSES = ["PREVIEW", "QUEUED", "RUNNING", "DONE", "FAILED"] as const;
