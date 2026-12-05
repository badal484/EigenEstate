import { z } from "zod";
import { LOCALE_CODES } from "../locales.ts";
import {
  CONNECTABLE_CHANNELS,
  CONNECTION_PROVIDERS,
  CONVERSATION_STATUSES,
  DLT_CONTENT_TYPES,
  MESSAGE_CHANNELS,
  MESSAGE_PRIORITIES,
  MESSAGE_PURPOSES,
  MESSAGE_STATUSES,
  NOTIFICATION_DELIVERIES,
  NOTIFICATION_KINDS,
  TEMPLATE_APPROVAL_STATUSES,
  WHATSAPP_CATEGORIES,
} from "./channels.ts";
import { VARIABLE_TYPES } from "./render.ts";

/** API shapes of the notification hub (shared by the API and the web app). */

const id = z.uuid();
const iso = z.iso.datetime();
const channel = z.enum(MESSAGE_CHANNELS);
const locale = z.enum(LOCALE_CODES);

export const messageReasonSchema = z.object({
  channel: channel.optional().nullable(),
  reason: z.string(),
  detail: z.string().optional().nullable(),
});

export const messageSummarySchema = z.object({
  id,
  direction: z.enum(["OUTBOUND", "INBOUND"]),
  recipientType: z.enum(["CONTACT", "USER", "EMAIL_ADDRESS"]),
  contactId: id.nullable(),
  contactName: z.string().nullable(),
  userId: id.nullable(),
  purpose: z.enum(MESSAGE_PURPOSES),
  priority: z.enum(MESSAGE_PRIORITIES),
  templateKey: z.string().nullable(),
  channel: channel.nullable(),
  locale: z.string().nullable(),
  languageFallbackFrom: z.string().nullable(),
  status: z.enum(MESSAGE_STATUSES),
  reasons: z.array(messageReasonSchema),
  /** Partly hidden address (e.g. +91 •••• 12345). */
  toAddress: z.string().nullable(),
  preview: z.string().nullable(),
  costEstimateMinor: z.string(),
  currency: z.string(),
  scheduledFor: iso.nullable(),
  createdAt: iso,
  sentAt: iso.nullable(),
  deliveredAt: iso.nullable(),
  readAt: iso.nullable(),
  failedAt: iso.nullable(),
});
export type MessageSummary = z.infer<typeof messageSummarySchema>;

export const messageStatusEventSchema = z.object({
  status: z.enum(MESSAGE_STATUSES),
  detail: z.string().nullable(),
  source: z.string(),
  applied: z.boolean(),
  occurredAt: iso,
});

export const messageDetailSchema = messageSummarySchema.extend({
  subject: z.string().nullable(),
  bodyText: z.string().nullable(),
  bodyHtml: z.string().nullable(),
  contentDeleted: z.boolean(),
  hasSecret: z.boolean(),
  provider: z.enum(CONNECTION_PROVIDERS).nullable(),
  providerMessageId: z.string().nullable(),
  attempts: z.number().int(),
  conversationId: id.nullable(),
  dealId: id.nullable(),
  siteVisitId: id.nullable(),
  enquiryId: id.nullable(),
  mediaType: z.string().nullable(),
  hasMedia: z.boolean(),
  history: z.array(messageStatusEventSchema),
});
export type MessageDetail = z.infer<typeof messageDetailSchema>;

export const messageListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(MESSAGE_STATUSES).optional(),
  channel: channel.optional(),
  purpose: z.enum(MESSAGE_PURPOSES).optional(),
  contactId: id.optional(),
  direction: z.enum(["OUTBOUND", "INBOUND"]).optional(),
});

/** Send a template to a contact from the CRM (through every hub step). */
export const sendMessageBodySchema = z.object({
  contactId: id,
  templateKey: z.string().min(1).max(100),
  purpose: z.enum(["SERVICE", "MARKETING"]),
  variables: z.record(z.string(), z.string().max(500)).default({}),
  channels: z.array(channel).max(4).optional(),
  /** People send NORMAL or URGENT; BULK is only for campaigns and journeys. */
  priority: z.enum(["NORMAL", "URGENT"]).default("NORMAL"),
  scheduledFor: iso.optional().nullable(),
  /** Set by the browser so a double click never sends twice. */
  idempotencyKey: z.string().min(8).max(100),
});

// ---------------------------------------------------------------- templates

export const templateVariableSchema = z.object({
  name: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
    .max(40),
  type: z.enum(VARIABLE_TYPES),
});

