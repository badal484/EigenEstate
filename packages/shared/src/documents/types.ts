/**
 * Document types, extraction schemas (versioned) and built-in checklists (Prompt 8).
 */

export const DOCUMENT_TYPES = [
  "BOOKING_FORM",
  "ALLOTMENT_LETTER",
  "AGREEMENT_FOR_SALE",
  "ADDENDUM",
  "DEMAND_LETTER",
  "PAYMENT_RECEIPT",
  "LOAN_SANCTION_LETTER",
  "TDS_CHALLAN",
  "TDS_CERTIFICATE",
  "SALE_DEED",
  "RERA_CERTIFICATE",
  "OCCUPANCY_CERTIFICATE",
  "COMPLETION_CERTIFICATE",
  "ENCUMBRANCE_CERTIFICATE",
  "TITLE_DEED",
  "KHATA_OR_PROPERTY_CARD",
  "PROPERTY_TAX_RECEIPT",
  "RENT_AGREEMENT",
  "CHANNEL_PARTNER_AGREEMENT",
  "BROKERAGE_MANDATE",
  "BROCHURE_OR_PRICE_SHEET",
  "ID_DOCUMENT",
  "OTHER",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = [
  "PENDING_SCAN",
  "INFECTED",
  "NEEDS_PASSWORD",
  "PROCESSING",
  "NEEDS_BETTER_COPY",
  "HELD",
  "WAITING_ALLOWANCE",
  "FAILED",
  "READY",
  "DUPLICATE",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_SOURCES = ["UPLOAD", "WHATSAPP", "EMAIL", "WIDGET", "SEED"] as const;
export const DOCUMENT_SENSITIVITIES = ["NORMAL", "PERSONAL", "IDENTITY"] as const;
export const FIELD_STATUSES = ["PROPOSED", "CONFIRMED", "EDITED", "REJECTED"] as const;
export const DEADLINE_KINDS = [
  "INSTALMENT",
  "TDS_DEPOSIT",
  "TDS_CERTIFICATE",
  "REGISTRATION",
  "POSSESSION",
  "LOAN_SANCTION_EXPIRY",
  "RENT_LOCK_IN_END",
  "RENT_NOTICE",
  "RENT_RENEWAL",
  "OTHER",
] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];
export const DEADLINE_STATUSES = [
  "UPCOMING",
  "DUE_SOON",
  "OVERDUE",
  "DONE",
  "CANCELLED",
  "WAIVED",
] as const;
export const DEADLINE_SOURCES = [
  "DOCUMENT_FIELD",
  "LEGAL_RULE",
  "PAYMENT_SCHEDULE",
  "MANUAL",
] as const;
export const BROKERAGE_STATUSES = [
  "NOT_YET_DUE",
  "INVOICEABLE",
  "INVOICED",
  "PAID",
  "PART_PAID",
  "DISPUTED",
  "CANCELLED",
] as const;

/** Accepted uploads (checked by content, not by name). 50 MB at most. */
export const DOCUMENT_MAX_BYTES = 50 * 1024 * 1024;
export const DOCUMENT_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/tiff",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;
export type DocumentContentType = (typeof DOCUMENT_CONTENT_TYPES)[number];

/** The file type from its first bytes (never from the name), or null when not accepted. */
export function sniffContentType(bytes: Uint8Array): DocumentContentType | null {
  const b = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, len: number) =>
    String.fromCharCode(...Array.from(bytes.slice(from, from + len)));
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x89 && ascii(1, 3) === "PNG") return "image/png";
  if (
    (b(0) === 0x49 && b(1) === 0x49 && b(2) === 0x2a) ||
    (b(0) === 0x4d && b(1) === 0x4d && b(3) === 0x2a)
  )
    return "image/tiff";
  if (ascii(4, 4) === "ftyp" && /heic|heix|hevc|mif1|msf1|heif/.test(ascii(8, 4)))
    return "image/heic";
  if (b(0) === 0x50 && b(1) === 0x4b && b(2) === 0x03 && b(3) === 0x04) {
    // A ZIP: a DOCX has word/ inside (checked again when read).
    const head = ascii(0, Math.min(bytes.length, 4000));
    if (head.includes("word/") || head.includes("[Content_Types].xml"))
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  return null;
}

