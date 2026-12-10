import { z } from "zod";
import { LOCALE_CODES } from "./locales.ts";

/** AI advisor API shapes (Prompt 5), shared by the API and the web app. */

export const ADVISOR_REPLY_MODES = ["AI_REPLIES", "AI_DRAFTS", "OFF"] as const;
export const ADVISOR_TONES = ["FRIENDLY", "FORMAL"] as const;
export const ADVISOR_SESSION_CHANNELS = ["WHATSAPP", "WEB_CHAT", "PLAYGROUND", "VOICE"] as const;
export const ADVISOR_SESSION_STATUSES = ["AI_ACTIVE", "HUMAN", "CLOSED"] as const;

const paise = z.string().regex(/^\d+$/, "Amount in paise as a whole number");
const minute = z.number().int().min(0).max(1440);
const iso = z.string();
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const advisorSettingsSchema = z.object({
  advisorName: z.string(),
  tone: z.enum(ADVISOR_TONES),
  greeting: z.partialRecord(z.enum(LOCALE_CODES), z.string()),
  languages: z.array(z.enum(LOCALE_CODES)),
  workingDays: z.array(z.number().int().min(0).max(6)),
  workStartMinute: minute,
  workEndMinute: minute,
  humanReplyMinutes: z.number().int(),
  whatsappMode: z.enum(ADVISOR_REPLY_MODES),
  webChatMode: z.enum(ADVISOR_REPLY_MODES),
  voiceMode: z.enum(ADVISOR_REPLY_MODES),
  handoverValueMinor: paise.nullable(),
  monthlyBudgetMinor: paise,
  maxTurnsPerHour: z.number().int(),
  maxCostPerConversationMinor: paise,
  topicsToAvoid: z.array(z.string()),
  serviceCities: z.array(z.string()),
  privacyUrl: z.string().nullable(),
  widgetColor: z.string(),
  widgetLogoUrl: z.string().nullable(),
  widgetSiteKeyId: z.uuid().nullable(),
  /** Read-only: what the company's AI uses (no secrets). */
  model: z.string(),
  usingFakeModel: z.boolean(),
  promptVersion: z.string(),
});
export type AdvisorSettings = z.infer<typeof advisorSettingsSchema>;

/** Only safe fields: the safety rules themselves are never editable. */
export const advisorSettingsBodySchema = z
  .object({
    advisorName: z.string().trim().min(1).max(40),
    tone: z.enum(ADVISOR_TONES),
    greeting: z.partialRecord(z.enum(LOCALE_CODES), z.string().trim().max(200)),
    languages: z.array(z.enum(LOCALE_CODES)).min(1).max(11),
    workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    workStartMinute: minute,
    workEndMinute: minute,
    humanReplyMinutes: z
      .number()
      .int()
      .min(5)
      .max(24 * 60),
    whatsappMode: z.enum(ADVISOR_REPLY_MODES),
    webChatMode: z.enum(ADVISOR_REPLY_MODES),
    voiceMode: z.enum(ADVISOR_REPLY_MODES),
    handoverValueMinor: paise.nullable(),
    monthlyBudgetMinor: paise,
    maxTurnsPerHour: z.number().int().min(1).max(500),
    maxCostPerConversationMinor: paise,
    topicsToAvoid: z.array(z.string().trim().min(1).max(60)).max(20),
    serviceCities: z.array(z.string().trim().min(1).max(40)).max(20),
    privacyUrl: z.url().max(500).nullable(),
    widgetColor: hexColor,
    widgetLogoUrl: z.url().max(500).nullable(),
    widgetSiteKeyId: z.uuid().nullable(),
  })
  .partial()
  .refine(
    (b) =>
      b.workStartMinute === undefined ||
      b.workEndMinute === undefined ||
      b.workStartMinute < b.workEndMinute,
    {
      message: "Office hours must end after they start",
      path: ["workEndMinute"],
    },
  );

export const visitSlotsSchema = z.object({
  projectId: z.uuid(),
  projectName: z.string(),
  configured: z.boolean(),
  days: z.array(z.number().int().min(0).max(6)),
  startMinute: minute,
  endMinute: minute,
  slotMinutes: z.number().int(),
  maxPerSlot: z.number().int(),
  hostUserIds: z.array(z.uuid()),
  isActive: z.boolean(),
});
export const visitSlotsBodySchema = z
  .object({
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    startMinute: minute,
    endMinute: minute,
    slotMinutes: z.number().int().min(15).max(240),
    maxPerSlot: z.number().int().min(1).max(50),
    hostUserIds: z.array(z.uuid()).max(20),
    isActive: z.boolean(),
  })
  .refine((b) => b.startMinute + b.slotMinutes <= b.endMinute, {
    message: "The day must fit at least one slot",
    path: ["endMinute"],
  });

