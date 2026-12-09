import { z } from "zod";
import { commissionTermsSchema } from "./commission.ts";
import { DOCUMENT_TYPES } from "./types.ts";

/** API shapes for documents, deadlines, checks and brokerage (Prompt 8). Money as paise strings. */

const iso = z.string();
const minor = z.string().regex(/^\d+$/);

export const documentSummarySchema = z.object({
  id: z.uuid(),
  fileName: z.string(),
  type: z.string(),
  status: z.string(),
  stage: z.string(),
  sensitivity: z.string(),
  source: z.string(),
  pageCount: z.number().int(),
  languages: z.array(z.string()),
  flags: z.array(z.string()),
  dealId: z.uuid().nullable(),
  contactId: z.uuid().nullable(),
  bookingId: z.uuid().nullable(),
  parentId: z.uuid().nullable(),
  duplicateOfId: z.uuid().nullable(),
  proposedFields: z.number().int(),
  uploadedByUserId: z.uuid().nullable(),
  createdAt: iso,
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

export const extractedFieldSchema = z.object({
  id: z.uuid(),
  key: z.string(),
  valueType: z.string(),
  value: z.unknown(),
  displayValue: z.string(),
  quote: z.string(),
  page: z.number().int(),
  confidence: z.number().int(),
  status: z.string(),
  flags: z.array(z.string()),
  note: z.string().nullable(),
  reviewedByUserId: z.uuid().nullable(),
  reviewedAt: iso.nullable(),
});
export type ExtractedFieldView = z.infer<typeof extractedFieldSchema>;

const boxSchema = z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() });

export const documentDetailSchema = documentSummarySchema.extend({
  pages: z.array(
    z.object({
      pageNumber: z.number().int(),
      text: z.string(),
      language: z.string().nullable(),
      method: z.string(),
      /** A masked page image exists (GET /documents/:id/pages/:n/image). */
      hasImage: z.boolean(),
      /** Masked areas and text blocks on the image (boxes scaled 0..1), for highlighting. */
      maskedBoxes: z.array(boxSchema),
      blocks: z.array(z.object({ text: z.string(), box: boxSchema.nullable() })),
    }),
  ),
  /** The unmasked original may be opened by this person (kept with a reason; audited). */
  originalViewable: z.boolean(),
  fields: z.array(extractedFieldSchema),
  activity: z.array(
    z.object({
      action: z.string(),
      detail: z.unknown(),
      actorUserId: z.uuid().nullable(),
      createdAt: iso,
    }),
  ),
  linkSuggestions: z.unknown(),
  failureReason: z.string().nullable(),
});
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

