import { createHash, randomUUID } from "node:crypto";
import {
  estimateCostPaise,
  type EmbeddingAdapter,
  type ModelAdapter,
  ModelError,
  toVectorLiteral,
} from "@eigen/agent";
import {
  checkEntitlement,
  type Db,
  emitEvent,
  type EncryptionService,
  type EventActor,
  type TenantTx,
} from "@eigen/db";
import {
  addDaysTo,
  DOCUMENT_MAX_BYTES,
  type DocumentType,
  findAadhaar,
  IDENTITY_TYPES,
  maskAadhaar,
  schemaFor,
  sniffContentType,
  standardDigits,
  todayIn,
} from "@eigen/shared";
import type { Prisma } from "@prisma/client";
import { checkPageAllowance } from "./allowance.ts";
import { embeddedFakeText, pdfWithText, pngWithText } from "./fake-text.ts";
import {
  blackout,
  type Box,
  cleanPng,
  findQrCodes,
  imagePages,
  imageQuality,
  textPageImage,
} from "./image.ts";
import { identityLayout, type LocalOcr, LocalOcrUnavailable, localPreMask } from "./local-ocr.ts";
import { decideLinks, type LinkContext } from "./link.ts";
import {
  classifyDocument,
  DOCUMENT_PROMPT_VERSION,
  extractFields,
  prepareForModel,
} from "./model.ts";
import { crossCheck, normalizeField } from "./normalize.ts";
import {
  PdfPasswordNeeded,
  pdfFromImages,
  pdfPageCount,
  pdfTextPages,
  renderPdfPages,
} from "./pdf.ts";
import {
  type DocumentReader,
  detectPageLanguage,
  hasUsableText,
  type ReadInput,
  type ReadPage,
  ReaderUnavailable,
} from "./reader.ts";
import { ScannerUnavailable, type VirusScanner } from "./scanner.ts";
import type { FileStore } from "./storage.ts";

/**
 * The document pipeline (Prompt 8), in a fixed order that fails closed:
 *   receive (size, type by content, fingerprint, duplicate) -> encrypt and store
 *   -> virus scan (nothing is read or shown before it passes; scanner down = wait)
 *   -> password (asked once, never stored) -> pages (HEIC, rotation, quality: blurry or dark
 *   asks for a better copy) -> read (text layer, Sarvam or FAKE, page by page, 10-page parts)
 *   -> mask (Aadhaar in text and images, QR codes; original deleted unless kept with a reason)
 *   -> classify (masked text only) -> split combined scans -> chunks for search -> link
 *   -> extract (quote rule in code) -> READY.
 * Each step records its result, so running it again continues where it stopped.
 */

export interface DocumentDeps {
  db: Db;
  encryption: EncryptionService;
  store: FileStore;
  scanner: VirusScanner;
  /** OCR for scanned pages (Sarvam or FAKE); null: scanned pages cannot be read yet. */
  reader: DocumentReader | null;
  /**
   * The local first pass on our own server (Tesseract or FAKE) that masks Aadhaar numbers and
   * QR codes before the reader sees a page; null: scanned pages wait (fail closed).
   */
  localOcr: LocalOcr | null;
  model: ModelAdapter;
  embeddings: EmbeddingAdapter;
  usdToInr: number;
  /** Tests: how long a document may wait for a busy AI service (default MODEL_WAIT_LIMIT_MS). */
  modelWaitLimitMs?: number;
  logger?: { info(o: object, m: string): void; warn(o: object, m: string): void };
}

export const DOCUMENT_ACTOR: EventActor = { type: "SYSTEM", label: "documents" };
const SCHEMA_PREFIX = "documents";

export class DocumentRejected extends Error {
  constructor(readonly code: "TOO_LARGE" | "TYPE_NOT_ALLOWED" | "EMPTY") {
    super(code);
    this.name = "DocumentRejected";
  }
}

export async function activity(
  tx: TenantTx,
  doc: { id: string; organizationId: string },
  action: string,
  detail: Record<string, unknown> = {},
  actorUserId: string | null = null,
) {
  await tx.documentActivity.create({
    data: {
      organizationId: doc.organizationId,
      documentId: doc.id,
      action,
      detail: detail as Prisma.InputJsonValue,
      actorUserId,
    },
  });
}

export interface ReceiveInput {
  orgId: string;
  bytes: Uint8Array;
  fileName: string;
  source: "UPLOAD" | "WHATSAPP" | "EMAIL" | "WIDGET" | "SEED";
  uploadedByUserId: string | null;
  context: LinkContext;
  sourceRef?: string | null;
  /** Email from someone who is not a team member or a known contact: held for a person. */
  hold?: boolean;
}

/**
 * Takes a new file: checks size and type by content, fingerprints it, links a duplicate to the
 * first copy (never processed or billed twice), otherwise stores the bytes ENCRYPTED with the
 * company key and records PENDING_SCAN. Nothing reads the content here.
 */