export const templateVersionSchema = z.object({
  id,
  channel,
  locale: z.string(),
  version: z.number().int(),
  status: z.enum(TEMPLATE_APPROVAL_STATUSES),
  subject: z.string().nullable(),
  body: z.string(),
  variables: z.array(templateVariableSchema),
  waCategory: z.enum(WHATSAPP_CATEGORIES).nullable(),
  waTemplateName: z.string().nullable(),
  dltTemplateId: z.string().nullable(),
  dltHeader: z.string().nullable(),
  dltContentType: z.enum(DLT_CONTENT_TYPES).nullable(),
  dltText: z.string().nullable(),
  /** SMS: does the text match the DLT registration exactly? */
  dltMatch: z.enum(["OK", "NOT_REGISTERED", "TEXT_MISMATCH", "VARIABLE_COUNT"]).nullable(),
  rejectionReason: z.string().nullable(),
  approvedAt: iso.nullable(),
  createdAt: iso,
});
export type TemplateVersionView = z.infer<typeof templateVersionSchema>;

export const templateSchema = z.object({
  id,
  key: z.string(),
  name: z.string(),
  purpose: z.enum(["SERVICE", "MARKETING"]),
  defaultChannels: z.array(channel),
  allowFallback: z.boolean(),
  isStarter: z.boolean(),
  archived: z.boolean(),
  /** Newest version per channel and language. */
  versions: z.array(templateVersionSchema),
});
export type TemplateView = z.infer<typeof templateSchema>;

export const templateBodySchema = z.object({
  key: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .min(2)
    .max(60),
  name: z.string().trim().min(1).max(120),
  purpose: z.enum(["SERVICE", "MARKETING"]),
  defaultChannels: z.array(channel).min(1).max(4),
  allowFallback: z.boolean().default(true),
});
export const templateUpdateSchema = templateBodySchema.omit({ key: true, purpose: true });

/** A new version of one channel and language (editing an approved version creates one). */
export const templateVersionBodySchema = z.object({
  channel: z.enum(["EMAIL", "WHATSAPP", "SMS"]),
  locale,
  subject: z.string().trim().max(200).optional().nullable(),
  body: z.string().trim().min(1).max(4000),
  variables: z.array(templateVariableSchema).max(20),
  waCategory: z.enum(WHATSAPP_CATEGORIES).optional().nullable(),
  dltTemplateId: z
    .string()
    .trim()
    .regex(/^\d{10,25}$/)
    .optional()
    .nullable(),
  dltHeader: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{3,11}$/)
    .optional()
    .nullable(),
  dltContentType: z.enum(DLT_CONTENT_TYPES).optional().nullable(),
  dltText: z.string().trim().max(2000).optional().nullable(),
});

export const templatePreviewBodySchema = z.object({
  channel: z.enum(["EMAIL", "WHATSAPP", "SMS"]),
  locale,
  subject: z.string().max(200).optional().nullable(),
  body: z.string().min(1).max(4000),
  variables: z.array(templateVariableSchema).max(20),
  values: z.record(z.string(), z.string().max(500)).default({}),
});
export const templatePreviewSchema = z.object({
  subject: z.string().nullable(),
  text: z.string(),
  html: z.string().nullable(),
  whatsappText: z.string().nullable(),
  dltText: z.string().nullable(),
  /** SMS characters and parts (Hindi uses 70 characters per part). */
  smsParts: z.number().int().nullable(),
  error: z.string().nullable(),
});

// ---------------------------------------------------------------- channels

export const connectionSchema = z.object({
  id,
  channel: z.enum(CONNECTABLE_CHANNELS),
  provider: z.enum(CONNECTION_PROVIDERS),
  name: z.string(),
  status: z.enum(["ACTIVE", "PAUSED", "DISCONNECTED"]),
  settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  /** Last 4 characters of each secret; secrets themselves are never returned. */
  secretHints: z.record(z.string(), z.string()),
  circuitState: z.enum(["CLOSED", "OPEN", "HALF_OPEN"]),
  pausedUntil: iso.nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: iso.nullable(),
  qualityRating: z.string().nullable(),
  webhookUrl: z.string().nullable(),
  createdAt: iso,
});
export type ConnectionView = z.infer<typeof connectionSchema>;

export const connectionBodySchema = z.object({
  channel: z.enum(CONNECTABLE_CHANNELS),
  provider: z.enum(CONNECTION_PROVIDERS),
  name: z.string().trim().min(1).max(80),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});
export const connectionUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  /** Secrets left empty keep their current value. */
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  status: z.enum(["ACTIVE", "PAUSED"]).optional(),
});

export const domainCheckBodySchema = z.object({ domain: z.string().trim().min(3).max(253) });
export const domainCheckSchema = z.object({
  domain: z.string(),
  spf: z.object({ found: z.boolean(), record: z.string().nullable() }),
  dmarc: z.object({ found: z.boolean(), record: z.string().nullable() }),
  dkim: z.object({ found: z.boolean(), selector: z.string().nullable() }),
});

export const messagingSettingsSchema = z.object({
  allowUrgentInQuietHours: z.boolean(),
  retentionDays: z.number().int().min(30).max(3650),
  fallbackEnabled: z.boolean(),
});