export const FIELD_VALUE_TYPES = [
  "DATE",
  "RELATIVE_DATE",
  "MONEY",
  "PERCENT",
  "AREA",
  "TEXT",
  "PARTY",
  "CLAUSE",
  "NUMBER",
  "MONTHS",
  "DAYS",
  "PLAN_ROW",
] as const;
export type FieldValueType = (typeof FIELD_VALUE_TYPES)[number];

export interface FieldDefinition {
  key: string;
  type: FieldValueType;
  /** Several values (parties, payment plan rows). */
  many?: boolean;
  /** Turns into a deadline or other fact once confirmed. */
  feeds?: "DEADLINE" | "BOOKING" | "BROKERAGE" | "REGISTRATION";
}

export interface ExtractionSchema {
  type: DocumentType;
  version: number;
  fields: FieldDefinition[];
}

const f = (
  key: string,
  type: FieldValueType,
  extra: Partial<FieldDefinition> = {},
): FieldDefinition => ({
  key,
  type,
  ...extra,
});

/** Versioned extraction schemas. A new version is a new entry (old runs keep theirs). */
export const EXTRACTION_SCHEMAS: ExtractionSchema[] = [
  {
    type: "AGREEMENT_FOR_SALE",
    version: 1,
    fields: [
      f("buyerName", "PARTY", { many: true }),
      f("sellerName", "PARTY"),
      f("unit", "TEXT"),
      f("carpetArea", "AREA"),
      f("price", "MONEY"),
      f("paymentPlan", "PLAN_ROW", { many: true, feeds: "BOOKING" }),
      f("possessionDate", "DATE", { feeds: "DEADLINE" }),
      f("gracePeriod", "MONTHS"),
      f("delayInterestClause", "CLAUSE"),
      f("cancellationClause", "CLAUSE"),
      f("refundClause", "CLAUSE"),
      f("agreementDate", "DATE"),
      f("executionDate", "DATE", { feeds: "DEADLINE" }),
    ],
  },
  {
    type: "ALLOTMENT_LETTER",
    version: 1,
    fields: [
      f("buyerName", "PARTY", { many: true }),
      f("unit", "TEXT"),
      f("price", "MONEY"),
      f("allotmentDate", "DATE"),
      f("paymentPlan", "PLAN_ROW", { many: true, feeds: "BOOKING" }),
    ],
  },
  {
    type: "DEMAND_LETTER",
    version: 1,
    fields: [
      f("unit", "TEXT"),
      f("stage", "TEXT"),
      f("amountDue", "MONEY"),
      f("dueDate", "DATE"),
      f("demandDate", "DATE"),
    ],
  },
  {
    type: "LOAN_SANCTION_LETTER",
    version: 1,
    fields: [
      f("borrowerName", "PARTY", { many: true }),
      f("lender", "TEXT"),
      f("sanctionedAmount", "MONEY"),
      f("sanctionDate", "DATE"),
      f("validUntil", "DATE", { feeds: "DEADLINE" }),
      f("interestRate", "PERCENT"),
    ],
  },
  {
    type: "SALE_DEED",
    version: 1,
    fields: [
      f("buyerName", "PARTY", { many: true }),
      f("sellerName", "PARTY", { many: true }),
      f("executionDate", "DATE", { feeds: "DEADLINE" }),
      f("consideration", "MONEY"),
      f("registrationNumber", "TEXT", { feeds: "REGISTRATION" }),
      f("registrationDate", "DATE", { feeds: "REGISTRATION" }),
    ],
  },
  {
    type: "CHANNEL_PARTNER_AGREEMENT",
    version: 1,
    fields: [
      f("partnerName", "PARTY"),
      f("commissionRate", "PERCENT", { feeds: "BROKERAGE" }),
      f("commissionSlabs", "CLAUSE", { feeds: "BROKERAGE" }),
      f("commissionBase", "TEXT", { feeds: "BROKERAGE" }),
      f("payoutTrigger", "CLAUSE", { feeds: "BROKERAGE" }),
      f("paymentTermsDays", "DAYS"),
      f("validFrom", "DATE"),
      f("validUntil", "DATE"),
    ],
  },
  {
    type: "BROKERAGE_MANDATE",
    version: 1,
    fields: [
      f("partnerName", "PARTY"),
      f("commissionRate", "PERCENT", { feeds: "BROKERAGE" }),
      f("commissionSlabs", "CLAUSE", { feeds: "BROKERAGE" }),
      f("commissionBase", "TEXT", { feeds: "BROKERAGE" }),
      f("payoutTrigger", "CLAUSE", { feeds: "BROKERAGE" }),
      f("paymentTermsDays", "DAYS"),
      f("validUntil", "DATE"),
    ],
  },
  {
    type: "PAYMENT_RECEIPT",
    version: 1,
    fields: [f("amount", "MONEY"), f("receivedOn", "DATE"), f("receiptNumber", "TEXT")],
  },
  {
    type: "TDS_CHALLAN",
    version: 1,
    fields: [f("amount", "MONEY"), f("depositedOn", "DATE"), f("acknowledgementNumber", "TEXT")],
  },
  {
    type: "TDS_CERTIFICATE",
    version: 1,
    fields: [f("amount", "MONEY"), f("issuedOn", "DATE"), f("certificateNumber", "TEXT")],
  },
  {
    type: "RENT_AGREEMENT",
    version: 1,
    fields: [
      f("tenantName", "PARTY", { many: true }),
      f("landlordName", "PARTY", { many: true }),
      f("monthlyRent", "MONEY"),
      f("startDate", "DATE"),
      f("endDate", "DATE", { feeds: "DEADLINE" }),
      f("lockInMonths", "MONTHS", { feeds: "DEADLINE" }),
      f("noticeDays", "DAYS", { feeds: "DEADLINE" }),
      f("escalationPercent", "PERCENT"),
      f("renewalClause", "CLAUSE"),
    ],
  },
  {
    type: "OCCUPANCY_CERTIFICATE",
    version: 1,
    fields: [f("issuedOn", "DATE"), f("certificateNumber", "TEXT")],
  },
  {
    type: "ENCUMBRANCE_CERTIFICATE",
    version: 1,
    fields: [
      f("ownerName", "PARTY", { many: true }),
      f("periodFrom", "DATE"),
      f("periodTo", "DATE"),
    ],
  },
  {
    type: "TITLE_DEED",
    version: 1,
    fields: [f("ownerName", "PARTY", { many: true }), f("executionDate", "DATE")],
  },
  {
    type: "KHATA_OR_PROPERTY_CARD",
    version: 1,
    fields: [f("ownerName", "PARTY", { many: true }), f("propertyNumber", "TEXT")],
  },
];