export async function receiveDocument(deps: DocumentDeps, tx: TenantTx, input: ReceiveInput) {
  if (!input.bytes.length) throw new DocumentRejected("EMPTY");
  if (input.bytes.length > DOCUMENT_MAX_BYTES) throw new DocumentRejected("TOO_LARGE");
  const contentType = sniffContentType(input.bytes);
  if (!contentType) throw new DocumentRejected("TYPE_NOT_ALLOWED");
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const dup = await tx.$queryRaw<Array<{ id: string | null }>>`
    SELECT document_duplicate_of(${sha256}) AS id`;
  const duplicateOf = dup[0]?.id ?? null;
  const id = randomUUID();
  const base = {
    id,
    organizationId: input.orgId,
    source: input.source,
    fileName: input.fileName.slice(0, 200) || "document",
    contentType,
    sizeBytes: input.bytes.length,
    sha256,
    uploadedByUserId: input.uploadedByUserId,
    sourceRef: input.sourceRef ?? null,
    contactId: input.context.contactId ?? null,
    dealId: input.context.dealId ?? null,
    bookingId: input.context.bookingId ?? null,
    projectId: input.context.projectId ?? null,
    listingId: input.context.listingId ?? null,
    channelPartnerFirmId: input.context.channelPartnerFirmId ?? null,
  };
  if (duplicateOf) {
    const doc = await tx.document.create({
      data: { ...base, status: "DUPLICATE", stage: "DONE", duplicateOfId: duplicateOf },
    });
    await activity(tx, doc, "DUPLICATE", { duplicateOfId: duplicateOf }, input.uploadedByUserId);
    return doc;
  }
  const key = `orgs/${input.orgId}/documents/${id}/original`;
  await deps.store.put(key, await deps.encryption.encryptBytes(tx, input.orgId, input.bytes));
  const doc = await tx.document.create({
    data: {
      ...base,
      originalKey: key,
      status: input.hold ? "HELD" : "PENDING_SCAN",
      stage: input.hold ? "HELD" : "RECEIVED",
    },
  });
  await activity(
    tx,
    doc,
    "RECEIVED",
    { source: input.source, sizeBytes: input.bytes.length },
    input.uploadedByUserId,
  );
  if (!input.hold) {
    await emitEvent(tx, {
      type: "document.received",
      organizationId: input.orgId,
      payload: { documentId: id, source: input.source },
      actor: input.uploadedByUserId
        ? { type: "USER", userId: input.uploadedByUserId }
        : DOCUMENT_ACTOR,
      entity: { type: "document", id },
    });
  } else {
    await emitEvent(tx, {
      type: "document.needs_attention",
      organizationId: input.orgId,
      payload: { documentId: id, reason: "HELD" },
      actor: DOCUMENT_ACTOR,
    });
  }
  return doc;
}

type Outcome =
  | "SCANNED"
  | "INFECTED"
  | "WAITING_SCANNER"
  | "NEEDS_PASSWORD"
  | "NEEDS_BETTER_COPY"
  | "WAITING_READER"
  | "WAITING_MODEL"
  | "WAITING_ALLOWANCE"
  | "FAILED"
  | "READY"
  | "SKIPPED";

async function load(deps: DocumentDeps, orgId: string, id: string) {
  return deps.db.withOrg(orgId, (tx) => tx.document.findUnique({ where: { id } }));
}

/** Reads and decrypts a stored file (the masked copy for people; the original only inside). */
export async function readStoredFile(
  deps: Pick<DocumentDeps, "db" | "store" | "encryption">,
  orgId: string,
  key: string,
): Promise<Buffer> {
  return readOriginal(deps as DocumentDeps, orgId, key);
}

async function readOriginal(deps: DocumentDeps, orgId: string, key: string): Promise<Buffer> {
  const sealed = await deps.store.get(key);
  return deps.db.withOrg(orgId, (tx) => deps.encryption.decryptBytes(tx, orgId, sealed));
}

async function putEncrypted(deps: DocumentDeps, orgId: string, key: string, bytes: Buffer) {
  await deps.store.put(
    key,
    await deps.db.withOrg(orgId, (tx) => deps.encryption.encryptBytes(tx, orgId, bytes)),
  );
}

async function setState(
  deps: DocumentDeps,
  orgId: string,
  id: string,
  data: Prisma.DocumentUncheckedUpdateInput,
  action?: string,
  detail: Record<string, unknown> = {},
) {
  await deps.db.withOrg(orgId, async (tx) => {
    await tx.document.update({ where: { id }, data });
    if (action) await activity(tx, { id, organizationId: orgId }, action, detail);
  });
}

/** How long a document keeps waiting for a busy or unavailable AI service before it fails. */
export const MODEL_WAIT_LIMIT_MS = 24 * 3_600_000;

/** Step 1: the virus scan. Returns false when processing must stop for now. */
async function scanStep(
  deps: DocumentDeps,
  orgId: string,
  doc: { id: string; originalKey: string | null; stage: string },
): Promise<Outcome> {
  if (!doc.originalKey) return "FAILED";
  const bytes = await readOriginal(deps, orgId, doc.originalKey);
  try {
    const result = await deps.scanner.scan(bytes);
    if (!result.clean) {
      await deps.db.withOrg(orgId, async (tx) => {
        await tx.document.update({
          where: { id: doc.id },
          data: { status: "INFECTED", stage: "BLOCKED" },
        });
        await activity(tx, { id: doc.id, organizationId: orgId }, "INFECTED", {
          scanner: deps.scanner.name,
          signature: result.signature,
        });
        await emitEvent(tx, {
          type: "document.needs_attention",
          organizationId: orgId,
          payload: { documentId: doc.id, reason: "INFECTED" },
          actor: DOCUMENT_ACTOR,
        });
      });
      return "INFECTED";
    }
    await setState(deps, orgId, doc.id, { status: "PROCESSING", stage: "SCANNED" }, "SCANNED", {
      scanner: deps.scanner.name,
    });
    return "SCANNED";
  } catch (error) {
    if (!(error instanceof ScannerUnavailable)) throw error;
    // Fail closed: the file waits; the worker tries again later.
    if (doc.stage !== "WAITING_SCANNER") {
      await setState(deps, orgId, doc.id, { stage: "WAITING_SCANNER" }, "SCANNER_UNAVAILABLE");
    } else {
      await setState(deps, orgId, doc.id, { stage: "WAITING_SCANNER" });
    }
    return "WAITING_SCANNER";
  }
}