export const KNOWLEDGE_KINDS = ["FAQ", "FILE", "PROJECT"] as const;
export const KNOWLEDGE_STATUSES = ["PENDING", "INDEXED", "FAILED"] as const;
export const knowledgeSourceSchema = z.object({
  id: z.uuid(),
  kind: z.enum(KNOWLEDGE_KINDS),
  title: z.string(),
  locale: z.string(),
  tags: z.array(z.string()),
  shareable: z.boolean(),
  status: z.enum(KNOWLEDGE_STATUSES),
  question: z.string().nullable(),
  answer: z.string().nullable(),
  fileName: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  projectId: z.uuid().nullable(),
  error: z.string().nullable(),
  chunks: z.number(),
  indexedAt: iso.nullable(),
  updatedAt: iso,
});
export type KnowledgeSourceView = z.infer<typeof knowledgeSourceSchema>;

export const faqBodySchema = z.object({
  question: z.string().trim().min(3).max(500),
  answer: z.string().trim().min(1).max(5000),
  locale: z.enum(LOCALE_CODES).default("en"),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  shareable: z.boolean().default(true),
});
export const knowledgePatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    question: z.string().trim().min(3).max(500),
    answer: z.string().trim().min(1).max(5000),
    locale: z.enum(LOCALE_CODES),
    tags: z.array(z.string().trim().min(1).max(40)).max(10),
    shareable: z.boolean(),
  })
  .partial();

export const knowledgeSearchResultSchema = z.object({
  passages: z.array(
    z.object({
      sourceId: z.uuid(),
      title: z.string(),
      page: z.number().nullable(),
      content: z.string(),
      score: z.number(),
    }),
  ),
});

export const advisorMessageSchema = z.object({
  id: z.uuid(),
  role: z.enum(["CUSTOMER", "ADVISOR", "HUMAN", "SYSTEM"]),
  text: z.string(),
  status: z.enum(["SENT", "DRAFT", "APPROVED", "REJECTED", "NOT_SENT"]),
  promptVersion: z.string().nullable(),
  quickReplies: z.array(z.string()),
  media: z.object({ name: z.string(), type: z.string(), url: z.string().nullable() }).nullable(),
  feedback: z.enum(["UP", "DOWN"]).nullable(),
  feedbackNote: z.string().nullable(),
  turnId: z.uuid().nullable(),
  createdAt: iso,
});
export type AdvisorMessageView = z.infer<typeof advisorMessageSchema>;

export const advisorTurnSchema = z.object({
  id: z.uuid(),
  status: z.string(),
  model: z.string().nullable(),
  promptVersion: z.string().nullable(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  costMinor: paise,
  durationMs: z.number(),
  toolCalls: z.array(
    z.object({
      name: z.string(),
      ok: z.boolean(),
      ms: z.number(),
      errorCode: z.string().nullable(),
    }),
  ),
  grounding: z.enum(["NOT_NEEDED", "PASSED", "PASSED_ON_RETRY", "FAILED"]),
  groundingMisses: z.array(z.string()),
  handoverReason: z.string().nullable(),
  injectionDetected: z.boolean(),
  language: z.string().nullable(),
  createdAt: iso,
});

export const advisorSessionSchema = z.object({
  id: z.uuid(),
  channel: z.enum(ADVISOR_SESSION_CHANNELS),
  status: z.enum(ADVISOR_SESSION_STATUSES),
  contactId: z.uuid().nullable(),
  contactName: z.string().nullable(),
  conversationId: z.uuid().nullable(),
  humanUserId: z.uuid().nullable(),
  handoverReason: z.string().nullable(),
  handoverSummary: z.string().nullable(),
  handedOverAt: iso.nullable(),
  verified: z.boolean(),
  locale: z.string().nullable(),
  turnCount: z.number(),
  costMinor: paise,
  pendingDrafts: z.number(),
  lastCustomerAt: iso.nullable(),
  createdAt: iso,
});
export type AdvisorSessionView = z.infer<typeof advisorSessionSchema>;

export const advisorSessionDetailSchema = advisorSessionSchema.extend({
  messages: z.array(advisorMessageSchema),
  turns: z.array(advisorTurnSchema),
});

export const draftDecisionBodySchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  /** Approving with changed text sends the edited text. */
  text: z.string().trim().min(1).max(4000).optional(),
});
export const feedbackBodySchema = z.object({
  feedback: z.enum(["UP", "DOWN"]),
  note: z.string().trim().max(1000).optional(),
});
export const humanReplyBodySchema = z.object({ text: z.string().trim().min(1).max(4000) });
export const faqFromMessageBodySchema = z.object({
  question: z.string().trim().min(3).max(500),
  answer: z.string().trim().min(1).max(5000),
  locale: z.enum(LOCALE_CODES).default("en"),
});

