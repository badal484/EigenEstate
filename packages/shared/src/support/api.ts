/** Request and response shapes for support, the service desk and reports (Prompt 10). */
import { z } from "zod";
import { LOCALE_CODES } from "../locales.ts";
import { phoneSchema } from "../phone.ts";
import { ALERT_KINDS } from "./alerts.ts";
import { businessHoursSchema } from "./hours.ts";
import {
  SERVICE_CATEGORIES,
  SERVICE_STATUSES,
  SNAG_CATEGORIES,
  SNAG_ROOMS,
  SNAG_STATUSES,
  SUPPORT_PRIORITIES,
} from "./service-desk.ts";

const id = z.uuid();
const iso = z.iso.datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
export const linkSchema = z.object({ label: z.string(), href: z.string() });

// ------------------------------------------------------------------ help centre
export const HELP_CATEGORIES = [
  "GETTING_STARTED",
  "TEAM",
  "MESSAGING",
  "VOICE",
  "CAMPAIGNS",
  "DOCUMENTS",
  "BROKERAGE",
  "BILLING",
  "PRIVACY",
  "SECURITY",
] as const;
export const helpArticleSummarySchema = z.object({
  id,
  slug: z.string(),
  category: z.enum(HELP_CATEGORIES),
  title: z.string(),
  excerpt: z.string(),
  locale: z.string(),
});
export const helpArticleSchema = helpArticleSummarySchema.extend({
  bodyMd: z.string(),
  tags: z.array(z.string()),
  lastReviewedOn: day.nullable(),
});
export const helpSearchQuerySchema = z.object({
  q: z.string().max(200).optional(),
  screen: z.string().max(40).optional(),
});
export const helpFeedbackBodySchema = z.object({
  helpful: z.boolean(),
  reason: z.string().max(500).optional(),
});
export const helpTranslationBodySchema = z.object({
  locale: z.enum(LOCALE_CODES),
  title: text(200),
  bodyMd: text(50_000),
});
export const helpArticleBodySchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{3,80}$/),
  category: z.enum(HELP_CATEGORIES),
  tags: z.array(z.string().max(40)).max(20).default([]),
  features: z.array(z.string().max(40)).max(10).default([]),
  plans: z.array(z.string().max(40)).max(10).default([]),
  screens: z.array(z.string().max(40)).max(20).default([]),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  lastReviewedOn: day.nullable().default(null),
  translations: z.array(helpTranslationBodySchema).min(1),
});
export const platformHelpArticleSchema = z.object({
  id,
  slug: z.string(),
  category: z.enum(HELP_CATEGORIES),
  tags: z.array(z.string()),
  features: z.array(z.string()),
  plans: z.array(z.string()),
  screens: z.array(z.string()),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  lastReviewedOn: day.nullable(),
  translations: z.array(helpTranslationBodySchema.extend({ updatedAt: iso })),
  helpful: z.number().int(),
  notHelpful: z.number().int(),
});

// ------------------------------------------------------------------ the Help assistant
export const assistantBodySchema = z.object({
  sessionId: id.optional(),
  message: text(2000),
});
export const assistantReplySchema = z.object({
  sessionId: id,
  turnId: id,
  answer: z.string(),
  links: z.array(linkSchema),
  /** The assistant could not solve it: offer a person (a ticket with the diagnosis). */
  offerPerson: z.boolean(),
  aiLabel: z.literal(true),
});