interface WorkPage {
  pageNumber: number;
  /** Page image (scans, photos and rendered PDF pages): masking, OCR and the page view. */
  png?: Buffer;
  textLayer?: string;
  textItems?: Array<{ text: string; box: Box }>;
  /** Test files only: the text the FAKE readers read (see fake-text.ts). */
  fakeText?: string;
}

/** Boxes of text items (a digital page) that hold one of the Aadhaar numbers found. */
function itemBoxes(items: Array<{ text: string; box: Box }>, numbers: string[]): Box[] {
  if (!numbers.length) return [];
  return items
    .filter((i) => {
      const d = standardDigits(i.text).replace(/[\s-]/g, "");
      // A whole number, or one of its groups of 4 when the number is split across items.
      return numbers.some(
        (n) => d.includes(n) || [n.slice(0, 4), n.slice(4, 8)].some((g) => d === g),
      );
    })
    .map((i) => i.box);
}

/** Block text as stored and shown: Aadhaar-shaped numbers masked even without a keyword. */
const maskBlock = (text: string) => maskAadhaar(text, { identityDocument: true }).text;

async function settings(deps: DocumentDeps, orgId: string) {
  return deps.db.withOrg(orgId, async (tx) => {
    const s = await tx.documentSettings.findUnique({ where: { organizationId: orgId } });
    if (s) return s;
    await tx.documentSettings.createMany({
      data: [{ organizationId: orgId }],
      skipDuplicates: true,
    });
    return tx.documentSettings.findUniqueOrThrow({ where: { organizationId: orgId } });
  });
}

/** Text of the page's blocks that hold an Aadhaar number (or its last 4 digits), as boxes. */
function aadhaarBoxes(page: ReadPage, last4s: string[]): Box[] {
  if (!last4s.length) return [];
  return page.blocks
    .filter((b) => {
      const t = standardDigits(b.text).replace(/[\s-]/g, "");
      return b.box && last4s.some((l) => new RegExp(`\\d{8}${l}`).test(t));
    })
    .map((b) => b.box!);
}

export interface ProcessOptions {
  /** A PDF password typed by a person (used in memory for this run only, never stored). */
  password?: string;
  /** Read even if the copy looked blurry or dark (a person chose to). */
  ignoreQuality?: boolean;
}

/**
 * Runs the pipeline for one document as far as it can go. Safe to run again at any time: a
 * finished step is not repeated, a waiting step (scanner down, OCR busy) is tried again.
 */