export const documentListQuerySchema = z.object({
  inbox: z.enum(["ALL", "UNASSIGNED", "ATTENTION", "REVIEW"]).default("ALL"),
  dealId: z.uuid().optional(),
  contactId: z.uuid().optional(),
  type: z.enum(DOCUMENT_TYPES).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const documentPatchSchema = z.object({
  dealId: z.uuid().nullable().optional(),
  contactId: z.uuid().nullable().optional(),
  type: z.enum(DOCUMENT_TYPES).optional(),
});

export const fieldReviewSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ACCEPT") }),
  z.object({
    action: z.literal("EDIT"),
    value: z.unknown(),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({ action: z.literal("REJECT"), note: z.string().trim().max(500).optional() }),
]);

export const deadlineSchema = z.object({
  id: z.uuid(),
  kind: z.string(),
  title: z.record(z.string(), z.string()),
  dueDate: z.string().nullable(),
  waitingFor: z.unknown(),
  status: z.string(),
  audience: z.string(),
  source: z.string(),
  ruleCode: z.string().nullable(),
  ruleVersion: z.number().int().nullable(),
  ruleInputs: z.unknown(),
  dealId: z.uuid().nullable(),
  bookingId: z.uuid().nullable(),
  documentId: z.uuid().nullable(),
  fieldId: z.uuid().nullable(),
  amountMinor: minor.nullable(),
  clauseQuote: z.string().nullable(),
  ownerUserId: z.uuid().nullable(),
  completedAt: iso.nullable(),
  completionProof: z.unknown(),
});
export type DeadlineView = z.infer<typeof deadlineSchema>;

export const deadlineQuerySchema = z.object({
  dealId: z.uuid().optional(),
  status: z.enum(["OPEN", "DONE", "ALL"]).default("OPEN"),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const deadlineActionSchema = z.object({
  action: z.enum(["DONE", "WAIVED", "CANCELLED"]),
  note: z.string().trim().min(3).max(500),
});

export const manualDeadlineSchema = z.object({
  dealId: z.uuid(),
  title: z.string().trim().min(3).max(200),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountMinor: minor.optional(),
  audience: z.enum(["INTERNAL", "BUYER"]).default("INTERNAL"),
});

export const checklistSchema = z.object({
  id: z.uuid(),
  kind: z.string(),
  items: z.array(
    z.object({
      key: z.string(),
      status: z.string(),
      optional: z.boolean(),
      documentIds: z.array(z.uuid()),
      expiresOn: z.string().nullable(),
    }),
  ),
});

export const documentCheckSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  dealId: z.uuid().nullable(),
  documentId: z.uuid().nullable(),
  details: z.unknown(),
  resolvedAt: iso.nullable(),
  createdAt: iso,
});

export const askBodySchema = z.object({
  question: z.string().trim().min(3).max(500),
  dealId: z.uuid().optional(),
  documentId: z.uuid().optional(),
  /** Earlier turns of the conversation (newest last); never a source of facts. */
  history: z
    .array(
      z.object({
        question: z.string().trim().min(1).max(500),
        answer: z.string().trim().min(1).max(2_000),
      }),
    )
    .max(6)
    .optional(),
});
export const askResponseSchema = z.object({
  found: z.boolean(),
  answer: z.string().nullable(),
  citations: z.array(
    z.object({
      documentId: z.uuid(),
      fileName: z.string(),
      page: z.number().int(),
      quote: z.string(),
    }),
  ),
});

export const brokerageSchema = z.object({
  id: z.uuid(),
  dealId: z.uuid(),
  termsSource: z.string(),
  termsDocumentId: z.uuid().nullable(),
  terms: z.unknown(),
  termsNote: z.string().nullable(),
  expectedMinor: minor,
  receivedMinor: minor,
  calculation: z.unknown(),
  status: z.string(),
  invoiceReference: z.string().nullable(),
  invoicedOn: z.string().nullable(),
  note: z.string().nullable(),
});

export const brokerageTermsBodySchema = z.object({
  terms: commissionTermsSchema,
  note: z.string().trim().min(3).max(500),
});

export const brokerageUpdateSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("INVOICED"),
    reference: z.string().trim().min(1).max(100),
    on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({ action: z.literal("RECEIVED"), amountMinor: minor }),
  z.object({
    action: z.enum(["DISPUTED", "CANCELLED"]),
    note: z.string().trim().min(3).max(500),
  }),
]);

export const documentSettingsSchema = z.object({
  monthlyPageAllowance: z.number().int().min(0).max(1_000_000),
  pagesUsedThisMonth: z.number().int(),
  dealRetentionYears: z.number().int().min(1).max(30),
  idRetentionDays: z.number().int().min(1).max(3650),
  keepOriginals: z.boolean(),
  keepOriginalsReason: z.string().nullable(),
  buyerShareableTypes: z.array(z.enum(DOCUMENT_TYPES)),
  reminderDays: z.array(z.number().int().min(0).max(60)).max(6),
  escalateAfterDays: z.number().int().min(1).max(30),
  mutedKinds: z.array(z.string()),
  requireRegisteredAgreement: z.boolean(),
});
export const documentSettingsPatchSchema = documentSettingsSchema
  .omit({ pagesUsedThisMonth: true })
  .partial()
  .refine((s) => !s.keepOriginals || (s.keepOriginalsReason ?? "").trim().length >= 10, {
    path: ["keepOriginalsReason"],
    message: "Say why originals are kept (at least 10 characters)",
  });

export const legalRuleSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  version: z.number().int(),
  name: z.record(z.string(), z.string()),
  explanation: z.record(z.string(), z.string()),
  law: z.string(),
  section: z.string(),
  names: z.unknown(),
  effectiveFrom: z.string(),
  effectiveTo: z.string().nullable(),
  parameters: z.unknown(),
  sourceUrl: z.string(),
  reviewedByLawyer: z.boolean(),
});
export const legalRuleVersionBodySchema = z.object({
  code: z.string().min(3).max(60),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  parameters: z.record(z.string(), z.unknown()),
  names: z.array(z.record(z.string(), z.unknown())).default([]),
  section: z.string().min(1).max(100),
  sourceUrl: z.url(),
  reviewedByLawyer: z.boolean().default(false),
});

export const documentRequestBodySchema = z.object({
  /** Defaults to the deal's main contact. */
  contactId: z.uuid().optional(),
  /** A fresh id per click; a retry with the same id never sends twice. */
  idempotencyKey: z.string().min(8).max(100),
});

export const documentRequestResultSchema = z.object({
  messageId: z.uuid(),
  /** QUEUED (on its way), BLOCKED (no consent, quiet hours...), SKIPPED (asked in the last day). */
  status: z.string(),
  reasons: z.array(z.object({ channel: z.string().optional(), reason: z.string() })),
});
