import { z } from "zod";
import { CONTACT_TYPES, ENQUIRY_STATUSES, LEAD_SOURCES } from "../crm/enums.ts";
import { LOCALE_CODES } from "../locales.ts";
import { JOURNEY_EXITS, JOURNEY_TRIGGERS, journeyStepSchema, VOICE_GOALS } from "./journeys.ts";

/** API shapes for audiences, campaigns, journeys and outbound settings (Prompt 7). */

const iso = z.string();
const paise = z.string().regex(/^\d+$/);
const minute = z.number().int().min(0).max(1440);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CAMPAIGN_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "SCHEDULED",
  "RUNNING",
  "PAUSED",
  "STOPPED",
  "COMPLETED",
] as const;
export const ENROLLMENT_STATUSES = [
  "PENDING",
  "SCHEDULED",
  "IN_PROGRESS",
  "COMPLETED",
  "SKIPPED",
  "FAILED",
  "OPTED_OUT",
] as const;
export const CAMPAIGN_CHANNELS = ["WHATSAPP", "SMS", "EMAIL", "VOICE"] as const;

/** The same filters as the contact and enquiry lists, plus a few campaign ones. */
export const audienceFilterSchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    ownerUserId: z.uuid().optional(),
    type: z.enum(CONTACT_TYPES).optional(),
    source: z.enum(LEAD_SOURCES).optional(),
    tag: z.string().trim().max(40).optional(),
    locale: z.enum(LOCALE_CODES).optional(),
    enquiryStatus: z.enum(ENQUIRY_STATUSES).optional(),
    city: z.string().trim().max(80).optional(),
    createdFrom: ymd.optional(),
    createdTo: ymd.optional(),
    /** Last activity before this date (old enquiries). */
    inactiveSince: ymd.optional(),
  })
  .strict();
export type AudienceFilter = z.infer<typeof audienceFilterSchema>;

export const audienceBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["FILTER", "LIST"]),
  filter: audienceFilterSchema.default({}),
  excludeAudienceIds: z.array(z.uuid()).max(10).default([]),
});

export const audienceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(["FILTER", "LIST"]),
  filter: audienceFilterSchema,
  excludeAudienceIds: z.array(z.uuid()),
  createdBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  members: z.number().int().nullable(),
  importJobId: z.uuid().nullable(),
  createdAt: iso,
});

export const ELIGIBILITY_REASONS = [
  "OK",
  "NO_CONSENT",
  "WITHDRAWN",
  "OPTED_OUT",
  "SUPPRESSED",
  "DND_CHECK_NEEDED",
  "DND_REGISTERED",
  "INVALID_NUMBER",
  "INVALID_EMAIL",
  "WEEKLY_LIMIT",
  "QUIET_HOURS",
  "AVOID_DAY",
  "EXCLUDED_AUDIENCE",
  "ACTIVE_DEAL",
  "RECENTLY_CONTACTED",
  "NO_CONNECTION",
  "NOT_IN_AUDIENCE",
] as const;

export const eligibilitySchema = z.object({
  audienceSize: z.number().int(),
  checkedAt: iso,
  channels: z.array(
    z.object({
      channel: z.enum(CAMPAIGN_CHANNELS),
      eligible: z.number().int(),
      blocked: z.record(z.string(), z.number().int()),
    }),
  ),
  /** At least one channel allowed (with fallback). */
  reachable: z.number().int(),
  sample: z.array(
    z.object({
      contactId: z.uuid(),
      name: z.string(),
      results: z.record(z.string(), z.string()),
    }),
  ),
  truncated: z.boolean(),
});

const variantSchema = z.object({
  key: z.enum(["A", "B", "C"]),
  templateKey: z.string().min(1).max(80),
  percent: z.number().int().min(1).max(100),
});