export async function processDocument(
  deps: DocumentDeps,
  orgId: string,
  documentId: string,
  options: ProcessOptions = {},
): Promise<Outcome> {
  let doc = await load(deps, orgId, documentId);
  if (!doc) return "SKIPPED";
  if (["INFECTED", "READY", "DUPLICATE", "HELD", "FAILED"].includes(doc.status)) return "SKIPPED";
  if (doc.status === "NEEDS_PASSWORD" && !options.password) return "NEEDS_PASSWORD";
  if (doc.status === "NEEDS_BETTER_COPY" && !options.ignoreQuality) return "NEEDS_BETTER_COPY";

  // 1. Virus scan first. Nothing below runs before it passes.
  if (doc.status === "PENDING_SCAN") {
    const scanned = await scanStep(deps, orgId, doc);
    if (scanned !== "SCANNED") return scanned;
    doc = (await load(deps, orgId, documentId))!;
  }
  if (!doc.originalKey && !doc.maskedKey) return "FAILED";

  try {
    const cfg = await settings(deps, orgId);
    // Billing (the entitlements service): new document processing stops when the account is
    // restricted, the plan has no documents or the trial's pages are used up. The document waits
    // (nothing is read) and continues once billing allows it again.
    if (doc.pageCount === 0) {
      const billing = await deps.db.withOrg(orgId, (tx) =>
        checkEntitlement(tx, orgId, "DOCUMENT_PROCESS"),
      );
      if (!billing.allowed) {
        await setState(
          deps,
          orgId,
          doc.id,
          {
            status: "WAITING_ALLOWANCE",
            stage: "WAITING_ALLOWANCE",
            failureReason: `BILLING_${billing.reason}`,
          },
          doc.status === "WAITING_ALLOWANCE" ? undefined : "BILLING_PAUSED",
        );
        return "WAITING_ALLOWANCE";
      }
    }
    // Allowance: new documents wait when this month's pages are used up.
    const used = await deps.db.withOrg(orgId, async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ n: number }>
      >`SELECT document_pages_this_month() AS n`;
      return Number(rows[0]?.n ?? 0);
    });
    if (doc.pageCount === 0 && used >= cfg.monthlyPageAllowance) {
      await deps.db.withOrg(orgId, (tx) => checkPageAllowance(tx, orgId));
      await setState(
        deps,
        orgId,
        doc.id,
        { status: "WAITING_ALLOWANCE", stage: "WAITING_ALLOWANCE" },
        doc.status === "WAITING_ALLOWANCE" ? undefined : "ALLOWANCE_USED",
      );
      return "WAITING_ALLOWANCE";
    }
    if (doc.status === "WAITING_ALLOWANCE")
      await setState(deps, orgId, doc.id, { status: "PROCESSING" });

    const bytes = await readOriginal(deps, orgId, (doc.originalKey ?? doc.maskedKey)!);

    // 2. Pages (password, images, quality).
    const work: WorkPage[] = [];
    const fakeTexts = embeddedFakeText(bytes);
    if (doc.contentType === "application/pdf") {
      let count: number;
      try {
        count = await pdfPageCount(bytes, options.password);
      } catch (error) {
        if (error instanceof PdfPasswordNeeded) {
          await deps.db.withOrg(orgId, async (tx) => {
            await tx.document.update({
              where: { id: doc!.id },
              data: {
                status: "NEEDS_PASSWORD",
                stage: "NEEDS_PASSWORD",
                flags: { set: [...new Set([...doc!.flags, "PASSWORD"])] },
              },
            });
            await activity(tx, doc!, error.wrongPassword ? "PASSWORD_WRONG" : "NEEDS_PASSWORD");
            if (!error.wrongPassword)
              await emitEvent(tx, {
                type: "document.needs_attention",
                organizationId: orgId,
                payload: { documentId: doc!.id, reason: "PASSWORD" },
                actor: DOCUMENT_ACTOR,
              });
          });
          return "NEEDS_PASSWORD";
        }
        throw error;
      }
      const text = await pdfTextPages(bytes, options.password);
      // Every page as an image: scanned pages are masked and read from it, and every page is
      // shown and downloaded only as a masked image.
      const pngs = await renderPdfPages(
        bytes,
        options.password,
        Array.from({ length: count }, (_, i) => i + 1),
      );
      for (let p = 1; p <= count; p++) {
        const t = text.find((x) => x.pageNumber === p);
        work.push({
          pageNumber: p,
          png: pngs[p - 1],
          textLayer: t?.text ?? "",
          textItems: t?.items ?? [],
          fakeText: fakeTexts?.[p - 1],
        });
      }
    } else if (doc.contentType.startsWith("image/")) {
      const pages = await imagePages(bytes, doc.contentType);
      const flags: string[] = [];
      for (const [i, p] of pages.entries()) {
        const q = await imageQuality(p.png);
        if (q.blurry) flags.push("BLURRY");
        if (q.dark) flags.push("DARK");
        work.push({ pageNumber: i + 1, png: p.png, fakeText: fakeTexts?.[i] });
      }
      if (flags.length && !options.ignoreQuality) {
        await deps.db.withOrg(orgId, async (tx) => {
          await tx.document.update({
            where: { id: doc!.id },
            data: {
              status: "NEEDS_BETTER_COPY",
              stage: "NEEDS_BETTER_COPY",
              flags: { set: [...new Set([...doc!.flags, ...flags])] },
            },
          });
          await activity(tx, doc!, "NEEDS_BETTER_COPY", { flags: [...new Set(flags)] });
          await emitEvent(tx, {
            type: "document.needs_attention",
            organizationId: orgId,
            payload: { documentId: doc!.id, reason: "BETTER_COPY" },
            actor: DOCUMENT_ACTOR,
          });
        });
        return "NEEDS_BETTER_COPY";
      }
    } else {
      // DOCX: text only (one page).
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      work.push({ pageNumber: 1, textLayer: result.value });
    }
    await setState(deps, orgId, doc.id, {
      pageCount: work.length,
      stage: "READING",
      status: "PROCESSING",
    });

    // 3. Read each page. Digital pages: the text layer, masked before anything reads it.
    // Scanned pages: the LOCAL pass (our server) finds Aadhaar numbers and QR codes and blacks
    // them out; identity-looking pages are read here and never leave; only masked images go to
    // the outside reader (parts of 10).
    const existing = await deps.db.withOrg(orgId, (tx) =>
      tx.documentPage.findMany({
        where: { documentId: doc!.id },
        select: { pageNumber: true, maskedBoxes: true },
      }),
    );
    const done = new Set(existing.map((p) => p.pageNumber));
    const boxesByPage = new Map<number, Box[]>(
      existing.map((p) => [p.pageNumber, p.maskedBoxes as unknown as Box[]]),
    );
    const addBoxes = (page: number, boxes: Box[]) => {
      if (boxes.length) boxesByPage.set(page, [...(boxesByPage.get(page) ?? []), ...boxes]);
    };
    const read: ReadPage[] = [];
    const keptLocal: Array<{ page: number; reasons: string[] }> = [];
    const toSend: Array<{ pageNumber: number; png: Buffer; fakeText?: string }> = [];
    let aadhaarFound = 0;
    const isDocx = doc.contentType.includes("wordprocessingml");
    for (const w of work) {
      if (done.has(w.pageNumber)) continue;
      if (w.textLayer !== undefined && (isDocx || hasUsableText(w.textLayer))) {
        const layout = identityLayout(w.textLayer);
        const found = findAadhaar(w.textLayer, { identityDocument: layout });
        const numbers = found.map((m) =>
          standardDigits(w.textLayer!.slice(m.start, m.end)).replace(/[\s-]/g, ""),
        );
        const qrs = w.png ? await findQrCodes(w.png) : [];
        const aadhaarQr = qrs.some((q) => q.aadhaarLike);
        addBoxes(w.pageNumber, [
          ...itemBoxes(w.textItems ?? [], numbers),
          ...qrs.filter((q) => q.aadhaarLike || layout).map((q) => q.box),
        ]);
        if (layout || aadhaarQr)
          keptLocal.push({
            page: w.pageNumber,
            reasons: [...(layout ? ["ID_LAYOUT"] : []), ...(aadhaarQr ? ["AADHAAR_QR"] : [])],
          });
        const text = maskAadhaar(w.textLayer, { identityDocument: layout }).text;
        read.push({
          pageNumber: w.pageNumber,
          text,
          markdown: text,
          method: "TEXT_LAYER",
          language: detectPageLanguage(text),
          blocks: (w.textItems ?? []).map((i) => ({ text: maskBlock(i.text), box: i.box })),
        });
        continue;
      }
      if (!w.png) continue;
      if (!deps.localOcr) {
        // Fail closed: without the local pass nothing unmasked may be sent, so scans wait.
        await setState(
          deps,
          orgId,
          doc.id,
          { stage: "WAITING_READER", failureReason: "NO_LOCAL_OCR" },
          doc.stage === "WAITING_READER" ? undefined : "NO_LOCAL_OCR",
        );
        return "WAITING_READER";
      }
      const pm = await localPreMask(deps.localOcr, w.png, { fakeText: w.fakeText });
      addBoxes(w.pageNumber, pm.boxes);
      if (pm.idLike) {
        keptLocal.push({ page: w.pageNumber, reasons: pm.reasons });
        read.push({
          pageNumber: w.pageNumber,
          text: pm.text,
          markdown: pm.text,
          method: "LOCAL_OCR",
          language: detectPageLanguage(pm.text),
          blocks: pm.lines,
        });
      } else {
        toSend.push({
          pageNumber: w.pageNumber,
          // Re-encoded: nothing of the original file (metadata, hidden chunks) goes along.
          png: await cleanPng(await blackout(w.png, pm.boxes)),
          fakeText:
            w.fakeText === undefined
              ? undefined
              : maskAadhaar(w.fakeText, { identityDocument: false }).text,
        });
      }
    }
    if (toSend.length) {
      if (!deps.reader?.configured) {
        await setState(
          deps,
          orgId,
          doc.id,
          { stage: "WAITING_READER", failureReason: "NO_OCR" },
          doc.stage === "WAITING_READER" ? undefined : "NO_OCR",
        );
        return "WAITING_READER";
      }
      for (let i = 0; i < toSend.length; i += 10) {
        const part = toSend.slice(i, i + 10);
        const pages = part.map((p) => p.pageNumber);
        const texts = part.every((p) => p.fakeText !== undefined)
          ? part.map((p) => p.fakeText!)
          : null;
        const input: ReadInput =
          part.length === 1
            ? {
                bytes: texts ? pngWithText(part[0]!.png, texts) : part[0]!.png,
                contentType: "image/png",
                pages,
              }
            : {
                bytes: texts
                  ? await pdfWithText(await pdfFromImages(part.map((p) => p.png)), texts)
                  : await pdfFromImages(part.map((p) => p.png)),
                contentType: "application/pdf",
                pages,
              };
        const res = await deps.reader.read(input, async (n) =>
          setState(deps, orgId, doc!.id, { pagesDone: done.size + read.length + n }),
        );
        read.push(...res);
      }
    }

    // 4. Second safety net: mask again what came back (text and boxes).
    const identityGuess =
      keptLocal.length > 0 ||
      read.some(
        (p) =>
          /aadhaa?r|आधार|government of india|भारत सरकार/i.test(p.text) &&
          /\d{4}\s?\d{4}\s?\d{4}/.test(standardDigits(p.text)),
      );
    const masked = read.map((p) => {
      const t = maskAadhaar(p.text, { identityDocument: identityGuess });
      const md = maskAadhaar(p.markdown, { identityDocument: identityGuess });
      const last4s = [...t.text.matchAll(/XXXX-XXXX-(\d{4})/g)].map((m) => m[1]!);
      aadhaarFound += last4s.length;
      if (p.method !== "TEXT_LAYER") addBoxes(p.pageNumber, aadhaarBoxes(p, last4s));
      return {
        ...p,
        text: t.text,
        markdown: md.text,
        textStandard: standardDigits(t.text),
        blocks: p.blocks.map((b) => ({ text: maskBlock(b.text), box: b.box })),
      };
    });

    // A masked image for every page (black boxes over every masked area), stored encrypted.
    const pageImages = new Map<number, Buffer>();
    for (const w of work) {
      const png = w.png ?? (isDocx ? await textPageImage(masked[0]?.text ?? "") : null);
      if (png)
        pageImages.set(
          w.pageNumber,
          await cleanPng(await blackout(png, boxesByPage.get(w.pageNumber) ?? [])),
        );
    }
    const imageKey = (n: number) => `orgs/${orgId}/documents/${doc!.id}/pages/${n}.png`;
    for (const p of masked) {
      const img = pageImages.get(p.pageNumber);
      if (img) await putEncrypted(deps, orgId, imageKey(p.pageNumber), img);
    }
    await deps.db.withOrg(orgId, async (tx) => {
      for (const p of masked) {
        await tx.documentPage.upsert({
          where: { documentId_pageNumber: { documentId: doc!.id, pageNumber: p.pageNumber } },
          create: {
            organizationId: orgId,
            documentId: doc!.id,
            pageNumber: p.pageNumber,
            text: p.text,
            textStandard: p.textStandard,
            markdown: p.markdown,
            method: p.method,
            language: p.language,
            maskedBoxes: (boxesByPage.get(p.pageNumber) ?? []) as unknown as Prisma.InputJsonValue,
            imageKey: pageImages.has(p.pageNumber) ? imageKey(p.pageNumber) : null,
            blocks: p.blocks as unknown as Prisma.InputJsonValue,
          },
          update: {},
        });
      }
    });

    // The copy people view and download is ALWAYS generated from the masked page images, never
    // the original file. The unmasked original is deleted when anything was masked, unless
    // the company keeps originals (with a reason).
    const anyMasked = [...boxesByPage.values()].some((b) => b.length) || aadhaarFound > 0;
    let maskedKey = doc.maskedKey;
    let originalKey = doc.originalKey;
    if (!maskedKey || maskedKey === originalKey) {
      const images = work.map((w) => pageImages.get(w.pageNumber)).filter((x): x is Buffer => !!x);
      if (!images.length) throw new Error("no page images");
      const key = `orgs/${orgId}/documents/${doc.id}/masked`;
      await putEncrypted(deps, orgId, key, await pdfFromImages(images));
      maskedKey = key;
    }
    if ((anyMasked || keptLocal.length) && !cfg.keepOriginals && originalKey) {
      await deps.store.remove(originalKey);
      originalKey = null;
    }
    const languages = [...new Set(masked.map((p) => p.language))];
    const flags = new Set(doc.flags);
    if (aadhaarFound) flags.add("AADHAAR_MASKED");
    if (options.password) flags.add("PASSWORD_REMOVED");
    await deps.db.withOrg(orgId, async (tx) => {
      await tx.document.update({
        where: { id: doc!.id },
        data: {
          maskedKey,
          originalKey,
          languages,
          flags: [...flags],
          pagesDone: work.length,
          stage: "CLASSIFYING",
          sensitivity: keptLocal.length
            ? "IDENTITY"
            : aadhaarFound && doc!.sensitivity === "NORMAL"
              ? "PERSONAL"
              : doc!.sensitivity,
        },
      });
      if (keptLocal.length)
        await activity(tx, doc!, "KEPT_LOCAL", {
          pages: keptLocal.map((k) => k.page),
          reasons: [...new Set(keptLocal.flatMap((k) => k.reasons))],
        });
      if (aadhaarFound)
        await activity(tx, doc!, "AADHAAR_MASKED", {
          count: aadhaarFound,
          originalDeleted: !originalKey,
        });
      await emitEvent(tx, {
        type: "document.read",
        organizationId: orgId,
        payload: { documentId: doc!.id, pages: work.length },
        actor: DOCUMENT_ACTOR,
      });
      await emitEvent(tx, {
        type: "usage.recorded",
        organizationId: orgId,
        payload: {
          kind: "DOCUMENT_PAGES",
          sourceId: doc!.id,
          quantity: masked.length,
          costMinor: "0",
        },
        actor: DOCUMENT_ACTOR,
      }); // 80% and 100% of the monthly pages: one team alert each (through the hub).
      await checkPageAllowance(tx, orgId);
    });

    return await understand(deps, orgId, doc.id);
  } catch (error) {
    if (error instanceof ReaderUnavailable || error instanceof LocalOcrUnavailable) {
      await setState(deps, orgId, documentId, {
        stage: "WAITING_READER",
        failureReason: error.message.slice(0, 120),
      });
      return "WAITING_READER";
    }
    // The AI service is busy, rate limited or briefly down (for example "high demand", 503):
    // the document waits and the worker tries again every few minutes, up to a day.
    if (error instanceof ModelError && error.code === "UNAVAILABLE") {
      const waiting = await deps.db.withOrg(orgId, (tx) =>
        tx.documentActivity.findFirst({
          where: { documentId, action: "WAITING_MODEL" },
          orderBy: { createdAt: "asc" },
        }),
      );
      if (
        !waiting ||
        waiting.createdAt.getTime() > Date.now() - (deps.modelWaitLimitMs ?? MODEL_WAIT_LIMIT_MS)
      ) {
        deps.logger?.warn(
          { documentId, reason: error.message.slice(0, 80) },
          "model busy, will retry",
        );
        await setState(
          deps,
          orgId,
          documentId,
          { stage: "WAITING_MODEL", failureReason: error.message.slice(0, 120) },
          waiting ? undefined : "WAITING_MODEL",
        );
        return "WAITING_MODEL";
      }
    }
    deps.logger?.warn({ err: error, documentId }, "document processing failed");
    await setState(
      deps,
      orgId,
      documentId,
      { status: "FAILED", stage: "FAILED", failureReason: (error as Error).message.slice(0, 120) },
      "FAILED",
    );
    return "FAILED";
  }
}