// ------------------------------------------------------------------ tickets
export const TICKET_STATUSES = [
  "NEW",
  "OPEN",
  "WAITING_ON_CUSTOMER",
  "RESOLVED",
  "CLOSED",
  "MERGED",
] as const;
export const TICKET_CATEGORIES = [
  "MESSAGING",
  "VOICE",
  "CAMPAIGNS",
  "DOCUMENTS",
  "BILLING",
  "ACCOUNT",
  "BUG",
  "OUTAGE",
  "SECURITY",
  "OTHER",
] as const;
export const ticketCreateBodySchema = z.object({
  subject: text(200),
  body: text(10_000),
  category: z.enum(TICKET_CATEGORIES).default("OTHER"),
  /** URGENT only for outages, security or a blocked company (the API checks the category). */
  priority: z.enum(SUPPORT_PRIORITIES).default("NORMAL"),
  /** The Help assistant conversation: its diagnosis and request ids go on the ticket. */
  assistantSessionId: id.optional(),
  requestIds: z.array(z.string().max(80)).max(20).default([]),
});
export const ticketMessageSchema = z.object({
  id,
  author: z.enum(["CUSTOMER", "STAFF", "ASSISTANT", "SYSTEM"]),
  authorName: z.string().nullable(),
  internal: z.boolean(),
  liveChat: z.boolean(),
  body: z.string(),
  createdAt: iso,
});
export const ticketSummarySchema = z.object({
  id,
  number: z.number().int(),
  subject: z.string(),
  category: z.string(),
  priority: z.enum(SUPPORT_PRIORITIES),
  status: z.enum(TICKET_STATUSES),
  source: z.string(),
  /** The promised time for our next reply (null while we wait for the customer). */
  dueAt: iso.nullable(),
  breached: z.boolean(),
  createdAt: iso,
  updatedAt: iso,
});
export const ticketDetailSchema = ticketSummarySchema.extend({
  messages: z.array(ticketMessageSchema),
  diagnosis: z.unknown().nullable(),
  requestIds: z.array(z.string()),
  csatScore: z.number().int().nullable(),
  callbacks: z.array(
    z.object({
      id,
      phone: z.string(),
      slotAt: iso.nullable(),
      status: z.string(),
      outcome: z.string().nullable(),
    }),
  ),
  accessRequests: z.array(
    z.object({
      id,
      hours: z.number().int(),
      reason: z.string(),
      status: z.string(),
      createdAt: iso,
    }),
  ),
});
export const ticketReplyBodySchema = z.object({
  body: text(10_000),
  liveChat: z.boolean().default(false),
});
export const csatBodySchema = z.object({
  score: z.number().int().min(1).max(5),
  comment: z.string().max(1000).optional(),
});
export const callbackBodySchema = z.object({
  phone: phoneSchema,
  /** A slot start, or none for "as soon as possible". */
  slotAt: iso.optional(),
});
export const presenceSchema = z.object({
  inBusinessHours: z.boolean(),
  staffAvailable: z.boolean(),
  nextOpenAt: iso.nullable(),
});
export const accessDecisionBodySchema = z.object({ grant: z.boolean() });

// ------------------------------------------------------------------ alerts and incidents
export const proactiveAlertSchema = z.object({
  id,
  kind: z.enum(ALERT_KINDS),
  severity: z.enum(["INFO", "WARNING", "SERIOUS"]),
  facts: z.record(z.string(), z.unknown()),
  fixLink: z.string(),
  occurrences: z.number().int(),
  firstSeenAt: iso,
  lastSeenAt: iso,
});
export const incidentSchema = z.object({
  id,
  message: z.string(),
  severity: z.enum(["INFO", "WARNING", "SERIOUS"]),
  createdAt: iso,
});
export const incidentBodySchema = z.object({
  // Only some languages are given (English and Hindi required): a full record would demand all.
  message: z
    .partialRecord(z.enum(LOCALE_CODES), z.string().trim().max(500))
    .refine((m) => Boolean(m.en && m.hi), "English and Hindi are required"),
  severity: z.enum(["INFO", "WARNING", "SERIOUS"]).default("WARNING"),
});