// ---------------------------------------------------------------- inbox

export const conversationSchema = z.object({
  id,
  contactId: id,
  contactName: z.string(),
  channel,
  /** Partly hidden address. */
  address: z.string(),
  assignedUserId: id.nullable(),
  assignedName: z.string().nullable(),
  status: z.enum(CONVERSATION_STATUSES),
  unreadCount: z.number().int(),
  lastMessageAt: iso.nullable(),
  lastInboundAt: iso.nullable(),
  lastPreview: z.string().nullable(),
  /** WhatsApp: free text allowed until this time (null: only approved templates). */
  windowEndsAt: iso.nullable(),
});
export type ConversationView = z.infer<typeof conversationSchema>;

export const conversationListQuerySchema = z.object({
  status: z.enum(CONVERSATION_STATUSES).optional(),
  channel: channel.optional(),
  assigned: z.enum(["me", "unassigned", "any"]).default("any"),
  unread: z.coerce.boolean().optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const conversationNoteSchema = z.object({
  id,
  authorUserId: id.nullable(),
  authorName: z.string().nullable(),
  body: z.string(),
  createdAt: iso,
});

export const conversationDetailSchema = conversationSchema.extend({
  messages: z.array(messageDetailSchema),
  notes: z.array(conversationNoteSchema),
});

export const replyBodySchema = z
  .object({
    text: z.string().trim().min(1).max(4000).optional(),
    templateKey: z.string().max(100).optional(),
    variables: z.record(z.string(), z.string().max(500)).default({}),
    idempotencyKey: z.string().min(8).max(100),
  })
  .refine((b) => !!b.text !== !!b.templateKey, { message: "TEXT_OR_TEMPLATE" });

export const conversationAssignBodySchema = z.object({ userId: id.nullable() });
export const conversationStatusBodySchema = z.object({ status: z.enum(CONVERSATION_STATUSES) });
export const noteBodySchema = z.object({ body: z.string().trim().min(1).max(2000) });

// ---------------------------------------------------------------- notifications

export const notificationSchema = z.object({
  id,
  kind: z.enum(NOTIFICATION_KINDS),
  title: z.string(),
  body: z.string().nullable(),
  link: z.string().nullable(),
  read: z.boolean(),
  createdAt: iso,
});
export const notificationListSchema = z.object({
  items: z.array(notificationSchema),
  unread: z.number().int(),
});
export const notificationPreferencesSchema = z.object({
  kinds: z.array(
    z.object({ kind: z.enum(NOTIFICATION_KINDS), delivery: z.enum(NOTIFICATION_DELIVERIES) }),
  ),
  /** Daily summary time, minutes after midnight India time. */
  digestMinute: z.number().int().min(0).max(1439),
});

// ---------------------------------------------------------------- simulator (development only)

export const simulatorInboundBodySchema = z.object({
  channel: z.enum(["WHATSAPP", "SMS"]),
  from: z.string().min(6).max(20),
  name: z.string().max(80).optional(),
  text: z.string().max(4000).optional(),
  media: z.enum(["image", "document"]).optional(),
});
export const simulatorStatusBodySchema = z.object({
  messageId: id,
  status: z.enum(["delivered", "read", "failed"]),
});
export const simulatorClockBodySchema = z.object({
  minutes: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 60),
});
export const simulatorStateSchema = z.object({
  clockOffsetMinutes: z.number().int(),
  companyNow: iso,
  outbound: z.array(
    z.object({
      id,
      channel,
      to: z.string(),
      text: z.string().nullable(),
      status: z.enum(MESSAGE_STATUSES),
      messageId: id.nullable(),
      createdAt: iso,
    }),
  ),
  connections: z.array(
    z.object({ id, channel: z.enum(CONNECTABLE_CHANNELS), provider: z.enum(CONNECTION_PROVIDERS) }),
  ),
});
export type SimulatorState = z.infer<typeof simulatorStateSchema>;

/** Simulated AI calls (development only, VOICE_SIMULATED_CALLS in the worker). */
export const SIMULATED_CALL_RESULTS = ["ANSWERED", "NO_ANSWER", "BUSY", "VOICEMAIL"] as const;
export const simulatorCallSchema = z.object({
  id,
  to: z.string(),
  contactName: z.string().nullable(),
  status: z.string(),
  failureReason: z.string().nullable(),
  dialled: z.boolean(),
  createdAt: iso,
});
export const simulatorCallResultBodySchema = z.object({ result: z.enum(SIMULATED_CALL_RESULTS) });
export type SimulatorCall = z.infer<typeof simulatorCallSchema>;
export type NotificationView = z.infer<typeof notificationSchema>;
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type MessagingSettingsView = z.infer<typeof messagingSettingsSchema>;
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;