/** Classify, split, index, link and extract (from the stored, masked pages). */
export async function understand(
  deps: DocumentDeps,
  orgId: string,
  documentId: string,
): Promise<Outcome> {
  const { doc, pages } = await deps.db.withOrg(orgId, async (tx) => ({
    doc: await tx.document.findUniqueOrThrow({ where: { id: documentId } }),
    pages: await tx.documentPage.findMany({
      where: { documentId },
      orderBy: { pageNumber: "asc" },
    }),
  }));
  const prepared = prepareForModel(pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text })));
  let cost = 0n;
  // Classify (unless a person already set the type or this is a split part with its type).
  let type = doc.type as DocumentType;
  let typeConfidence = doc.typeConfidence;
  let parts: Array<{ type: DocumentType; fromPage: number; toPage: number }> = [];
  if (doc.typeConfidence === 0) {
    const c = await classifyDocument(deps.model, prepared.pages);
    type = c.type;
    typeConfidence = c.confidence;
    parts = doc.parentId ? [] : c.parts;
    cost += estimateCostPaise(c.model, c.usage, deps.usdToInr);
    await deps.db.withOrg(orgId, async (tx) => {
      await tx.extractionRun.create({
        data: {
          organizationId: orgId,
          documentId,
          kind: "CLASSIFY",
          schemaVersion: `${SCHEMA_PREFIX}-types@1`,
          promptVersion: DOCUMENT_PROMPT_VERSION,
          model: c.model,
          inputTokens: c.usage.inputTokens,
          outputTokens: c.usage.outputTokens,
          costMinor: estimateCostPaise(c.model, c.usage, deps.usdToInr),
          dropped: prepared.withheld.map((w) => ({
            ...w,
            reason: "INSTRUCTIONS_WITHHELD",
          })) as unknown as Prisma.InputJsonValue,
        },
      });
      if (prepared.withheld.length)
        await activity(tx, doc, "INSTRUCTIONS_WITHHELD", { lines: prepared.withheld.length });
      await tx.document.update({
        where: { id: documentId },
        data: {
          type,
          typeConfidence,
          sensitivity: IDENTITY_TYPES.includes(type) ? "IDENTITY" : undefined,
          stage: "LINKING",
        },
      });
      await emitEvent(tx, {
        type: "document.classified",
        organizationId: orgId,
        payload: { documentId, type, confidence: typeConfidence },
        actor: DOCUMENT_ACTOR,
      });
    });
  }

  // A combined scan becomes child documents (one per part), each processed on its own.
  if (parts.length > 1) {
    await deps.db.withOrg(orgId, async (tx) => {
      for (const part of parts) {
        const childId = randomUUID();
        await tx.document.create({
          data: {
            id: childId,
            organizationId: orgId,
            type: part.type,
            typeConfidence: Math.max(1, typeConfidence),
            status: "PROCESSING",
            stage: "LINKING",
            source: doc.source,
            fileName: `${doc.fileName} (p. ${part.fromPage}-${part.toPage})`,
            contentType: doc.contentType,
            sizeBytes: doc.sizeBytes,
            sha256: createHash("sha256")
              .update(`${doc.sha256}:${part.fromPage}-${part.toPage}`)
              .digest("hex"),
            maskedKey: doc.maskedKey,
            pageCount: part.toPage - part.fromPage + 1,
            pagesDone: part.toPage - part.fromPage + 1,
            languages: doc.languages,
            sensitivity: IDENTITY_TYPES.includes(part.type) ? "IDENTITY" : doc.sensitivity,
            parentId: doc.id,
            uploadedByUserId: doc.uploadedByUserId,
            contactId: doc.contactId,
            dealId: doc.dealId,
            bookingId: doc.bookingId,
            projectId: doc.projectId,
            listingId: doc.listingId,
            channelPartnerFirmId: doc.channelPartnerFirmId,
            flags: ["SPLIT_PART"],
          },
        });
        for (const p of pages.filter(
          (x) => x.pageNumber >= part.fromPage && x.pageNumber <= part.toPage,
        )) {
          await tx.documentPage.create({
            data: {
              organizationId: orgId,
              documentId: childId,
              pageNumber: p.pageNumber - part.fromPage + 1,
              text: p.text,
              textStandard: p.textStandard,
              markdown: p.markdown,
              method: p.method,
              quality: p.quality,
              language: p.language,
              maskedBoxes: p.maskedBoxes as Prisma.InputJsonValue,
              // The part shows the parent's masked page image (never removed while used).
              imageKey: p.imageKey,
              blocks: p.blocks as Prisma.InputJsonValue,
            },
          });
        }
        await activity(tx, { id: childId, organizationId: orgId }, "SPLIT_FROM", {
          parentId: doc.id,
          fromPage: part.fromPage,
          toPage: part.toPage,
        });
      }
      await tx.document.update({
        where: { id: documentId },
        data: {
          status: "READY",
          stage: "DONE",
          flags: { set: [...new Set([...doc.flags, "SPLIT"])] },
          costMinor: { increment: cost },
        },
      });
      await activity(tx, doc, "SPLIT", { parts: parts.length });
    });
    const children = await deps.db.withOrg(orgId, (tx) =>
      tx.document.findMany({ where: { parentId: documentId }, select: { id: true } }),
    );
    for (const c of children) await understand(deps, orgId, c.id);
    return "READY";
  }

  // Chunks for search (masked text the model may see), with embeddings.
  await indexChunks(
    deps,
    orgId,
    documentId,
    prepared.pages.map((p) => ({ page: p.pageNumber, text: p.modelText })),
  );

  // Link (inside the uploader's own scope; never across companies).
  const context: LinkContext = {
    dealId: doc.dealId,
    contactId: doc.contactId,
    bookingId: doc.bookingId,
    projectId: doc.projectId,
    listingId: doc.listingId,
    channelPartnerFirmId: doc.channelPartnerFirmId,
  };
  const allText = pages.map((p) => p.text).join("\n");
  const decide = (tx: TenantTx) => decideLinks(tx, context, allText);
  const decision = doc.linkedAt
    ? { links: context, linked: true, suggestions: [] }
    : doc.uploadedByUserId
      ? await deps.db
          .withMember({ orgId, userId: doc.uploadedByUserId }, decide)
          .catch(() => ({ links: context, linked: false, suggestions: [] }))
      : await deps.db.withOrg(orgId, decide);
  await deps.db.withOrg(orgId, async (tx) => {
    // A booking on the deal fills in the booking link when there is exactly one.
    let bookingId = decision.links.bookingId ?? null;
    if (!bookingId && decision.links.dealId) {
      const bookings = await tx.booking.findMany({
        where: { dealId: decision.links.dealId, status: { not: "CANCELLED" } },
        select: { id: true },
      });
      if (bookings.length === 1) bookingId = bookings[0]!.id;
    }
    await tx.document.update({
      where: { id: documentId },
      data: {
        dealId: decision.links.dealId ?? null,
        contactId: decision.links.contactId ?? null,
        bookingId,
        linkedAt: decision.linked ? new Date() : null,
        linkSuggestions: decision.suggestions as unknown as Prisma.InputJsonValue,
        stage: "EXTRACTING",
      },
    });
    if (decision.linked) {
      await emitEvent(tx, {
        type: "document.linked",
        organizationId: orgId,
        payload: {
          documentId,
          dealId: decision.links.dealId ?? null,
          contactId: decision.links.contactId ?? null,
        },
        actor: DOCUMENT_ACTOR,
      });
    } else {
      await activity(tx, doc, "UNASSIGNED", { suggestions: decision.suggestions.length });
    }
  });

  // Extract (quote rule in code; confirmed values are never overwritten).
  const schema = schemaFor(type);
  let fieldsCount = 0;
  if (schema) {
    const ex = await extractFields(deps.model, schema, prepared.pages);
    cost += estimateCostPaise(ex.model, ex.usage, deps.usdToInr);
    const normalized = crossCheck(
      ex.fields.map((f) =>
        normalizeField(
          schema.fields.find((d) => d.key === f.key)!,
          f,
        ),
      ),
      schema.fields,
    );
    fieldsCount = normalized.length;
    await deps.db.withOrg(orgId, async (tx) => {
      const run = await tx.extractionRun.create({
        data: {
          organizationId: orgId,
          documentId,
          kind: "EXTRACT",
          schemaVersion: `${schema.type}@${schema.version}`,
          promptVersion: DOCUMENT_PROMPT_VERSION,
          model: ex.model,
          inputTokens: ex.usage.inputTokens,
          outputTokens: ex.usage.outputTokens,
          costMinor: estimateCostPaise(ex.model, ex.usage, deps.usdToInr),
          dropped: ex.dropped as unknown as Prisma.InputJsonValue,
        },
      });
      if (ex.dropped.length)
        await activity(tx, doc, "VALUES_DROPPED", {
          count: ex.dropped.length,
          reasons: [...new Set(ex.dropped.map((d) => d.reason))],
        });
      const reviewed = await tx.extractedField.findMany({
        where: { documentId, status: { in: ["CONFIRMED", "EDITED"] } },
      });
      for (const f of normalized) {
        const def = schema.fields.find((d) => d.key === f.key)!;
        const confirmed = reviewed.filter((r) => r.key === f.key);
        const sameAsConfirmed = confirmed.some(
          (r) => JSON.stringify(r.value) === JSON.stringify(f.value),
        );
        if (sameAsConfirmed) continue;
        // A re-run that disagrees with a confirmed value becomes a conflict for a person.
        const conflictWith = !def.many ? confirmed[0] : undefined;
        await tx.extractedField.create({
          data: {
            organizationId: orgId,
            documentId,
            runId: run.id,
            key: f.key,
            valueType: f.valueType,
            value: f.value as Prisma.InputJsonValue,
            displayValue: f.displayValue,
            quote: f.quote,
            page: f.page,
            confidence: f.confidence,
            flags: conflictWith ? [...new Set([...f.flags, "CONFLICT"])] : f.flags,
            supersedesId: conflictWith?.id ?? null,
          },
        });
      }
      const retentionUntil = IDENTITY_TYPES.includes(type)
        ? new Date(
            `${addDaysTo(todayIn(), (await tx.documentSettings.findUnique({ where: { organizationId: orgId } }))?.idRetentionDays ?? 90)}T00:00:00Z`,
          )
        : undefined;
      await tx.document.update({
        where: { id: documentId },
        data: { status: "READY", stage: "DONE", costMinor: { increment: cost }, retentionUntil },
      });
      await activity(tx, doc, "EXTRACTED", {
        fields: fieldsCount,
        schema: `${schema.type}@${schema.version}`,
      });
      await emitEvent(tx, {
        type: "document.extracted",
        organizationId: orgId,
        payload: { documentId, runId: run.id, fields: fieldsCount },
        actor: DOCUMENT_ACTOR,
      });
    });
  } else {
    await deps.db.withOrg(orgId, async (tx) => {
      const retentionUntil = IDENTITY_TYPES.includes(type)
        ? new Date(
            `${addDaysTo(todayIn(), (await tx.documentSettings.findUnique({ where: { organizationId: orgId } }))?.idRetentionDays ?? 90)}T00:00:00Z`,
          )
        : undefined;
      await tx.document.update({
        where: { id: documentId },
        data: { status: "READY", stage: "DONE", costMinor: { increment: cost }, retentionUntil },
      });
    });
  }
  return "READY";
}