export function schemaFor(type: DocumentType): ExtractionSchema | null {
  return (
    EXTRACTION_SCHEMAS.filter((s) => s.type === type).sort((a, b) => b.version - a.version)[0] ??
    null
  );
}

/** A plan row: a share or amount, due on a date or relative to a trigger (never guessed). */
export interface PlanRowValue {
  label: string;
  percentBps: number | null;
  amountMinor: string | null;
  dueDate: string | null;
  relative: { trigger: string; offsetDays: number } | null;
}

export const CHECKLIST_KINDS = [
  "NEW_BOOKING_PRIMARY",
  "RESALE_PURCHASE",
  "RENTAL",
  "CHANNEL_PARTNER_MANDATE",
] as const;
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];

export interface ChecklistItemDefinition {
  key: string;
  /** Any of these document types satisfies the item. */
  types: DocumentType[];
  optional?: boolean;
  /** Field whose date, once passed, makes the item EXPIRED. */
  expiresWith?: string;
}

export const CHECKLISTS: Record<ChecklistKind, ChecklistItemDefinition[]> = {
  NEW_BOOKING_PRIMARY: [
    { key: "bookingForm", types: ["BOOKING_FORM"] },
    { key: "allotmentLetter", types: ["ALLOTMENT_LETTER"] },
    { key: "agreementForSale", types: ["AGREEMENT_FOR_SALE"] },
    { key: "paymentReceipts", types: ["PAYMENT_RECEIPT"] },
    { key: "buyerId", types: ["ID_DOCUMENT"] },
    { key: "reraCertificate", types: ["RERA_CERTIFICATE"] },
    {
      key: "loanSanction",
      types: ["LOAN_SANCTION_LETTER"],
      optional: true,
      expiresWith: "validUntil",
    },
  ],
  RESALE_PURCHASE: [
    { key: "titleDeed", types: ["TITLE_DEED", "SALE_DEED"] },
    { key: "encumbrance", types: ["ENCUMBRANCE_CERTIFICATE"] },
    { key: "khata", types: ["KHATA_OR_PROPERTY_CARD"] },
    { key: "propertyTax", types: ["PROPERTY_TAX_RECEIPT"] },
    { key: "occupancy", types: ["OCCUPANCY_CERTIFICATE"] },
    { key: "sellerId", types: ["ID_DOCUMENT"] },
  ],
  RENTAL: [
    { key: "rentAgreement", types: ["RENT_AGREEMENT"], expiresWith: "endDate" },
    { key: "tenantId", types: ["ID_DOCUMENT"] },
  ],
  CHANNEL_PARTNER_MANDATE: [
    {
      key: "mandate",
      types: ["CHANNEL_PARTNER_AGREEMENT", "BROKERAGE_MANDATE"],
      expiresWith: "validUntil",
    },
    { key: "bookingForm", types: ["BOOKING_FORM"] },
    { key: "agreementForSale", types: ["AGREEMENT_FOR_SALE"] },
    { key: "registrationProof", types: ["SALE_DEED"], optional: true },
  ],
};