export const campaignBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  purpose: z.enum(["MARKETING", "SERVICE"]),
  serviceReason: z.string().trim().min(10).max(300).nullable().default(null),
  channels: z.array(z.enum(CAMPAIGN_CHANNELS)).min(1).max(4),
  variants: z.array(variantSchema).max(3).default([]),
  /** Values for the template's own variables (name and company are filled in automatically). */
  templateValues: z
    .record(z.string().regex(/^[a-z_][a-z0-9_]{0,39}$/), z.string().max(300))
    .default({}),
  voiceGoal: z.enum(VOICE_GOALS).nullable().default(null),
  voiceContext: z.string().trim().max(500).nullable().default(null),
  audienceId: z.uuid(),
  startAt: iso,
  endAt: iso.nullable().default(null),
  allowedDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([1, 2, 3, 4, 5, 6]),
  perMinute: z.number().int().min(1).max(600).default(20),
  budgetMinor: paise.nullable().default(null),
});

export const campaignSchema = campaignBodySchema.extend({
  id: z.uuid(),
  status: z.enum(CAMPAIGN_STATUSES),
  pausedReason: z.string().nullable(),
  spentMinor: paise,
  createdBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  approvedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  approvedAt: iso.nullable(),
  submittedAt: iso.nullable(),
  launchedAt: iso.nullable(),
  finishedAt: iso.nullable(),
  counts: z.record(z.string(), z.number().int()),
  createdAt: iso,
});

export const outboundSettingsSchema = z.object({
  callStartMinute: minute,
  callEndMinute: minute,
  callDays: z.array(z.number().int().min(0).max(6)),
  maxConcurrentCalls: z.number().int().min(1).max(50),
  maxConcurrentPerNumber: z.number().int().min(1).max(10),
  callsPerMinutePerNumber: z.number().int().min(1).max(30),
  dailyCapPerNumber: z.number().int().min(1).max(2000),
  retryGapMinutes: z.number().int().min(30).max(10080),
  maxCallAttempts: z.number().int().min(1).max(5),
  maxJourneysPerContact: z.number().int().min(1).max(10),
  recentContactDays: z.number().int().min(0).max(90),
  excludedDealStageIds: z.array(z.uuid()).max(30),
  pauseOptOutBp: z.number().int().min(1).max(10000),
  pauseFailureBp: z.number().int().min(1).max(10000),
  pauseMinSends: z.number().int().min(1).max(100000),
  attributionReplyDays: z.number().int().min(1).max(90),
  attributionBookingDays: z.number().int().min(1).max(365),
});
export const holidaySchema = z.object({ date: ymd, name: z.string().trim().min(1).max(80) });

export const journeyBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  trigger: z.enum(JOURNEY_TRIGGERS),
  triggerConfig: z
    .object({
      days: z.number().int().min(0).max(90).optional(),
      stageId: z.uuid().optional(),
      daysBefore: z.array(z.number().int().min(0).max(60)).max(6).optional(),
    })
    .default({}),
  purpose: z.enum(["MARKETING", "SERVICE"]),
  priority: z.number().int().min(0).max(100).default(50),
  steps: z.array(journeyStepSchema).min(1).max(40),
  exitRules: z.array(z.enum(JOURNEY_EXITS)).max(JOURNEY_EXITS.length),
});

export const eligibilityBodySchema = z.object({
  channels: z.array(z.enum(CAMPAIGN_CHANNELS)).min(1).max(4),
  purpose: z.enum(["MARKETING", "SERVICE"]),
  startAt: iso.optional(),
  allowedDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([0, 1, 2, 3, 4, 5, 6]),
  excludeAudienceIds: z.array(z.uuid()).max(10).default([]),
  campaignId: z.uuid().optional(),
});

export const bookingPaymentBodySchema = z.object({
  scheduleIndex: z.number().int().min(0).max(200).nullable().default(null),
  amountMinor: paise,
  paidOn: ymd,
  reference: z.string().trim().max(80).nullable().default(null),
});