/** Splits page text into pieces of whole lines (about 700 characters) for search. */
export function documentChunks(pages: Array<{ page: number; text: string }>, size = 700) {
  const out: Array<{ page: number; position: number; content: string }> = [];
  for (const p of pages) {
    let current = "";
    for (const line of p.text.split("\n")) {
      if (current && current.length + line.length + 1 > size) {
        out.push({ page: p.page, position: out.length, content: current.trim() });
        current = "";
      }
      current += `${line}\n`;
    }
    if (current.trim()) out.push({ page: p.page, position: out.length, content: current.trim() });
  }
  return out;
}

export async function indexChunks(
  deps: DocumentDeps,
  orgId: string,
  documentId: string,
  pages: Array<{ page: number; text: string }>,
) {
  const chunks = documentChunks(pages);
  const vectors = chunks.length
    ? await deps.embeddings.embed(
        chunks.map((c) => c.content),
        "document",
      )
    : [];
  await deps.db.withOrg(orgId, async (tx) => {
    await tx.documentChunk.deleteMany({ where: { documentId } });
    for (const [i, c] of chunks.entries()) {
      const id = randomUUID();
      await tx.$executeRaw`
        INSERT INTO document_chunks (id, organization_id, document_id, page, position, content, embedding)
        VALUES (${id}::uuid, ${orgId}::uuid, ${documentId}::uuid, ${c.page}, ${c.position}, ${c.content},
                ${toVectorLiteral(vectors[i]!)}::extensions.vector)`;
    }
  });
}