export type ChecklistItemStatus = "FOUND" | "MISSING" | "EXPIRED" | "INCONSISTENT";

/**
 * Checklist items as the customer reads them in the "Request from customer" message (the
 * document_requested template's {{document}}). English and Hindi; other languages use English
 * until translated. Items a customer does not hold (the partner mandate) are not listed.
 */
export const CHECKLIST_REQUEST_NAMES: Record<string, { en: string; hi: string }> = {
  bookingForm: { en: "signed booking form", hi: "हस्ताक्षरित बुकिंग फ़ॉर्म" },
  allotmentLetter: { en: "allotment letter", hi: "आवंटन पत्र" },
  agreementForSale: { en: "agreement for sale", hi: "बिक्री अनुबंध" },
  paymentReceipts: { en: "payment receipts", hi: "भुगतान रसीदें" },
  buyerId: {
    en: "identity proof (for example your PAN card)",
    hi: "पहचान प्रमाण (जैसे आपका PAN कार्ड)",
  },
  reraCertificate: { en: "RERA certificate", hi: "RERA प्रमाणपत्र" },
  loanSanction: { en: "loan sanction letter", hi: "ऋण स्वीकृति पत्र" },
  titleDeed: { en: "title deed", hi: "स्वामित्व विलेख" },
  encumbrance: { en: "encumbrance certificate", hi: "भार प्रमाणपत्र" },
  khata: { en: "khata or property card", hi: "खाता या संपत्ति कार्ड" },
  propertyTax: { en: "property tax receipt", hi: "संपत्ति कर रसीद" },
  occupancy: { en: "occupancy certificate", hi: "अधिभोग प्रमाणपत्र" },
  sellerId: {
    en: "identity proof (for example your PAN card)",
    hi: "पहचान प्रमाण (जैसे आपका PAN कार्ड)",
  },
  rentAgreement: { en: "rent agreement", hi: "किराया अनुबंध" },
  tenantId: {
    en: "identity proof (for example your PAN card)",
    hi: "पहचान प्रमाण (जैसे आपका PAN कार्ड)",
  },
  registrationProof: { en: "registered sale deed", hi: "पंजीकृत बिक्री विलेख" },
};

/** The item's name in the first of these languages that has one (then English). */
export function checklistRequestName(
  key: string,
  languages: Array<string | null | undefined>,
): string | null {
  const names = CHECKLIST_REQUEST_NAMES[key];
  if (!names) return null;
  for (const l of languages) if (l === "en" || l === "hi") return names[l];
  return names.en;
}

/** Fixed notice on due-diligence screens (translated in the app). */
export const DUE_DILIGENCE_NOTICE_KEY = "documents.dueDiligence.notice";

/** Document types that are about a person's identity (always IDENTITY sensitivity). */
export const IDENTITY_TYPES: DocumentType[] = ["ID_DOCUMENT"];