export const bookingPaymentSchema = bookingPaymentBodySchema.extend({
  id: z.uuid(),
  bookingId: z.uuid(),
  currency: z.string(),
  recordedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  createdAt: iso,
});

const attribution = z.object({ replies: z.number(), visits: z.number(), bookings: z.number() });
const windows = z.object({ replyDays: z.number(), bookingDays: z.number() });

export const campaignResultsSchema = z.object({
  statusCounts: z.record(z.string(), z.number()),
  channelCounts: z.record(z.string(), z.number()),
  byLocale: z.array(
    z.object({
      locale: z.string(),
      enrolled: z.number(),
      completed: z.number(),
      replies: z.number(),
    }),
  ),
  byVariant: z.array(
    z.object({
      variant: z.string(),
      enrolled: z.number(),
      completed: z.number(),
      replies: z.number(),
      visits: z.number(),
      bookings: z.number(),
    }),
  ),
  attributed: attribution,
  windows,
  calls: z.object({ placed: z.number(), answered: z.number(), minutes: z.number() }),
  /** Why contacts were skipped, failed or opted out: status -> reason -> contacts. */
  reasons: z.record(z.string(), z.record(z.string(), z.number())),
  /** Campaign messages by their latest delivery status. */
  delivery: z.record(z.string(), z.number()),
  /** Estimated cost split (paise, as strings). */
  cost: z.object({
    messages: paise,
    telephony: paise,
    speech: paise,
    model: paise,
    total: paise,
  }),
  spentMinor: paise,
  budgetMinor: paise.nullable(),
  audienceSize: z.number().int().nullable(),
  enrolled: z.number().int().nullable(),
});

export const journeyResultsSchema = z.object({
  statusCounts: z.record(z.string(), z.number()),
  exitReasons: z.record(z.string(), z.number()),
  steps: z.array(z.object({ stepId: z.string(), outcomes: z.record(z.string(), z.number()) })),
  attributed: attribution,
  windows,
});

export const journeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  trigger: z.enum(JOURNEY_TRIGGERS),
  triggerConfig: z.record(z.string(), z.unknown()),
  purpose: z.enum(["MARKETING", "SERVICE"]),
  status: z.enum(["ON", "OFF"]),
  priority: z.number().int(),
  starterKey: z.string().nullable(),
  pausedReason: z.string().nullable(),
  version: z
    .object({
      id: z.uuid(),
      version: z.number().int(),
      steps: z.array(journeyStepSchema),
      exitRules: z.array(z.enum(JOURNEY_EXITS)),
    })
    .nullable(),
  versions: z.array(
    z.object({ id: z.uuid(), version: z.number().int(), createdAt: iso, active: z.number().int() }),
  ),
  active: z.number().int(),
  createdAt: iso,
});

export type AudienceView = z.infer<typeof audienceSchema>;
export type EligibilityView = z.infer<typeof eligibilitySchema>;
export type CampaignBody = z.input<typeof campaignBodySchema>;
export type CampaignView = z.infer<typeof campaignSchema>;
/** A person inside a journey (newest first). */
export const journeyPersonSchema = z.object({
  id: z.uuid(),
  contactId: z.uuid(),
  contactName: z.string(),
  status: z.enum(["ACTIVE", "COMPLETED", "EXITED", "FAILED"]),
  stepId: z.string().nullable(),
  version: z.number().int(),
  nextRunAt: z.string().nullable(),
  exitReason: z.string().nullable(),
  enteredAt: z.string(),
});
export type JourneyPersonView = z.infer<typeof journeyPersonSchema>;

export type CampaignResultsView = z.infer<typeof campaignResultsSchema>;
export type OutboundSettingsBody = z.infer<typeof outboundSettingsSchema>;
export type JourneyBody = z.input<typeof journeyBodySchema>;
export type JourneyView = z.infer<typeof journeySchema>;
export type JourneyResultsView = z.infer<typeof journeyResultsSchema>;
export type BookingPaymentView = z.infer<typeof bookingPaymentSchema>;