// ------------------------------------------------------------------ staff console
export const STAFF_QUEUES = ["mine", "unassigned", "breaching", "all"] as const;
export const staffTicketQuerySchema = z.object({
  queue: z.enum(STAFF_QUEUES).default("all"),
  plan: z.string().max(40).optional(),
  status: z.enum(TICKET_STATUSES).optional(),
});
export const staffTicketRowSchema = ticketSummarySchema.extend({
  organizationId: id,
  companyName: z.string(),
  planCode: z.string().nullable(),
  assigneeName: z.string().nullable(),
  minutesLeft: z.number().int().nullable(),
});
export const staffTicketDetailSchema = ticketDetailSchema.extend({
  organizationId: id,
  companyName: z.string(),
  planCode: z.string().nullable(),
  assigneeUserId: id.nullable(),
  minutesLeft: z.number().int().nullable(),
  company: z.object({
    billingStatus: z.string().nullable(),
    openAlerts: z.array(proactiveAlertSchema),
    recentAlerts: z.array(proactiveAlertSchema),
    hasAccessGrant: z.boolean(),
  }),
});
export const staffTicketPatchSchema = z.object({
  status: z.enum(["OPEN", "WAITING_ON_CUSTOMER", "RESOLVED", "CLOSED"]).optional(),
  priority: z.enum(SUPPORT_PRIORITIES).optional(),
  assigneeUserId: id.nullable().optional(),
});
export const staffReplyBodySchema = z.object({
  body: text(10_000),
  internal: z.boolean().default(false),
  liveChat: z.boolean().default(false),
});
export const ticketMergeBodySchema = z.object({ intoTicketId: id });
export const accessRequestBodySchema = z.object({
  hours: z.number().int().min(1).max(72).default(24),
  reason: text(500),
});
export const callbackOutcomeBodySchema = z.object({
  status: z.enum(["DONE", "NO_ANSWER", "CANCELLED"]),
  outcome: text(1000),
});
export const cannedReplySchema = z.object({
  id,
  locale: z.string(),
  title: z.string(),
  body: z.string(),
});
export const cannedReplyBodySchema = z.object({
  locale: z.enum(LOCALE_CODES),
  title: text(120),
  body: text(5000),
});
export const supportSettingsSchema = z.object({
  businessHours: businessHoursSchema,
  holidays: z.array(day).max(60),
  autoCloseDays: z.number().int().min(1).max(30),
  supportEmail: z.email(),
});
export const supportEmailBodySchema = z.object({
  from: z.email(),
  subject: text(200),
  text: text(20_000),
});