export const playgroundStartBodySchema = z.object({
  /** Act as this customer (dry run: nothing is changed or sent). */
  contactId: z.uuid().nullable().default(null),
  locale: z.enum(LOCALE_CODES).optional(),
});
export const playgroundMessageBodySchema = z.object({ text: z.string().trim().min(1).max(2000) });
export const turnResultSchema = z.object({
  turnId: z.uuid(),
  outcome: z.enum(["REPLIED", "DRAFTED", "SILENT", "HANDED_OVER", "FALLBACK", "LIMITED"]),
  reply: z
    .object({
      messageId: z.uuid(),
      text: z.string(),
      status: z.enum(["SENT", "DRAFT", "NOT_SENT"]),
      quickReplies: z.array(z.string()),
      media: z.array(z.object({ fileName: z.string(), contentType: z.string(), url: z.string() })),
    })
    .nullable(),
  handover: z.object({ reason: z.string(), toUserId: z.uuid().nullable() }).nullable(),
  grounding: z.enum(["NOT_NEEDED", "PASSED", "PASSED_ON_RETRY", "FAILED"]),
  toolCalls: z.array(
    z.object({
      name: z.string(),
      ok: z.boolean(),
      ms: z.number(),
      errorCode: z.string().nullable(),
    }),
  ),
  costMinor: paise,
});

export const advisorDashboardSchema = z.object({
  month: z.string(),
  spentMinor: paise,
  budgetMinor: paise,
  turns: z.number(),
  conversations: z.number(),
  /** Customer conversations this month the AI finished without a person. */
  resolvedByAiPercent: z.number(),
  handoverPercent: z.number(),
  /** Average time to produce a reply (model + tools), in milliseconds. */
  avgReplyMs: z.number(),
  handovers: z.number(),
  handoverReasons: z.array(z.object({ reason: z.string(), count: z.number() })),
  grounding: z.object({ passed: z.number(), retried: z.number(), failed: z.number() }),
  injectionAttempts: z.number(),
  avgCostPerConversationMinor: paise,
  byChannel: z.array(z.object({ channel: z.string(), conversations: z.number() })),
  feedback: z.object({ up: z.number(), down: z.number() }),
  pendingDrafts: z.number(),
  visitsBooked: z.number(),
  tools: z.array(z.object({ name: z.string(), calls: z.number(), failures: z.number() })),
});

// ---------------------------------------------------------------- web chat widget (public)

export const widgetConfigSchema = z.object({
  enabled: z.boolean(),
  advisorName: z.string(),
  companyName: z.string(),
  color: z.string(),
  logoUrl: z.string().nullable(),
  privacyUrl: z.string().nullable(),
  languages: z.array(z.enum(LOCALE_CODES)),
  consentText: z.partialRecord(z.enum(LOCALE_CODES), z.string()),
  consentVersion: z.string(),
  greeting: z.partialRecord(z.enum(LOCALE_CODES), z.string()),
  /** Outside office hours or the advisor is off: show the offline form. */
  offline: z.boolean(),
  /** "Continue on WhatsApp" (wa.me number without +), when the company has WhatsApp. */
  whatsappNumber: z.string().nullable(),
});
export type WidgetConfig = z.infer<typeof widgetConfigSchema>;

export const widgetStartBodySchema = z.object({
  siteKey: z.string().min(8).max(100),
  locale: z.enum(LOCALE_CODES).default("en"),
  consent: z.boolean(),
  /** Honeypot: people never fill it. */
  website: z.string().max(200).default(""),
});
export const widgetStartSchema = z.object({ token: z.string(), sessionId: z.uuid() });
export const widgetMessageBodySchema = z.object({ text: z.string().trim().min(1).max(1000) });
export const widgetMessageSchema = z.object({
  id: z.uuid(),
  role: z.enum(["CUSTOMER", "ADVISOR", "HUMAN"]),
  text: z.string(),
  quickReplies: z.array(z.string()),
  media: z.object({ name: z.string(), type: z.string(), url: z.string().nullable() }).nullable(),
  createdAt: iso,
});
export const widgetOfflineBodySchema = z.object({
  siteKey: z.string().min(8).max(100),
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(6).max(30),
  message: z.string().trim().max(1000).default(""),
  locale: z.enum(LOCALE_CODES).default("en"),
  consent: z.literal(true),
  website: z.string().max(200).default(""),
});