// ------------------------------------------------------------------ service desk
export const serviceRequestQuerySchema = z.object({
  status: z.enum(SERVICE_STATUSES).optional(),
  category: z.enum(SERVICE_CATEGORIES).optional(),
  flagged: z.enum(["true", "false"]).optional(),
  contactId: id.optional(),
  breached: z.enum(["true", "false"]).optional(),
});
export const serviceRequestCreateBodySchema = z.object({
  contactId: id,
  category: z.enum(SERVICE_CATEGORIES),
  subject: text(200),
  description: z.string().max(10_000).default(""),
  dealId: id.optional(),
  bookingId: id.optional(),
  unitId: id.optional(),
});
export const serviceRequestRowSchema = z.object({
  id,
  reference: z.string(),
  category: z.enum(SERVICE_CATEGORIES),
  priority: z.enum(SUPPORT_PRIORITIES),
  status: z.enum(SERVICE_STATUSES),
  source: z.string(),
  subject: z.string(),
  contactId: id,
  contactName: z.string(),
  assigneeUserId: id.nullable(),
  assigneeName: z.string().nullable(),
  dueAt: iso.nullable(),
  breached: z.boolean(),
  flagged: z.boolean(),
  flagTerms: z.array(z.string()),
  createdAt: iso,
});
export const serviceMessageSchema = z.object({
  id,
  author: z.enum(["BUYER", "STAFF", "AI", "SYSTEM"]),
  authorName: z.string().nullable(),
  internal: z.boolean(),
  body: z.string(),
  documentId: id.nullable(),
  deliveryStatus: z.string().nullable(),
  createdAt: iso,
});
export const snagSchema = z.object({
  id,
  room: z.string(),
  category: z.string(),
  description: z.string(),
  status: z.enum(SNAG_STATUSES),
  assigneeUserId: id.nullable(),
  beforeDocumentIds: z.array(id),
  afterDocumentIds: z.array(id),
  unitId: id.nullable(),
  createdAt: iso,
});
export const serviceRequestDetailSchema = serviceRequestRowSchema.extend({
  description: z.string(),
  dealId: id.nullable(),
  bookingId: id.nullable(),
  unitId: id.nullable(),
  messages: z.array(serviceMessageSchema),
  snags: z.array(snagSchema),
  csatScore: z.number().int().nullable(),
});
export const serviceReplyBodySchema = z.object({
  body: text(4000),
  internal: z.boolean().default(false),
  /** Ask the buyer for something (status WAITING_ON_BUYER, "waiting on you" update). */
  waitingOnBuyer: z.boolean().default(false),
});
export const servicePatchBodySchema = z.object({
  status: z.enum(["OPEN", "WAITING_ON_BUYER", "RESOLVED", "CLOSED"]).optional(),
  priority: z.enum(SUPPORT_PRIORITIES).optional(),
  assigneeUserId: id.nullable().optional(),
});
export const snagBodySchema = z.object({
  room: z.enum(SNAG_ROOMS),
  category: z.enum(SNAG_CATEGORIES),
  description: text(2000),
  unitId: id.optional(),
  beforeDocumentIds: z.array(id).max(10).default([]),
});
export const snagPatchBodySchema = z.object({
  status: z.enum(SNAG_STATUSES).optional(),
  assigneeUserId: id.nullable().optional(),
  afterDocumentIds: z.array(id).max(10).optional(),
});
export const serviceDeskSettingsSchema = z.object({
  targets: z.record(z.enum(SERVICE_CATEGORIES), z.number().int().min(1).max(720)),
  businessHours: businessHoursSchema,
  holidays: z.array(day).max(60),
  blockHandoverOnSnags: z.boolean(),
  serviceEmail: z.email().nullable(),
  referencePrefix: z.string().regex(/^[A-Z]{1,3}$/),
});
/** For a person handling a cancellation or refund request. Never shown to the buyer. */
export const refundContextSchema = z.object({
  booking: z
    .object({ id, status: z.string(), bookedAt: iso.nullable(), unitLabel: z.string().nullable() })
    .nullable(),
  /** Exact quotes from confirmed documents (the quote rule); never a calculated amount. */
  cancellationTerms: z.array(
    z.object({ documentId: id, page: z.number().int(), quote: z.string() }),
  ),
  payments: z.array(
    z.object({
      amountMinor: z.string(),
      currency: z.string(),
      paidOn: z.string().nullable(),
      reference: z.string().nullable(),
    }),
  ),
});
export const serviceEmailBodySchema = z.object({
  to: z.email(),
  from: z.email(),
  subject: text(200),
  text: text(20_000),
});

// ------------------------------------------------------------------ reports
export const REPORT_BOARDS = [
  "sales",
  "advisor",
  "campaigns",
  "documents",
  "collections",
  "brokerage",
  "service",
] as const;
export type ReportBoard = (typeof REPORT_BOARDS)[number];
export const reportQuerySchema = z.object({
  from: day.optional(),
  to: day.optional(),
  projectId: id.optional(),
  teamId: id.optional(),
});
export const reportTileSchema = z.object({
  key: z.string(),
  value: z.string(),
  /** "count", "money" (paise as a string), "rate" (basis points) or "minutes". */
  format: z.enum(["count", "money", "rate", "minutes"]),
  /** The filtered list behind the number. */
  link: z.string().nullable(),
});
export const reportTableSchema = z.object({
  key: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.union([z.string(), z.number()]))),
});
export const reportSchema = z.object({
  board: z.enum(REPORT_BOARDS),
  from: day,
  to: day,
  scope: z.enum(["ALL", "TEAM", "OWN", "PARTNER"]),
  tiles: z.array(reportTileSchema),
  series: z.array(
    z.object({ key: z.string(), points: z.array(z.object({ day, value: z.number() })) }),
  ),
  tables: z.array(reportTableSchema),
});
export const weeklyReportSettingSchema = z.object({ enabled: z.boolean() });

export const platformDashboardSchema = z.object({
  since: iso,
  rows: z.array(z.object({ metric: z.string(), dimension: z.string(), value: z.string() })),
});
