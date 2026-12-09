import { randomUUID } from "node:crypto";
import { signToken, verifyToken } from "@eigen/agent";
import { emitEvent } from "@eigen/db";
import {
  askDocuments,
  buildEvidencePack,
  DocumentRejected,
  processDocument,
  readStoredFile,
  receiveDocument,
  ReviewError,
  reviewField,
  verifyEvidencePack,
} from "@eigen/documents";
import {
  AppError,
  askBodySchema,
  askResponseSchema,
  DOCUMENT_MAX_BYTES,
  documentDetailSchema,
  documentListQuerySchema,
  documentPatchSchema,
  documentSettingsPatchSchema,
  documentSettingsSchema,
  documentSummarySchema,
  ErrorCode,
  extractedFieldSchema,
  fieldReviewSchema,
  hasPermission,
  idParamsSchema,
  IDENTITY_TYPES,
} from "@eigen/shared";
import type { Document, ExtractedField, Prisma } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, type MemberAuth, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";

const tags = ["documents"];
/** Download links work for 5 minutes and only for the person who asked. */
const LINK_TTL_MS = 5 * 60_000;
const LINK_PURPOSE = "document-download";

export const documentView = (d: Document & { _count?: { fields?: number } }) => ({
  id: d.id,
  fileName: d.fileName,
  type: d.type,
  status: d.status,
  stage: d.stage,
  sensitivity: d.sensitivity,
  source: d.source,
  pageCount: d.pageCount,
  languages: d.languages,
  flags: d.flags,
  dealId: d.dealId,
  contactId: d.contactId,
  bookingId: d.bookingId,
  parentId: d.parentId,
  duplicateOfId: d.duplicateOfId,
  proposedFields: d._count?.fields ?? 0,
  uploadedByUserId: d.uploadedByUserId,
  createdAt: d.createdAt.toISOString(),
});

export const fieldView = (f: ExtractedField) => ({
  id: f.id,
  key: f.key,
  valueType: f.valueType,
  value: f.value,
  displayValue: f.displayValue,
  quote: f.quote,
  page: f.page,
  confidence: f.confidence,
  status: f.status,
  flags: f.flags,
  note: f.note,
  reviewedByUserId: f.reviewedByUserId,
  reviewedAt: f.reviewedAt?.toISOString() ?? null,
});

const proposedCount = {
  _count: { select: { fields: { where: { status: "PROPOSED" } } } },
} as const;

/** Identity documents (Aadhaar, PAN cards) need their own permission, even to be listed. */
interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

type Tx = Parameters<Parameters<AppContext["db"]["withMember"]>[1]>[0];

/**
 * The unmasked original can be opened only when the company keeps originals WITH a reason and
 * the person has documents.view_identity (every opening is audited). Otherwise nobody can.
 */
async function originalViewable(tx: Tx, m: MemberAuth, d: Document): Promise<boolean> {
  if (!d.originalKey || !hasPermission(m.role, "documents.view_identity")) return false;
  if (["PENDING_SCAN", "INFECTED", "HELD"].includes(d.status)) return false;
  const s = await tx.documentSettings.findUnique({ where: { organizationId: m.orgId } });
  return Boolean(s?.keepOriginals && s.keepOriginalsReason?.trim());
}

function identityFilter(m: MemberAuth): Prisma.DocumentWhereInput {
  return hasPermission(m.role, "documents.view_identity")
    ? {}
    : { sensitivity: { not: "IDENTITY" } };
}

function reviewFailure(err: unknown): never {
  if (err instanceof ReviewError) {
    if (err.code === "FIELD_NOT_FOUND") throw new AppError(ErrorCode.NOT_FOUND);
    if (err.code === "FIELD_ALREADY_REVIEWED") throw new AppError(ErrorCode.FIELD_ALREADY_REVIEWED);
    if (err.code === "QUOTE_NOT_FOUND") throw new AppError(ErrorCode.QUOTE_NOT_FOUND);
    throw new AppError(ErrorCode.FIELD_VALUE_INVALID);
  }
  throw err;
}

export const documentRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const deps = ctx.documents;

    app.post(
      "/documents",
      {
        schema: {
          tags,
          summary: "Upload a document (PDF, images, DOCX; up to 50 MB). It is scanned first.",
          consumes: ["multipart/form-data"],
          response: { 201: documentSummarySchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "documents.upload");
        const file = await req.file({ limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1 } });
        if (!file) throw new AppError(ErrorCode.DOCUMENT_TYPE_NOT_ALLOWED);
        const bytes = await file.toBuffer();
        if (file.file.truncated) throw new AppError(ErrorCode.DOCUMENT_TOO_LARGE);
        const field = (name: string) => {
          const f = file.fields[name] as { value?: unknown } | undefined;
          const v = typeof f?.value === "string" ? f.value : undefined;
          return v && z.uuid().safeParse(v).success ? v : null;
        };
        const doc = await db.withMember(m, async (tx) => {
          try {
            return await receiveDocument(deps, tx, {
              orgId: m.orgId,
              bytes: new Uint8Array(bytes),
              fileName: file.filename.slice(0, 200) || "document",
              source: "UPLOAD",
              uploadedByUserId: m.userId,
              context: {
                dealId: field("dealId"),
                contactId: field("contactId"),
                bookingId: field("bookingId"),
              },
            });
          } catch (err) {
            if (err instanceof DocumentRejected) {
              throw new AppError(
                err.message === "TOO_LARGE"
                  ? ErrorCode.DOCUMENT_TOO_LARGE
                  : ErrorCode.DOCUMENT_TYPE_NOT_ALLOWED,
              );
            }
            throw err;
          }
        });
        return reply.status(201).send(documentView(doc));
      },
    );

    app.get(
      "/documents",
      {
        schema: {
          tags,
          summary: "Documents: all, the unassigned inbox, needing attention, or waiting for review",
          querystring: documentListQuerySchema,
          response: { 200: z.object({ items: z.array(documentSummarySchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        const q = req.query;
        const where: Prisma.DocumentWhereInput = {
          ...identityFilter(m),
          ...(q.dealId ? { dealId: q.dealId } : {}),
          ...(q.contactId ? { contactId: q.contactId } : {}),
          type: q.type,
          ...(q.q ? { fileName: { contains: q.q, mode: "insensitive" } } : {}),
          ...(q.inbox === "UNASSIGNED"
            ? { dealId: null, contactId: null, status: { not: "DUPLICATE" }, parentId: null }
            : q.inbox === "ATTENTION"
              ? {
                  status: {
                    in: [
                      "NEEDS_PASSWORD",
                      "NEEDS_BETTER_COPY",
                      "INFECTED",
                      "FAILED",
                      "HELD",
                      "WAITING_ALLOWANCE",
                    ],
                  },
                }
              : q.inbox === "REVIEW"
                ? { status: "READY", fields: { some: { status: "PROPOSED" } } }
                : {}),
        };
        const rows = await db.withMember(m, (tx) =>
          tx.document.findMany({
            where,
            include: proposedCount,
            orderBy: { createdAt: "desc" },
            take: q.limit,
          }),
        );
        return { items: rows.map(documentView) };
      },
    );

    app.get(
      "/documents/:id",
      {
        schema: {
          tags,
          summary:
            "A document: masked page text, proposed and confirmed values with quotes, history",
          params: idParamsSchema,
          response: { 200: documentDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        return db.withMember(m, async (tx) => {
          const d = found(
            await tx.document.findFirst({
              where: { id: req.params.id, ...identityFilter(m) },
              include: proposedCount,
            }),
          );
          // Nothing is shown before the virus scan passes.
          const readable = !["PENDING_SCAN", "INFECTED", "HELD"].includes(d.status);
          const [pages, fields, activity] = await Promise.all([
            readable
              ? tx.documentPage.findMany({
                  where: { documentId: d.id },
                  orderBy: { pageNumber: "asc" },
                })
              : [],
            tx.extractedField.findMany({
              where: { documentId: d.id },
              orderBy: [{ page: "asc" }, { key: "asc" }],
            }),
            tx.documentActivity.findMany({
              where: { documentId: d.id },
              orderBy: { createdAt: "desc" },
              take: 100,
            }),
          ]);
          return {
            ...documentView(d),
            pages: pages.map((p) => ({
              pageNumber: p.pageNumber,
              text: p.text,
              language: p.language,
              method: p.method,
              hasImage: Boolean(p.imageKey),
              maskedBoxes: p.maskedBoxes as unknown as Box[],
              blocks: p.blocks as unknown as Array<{ text: string; box: Box | null }>,
            })),
            originalViewable: await originalViewable(tx, m, d),
            fields: fields.map(fieldView),
            activity: activity.map((a) => ({
              action: a.action,
              detail: a.detail,
              actorUserId: a.actorUserId,
              createdAt: a.createdAt.toISOString(),
            })),
            linkSuggestions: d.linkSuggestions,
            failureReason: d.failureReason,
          };
        });
      },
    );

    app.patch(
      "/documents/:id",
      {
        schema: {
          tags,
          summary: "Link a document to a deal or contact, or correct its type (a person decides)",
          params: idParamsSchema,
          body: documentPatchSchema,
          response: { 200: documentSummarySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.review");
        return db.withMember(m, async (tx) => {
          const d = found(
            await tx.document.findFirst({ where: { id: req.params.id, ...identityFilter(m) } }),
          );
          const b = req.body;
          if (b.dealId) found(await tx.deal.findUnique({ where: { id: b.dealId } }));
          if (b.contactId) found(await tx.contact.findUnique({ where: { id: b.contactId } }));
          const type = b.type ?? d.type;
          const updated = await tx.document.update({
            where: { id: d.id },
            data: {
              ...(b.dealId !== undefined ? { dealId: b.dealId } : {}),
              ...(b.contactId !== undefined ? { contactId: b.contactId } : {}),
              ...(b.type ? { type: b.type, typeConfidence: 100 } : {}),
              ...(IDENTITY_TYPES.includes(type) ? { sensitivity: "IDENTITY" as const } : {}),
              linkedAt: b.dealId || b.contactId ? new Date() : d.linkedAt,
            },
            include: proposedCount,
          });
          await tx.documentActivity.create({
            data: {
              organizationId: m.orgId,
              documentId: d.id,
              action: "LINKED_BY_PERSON",
              detail: { dealId: updated.dealId, contactId: updated.contactId, type: updated.type },
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "document.linked",
            organizationId: m.orgId,
            payload: { documentId: d.id, dealId: updated.dealId, contactId: updated.contactId },
            actor: actorOf(m.auth),
            entity: { type: "document", id: d.id },
          });
          return documentView(updated);
        });
      },
    );

    app.post(
      "/documents/:id/password",
      {
        schema: {
          tags,
          summary: "Open a password-protected PDF (the password is used once and never stored)",
          params: idParamsSchema,
          body: z.object({ password: z.string().min(1).max(200) }),
          response: { 200: z.object({ outcome: z.string() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.upload");
        const d = found(
          await db.withMember(m, (tx) => tx.document.findUnique({ where: { id: req.params.id } })),
        );
        if (d.status !== "NEEDS_PASSWORD") throw new AppError(ErrorCode.DOCUMENT_NOT_READY);
        const outcome = await processDocument(deps, m.orgId, d.id, {
          password: req.body.password,
        });
        if (outcome === "NEEDS_PASSWORD") throw new AppError(ErrorCode.DOCUMENT_PASSWORD_WRONG);
        return { outcome };
      },
    );

    app.post(
      "/documents/:id/read-anyway",
      {
        schema: {
          tags,
          summary: "Read a copy that looked blurry or dark anyway (a person chose to)",
          params: idParamsSchema,
          response: { 200: z.object({ outcome: z.string() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.review");
        const d = found(
          await db.withMember(m, (tx) => tx.document.findUnique({ where: { id: req.params.id } })),
        );
        if (d.status !== "NEEDS_BETTER_COPY") throw new AppError(ErrorCode.DOCUMENT_NOT_READY);
        return { outcome: await processDocument(deps, m.orgId, d.id, { ignoreQuality: true }) };
      },
    );

    app.post(
      "/documents/:id/download-link",
      {
        schema: {
          tags,
          summary: "A 5-minute link to the masked copy (for the person who asked)",
          params: idParamsSchema,
          response: { 200: z.object({ url: z.string() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        const d = found(
          await db.withMember(m, (tx) =>
            tx.document.findFirst({ where: { id: req.params.id, ...identityFilter(m) } }),
          ),
        );
        if (d.status === "INFECTED") throw new AppError(ErrorCode.DOCUMENT_BLOCKED);
        if (!d.maskedKey || d.maskedKey === d.originalKey)
          throw new AppError(ErrorCode.DOCUMENT_NOT_READY);
        const token = signToken(
          ctx.env.DOCUMENT_LINK_SECRET,
          LINK_PURPOSE,
          { o: m.orgId, d: d.id, u: m.userId },
          LINK_TTL_MS,
        );
        await tx_activity(ctx, m, d.id, "DOWNLOAD_LINK");
        return { url: `/api/v1/documents/download?token=${token}` };
      },
    );

    app.get(
      "/documents/download",
      {
        schema: {
          tags,
          summary: "Download a masked copy with a link from download-link (signed in, 5 minutes)",
          querystring: z.object({ token: z.string().max(2000) }),
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "documents.view");
        const data = verifyToken<{ o: string; d: string; u: string }>(
          ctx.env.DOCUMENT_LINK_SECRET,
          LINK_PURPOSE,
          req.query.token,
        );
        if (!data || data.o !== m.orgId || data.u !== m.userId)
          throw new AppError(ErrorCode.DOWNLOAD_EXPIRED);
        // Row-level security still decides: a link never shows more than the person may see.
        const d = found(
          await db.withMember(m, (tx) =>
            tx.document.findFirst({ where: { id: data.d, ...identityFilter(m) } }),
          ),
        );
        if (d.status === "INFECTED") throw new AppError(ErrorCode.DOCUMENT_BLOCKED);
        // Only the generated masked copy is ever downloaded, never the original file.
        if (!d.maskedKey || d.maskedKey === d.originalKey)
          throw new AppError(ErrorCode.DOCUMENT_NOT_READY);
        const bytes = await readOrMissing(deps, m.orgId, d.maskedKey);
        const name = d.fileName.replace(/\.[a-z0-9]+$/i, "") + ".pdf";
        return reply
          .header("content-type", "application/pdf")
          .header(
            "content-disposition",
            `attachment; filename="${name.replace(/[^\w.\- ]/g, "_")}"`,
          )
          .header("x-content-type-options", "nosniff")
          .header("cache-control", "no-store")
          .send(bytes);
      },
    );

    app.get(
      "/documents/:id/pages/:page/image",
      {
        schema: {
          tags,
          summary: "A masked page image (black boxes over Aadhaar numbers and QR codes)",
          params: z.object({ id: z.uuid(), page: z.coerce.number().int().min(1).max(10_000) }),
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "documents.view");
        const page = await db.withMember(m, async (tx) => {
          const d = found(
            await tx.document.findFirst({ where: { id: req.params.id, ...identityFilter(m) } }),
          );
          if (["PENDING_SCAN", "INFECTED", "HELD"].includes(d.status))
            throw new AppError(ErrorCode.DOCUMENT_BLOCKED);
          return found(
            await tx.documentPage.findFirst({
              where: { documentId: d.id, pageNumber: req.params.page, imageKey: { not: null } },
            }),
          );
        });
        const bytes = await readOrMissing(deps, m.orgId, page.imageKey!);
        return reply
          .header("content-type", "image/png")
          .header("x-content-type-options", "nosniff")
          .header("cache-control", "private, no-store")
          .send(bytes);
      },
    );

    app.post(
      "/documents/:id/original",
      {
        schema: {
          tags,
          summary:
            "The unmasked original (only when kept with a reason; needs documents.view_identity; audited)",
          params: idParamsSchema,
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "documents.view_identity");
        const d = await db.withMember(m, async (tx) => {
          const doc = found(await tx.document.findFirst({ where: { id: req.params.id } }));
          if (!(await originalViewable(tx, m, doc)))
            throw new AppError(ErrorCode.ORIGINAL_NOT_AVAILABLE);
          const s = await tx.documentSettings.findUniqueOrThrow({
            where: { organizationId: m.orgId },
          });
          await tx.documentActivity.create({
            data: {
              organizationId: m.orgId,
              documentId: doc.id,
              action: "ORIGINAL_VIEWED",
              detail: {},
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "document.original_viewed",
            organizationId: m.orgId,
            payload: { documentId: doc.id, reason: (s.keepOriginalsReason ?? "").slice(0, 300) },
            actor: actorOf(m.auth),
            entity: { type: "document", id: doc.id },
          });
          return doc;
        });
        const bytes = await readOrMissing(deps, m.orgId, d.originalKey!);
        return reply
          .header("content-type", d.contentType)
          .header(
            "content-disposition",
            `attachment; filename="${d.fileName.replace(/[^\w.\- ]/g, "_")}"`,
          )
          .header("x-content-type-options", "nosniff")
          .header("cache-control", "no-store")
          .send(bytes);
      },
    );

    app.post(
      "/documents/fields/:id/review",
      {
        schema: {
          tags,
          summary: "Accept, edit or reject a proposed value (confirmed values create deadlines)",
          params: idParamsSchema,
          body: fieldReviewSchema,
          response: { 200: extractedFieldSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.review");
        return db.withMember(m, async (tx) => {
          const f = found(await tx.extractedField.findUnique({ where: { id: req.params.id } }));
          // The document must be visible to this person (identity documents need their permission).
          found(await tx.document.findFirst({ where: { id: f.documentId, ...identityFilter(m) } }));
          try {
            return fieldView(await reviewField(tx, m.orgId, f.id, m.userId, req.body));
          } catch (err) {
            reviewFailure(err);
          }
        });
      },
    );

    app.post(
      "/documents/ask",
      {
        schema: {
          tags,
          summary: "Ask a question answered only from your documents, with quotes and pages",
          body: askBodySchema,
          response: { 200: askResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        const answer = await db.withMember(m, (tx) =>
          askDocuments(deps, tx, {
            question: req.body.question,
            language: m.auth.user.locale ?? "en",
            dealId: req.body.dealId,
            documentId: req.body.documentId,
            history: req.body.history,
          }),
        );
        // Identity documents are searchable only by people allowed to see them.
        if (!hasPermission(m.role, "documents.view_identity") && answer.citations.length) {
          const ids = [...new Set(answer.citations.map((c) => c.documentId))];
          const visible = await db.withMember(m, (tx) =>
            tx.document.count({ where: { id: { in: ids }, sensitivity: { not: "IDENTITY" } } }),
          );
          if (visible !== ids.length) return { found: false, answer: null, citations: [] };
        }
        return { found: answer.found, answer: answer.answer, citations: answer.citations };
      },
    );

    app.post(
      "/deals/:id/evidence-pack",
      {
        schema: {
          tags,
          summary: "Download the deal's signed evidence pack (ZIP: masked copies and manifest)",
          params: idParamsSchema,
          body: z.object({ includeIdentity: z.boolean().default(false) }).default({
            includeIdentity: false,
          }),
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "documents.review");
        const includeIdentity =
          req.body.includeIdentity && hasPermission(m.role, "documents.view_identity");
        const pack = await db.withMember(m, async (tx) => {
          found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          return buildEvidencePack(deps, tx, {
            orgId: m.orgId,
            dealId: req.params.id,
            userId: m.userId,
            signingKey: ctx.env.EVIDENCE_SIGNING_KEY,
            includeIdentity,
          });
        });
        return reply
          .header("content-type", "application/zip")
          .header(
            "content-disposition",
            `attachment; filename="evidence-${req.params.id.slice(0, 8)}.zip"`,
          )
          .header("x-manifest-sha256", pack.manifestSha256)
          .header("cache-control", "no-store")
          .send(Buffer.from(pack.zip));
      },
    );

    app.post(
      "/documents/evidence-pack/verify",
      {
        schema: {
          tags,
          summary: "Check an evidence pack made by this company (signature and every file)",
          consumes: ["multipart/form-data"],
          response: {
            200: z.object({
              ok: z.boolean(),
              files: z.number().int().nullable(),
              reason: z.string().nullable(),
            }),
          },
        },
      },
      async (req) => {
        requireMember(req, "documents.view");
        const file = await req.file({ limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
        if (!file) throw new AppError(ErrorCode.EVIDENCE_PACK_INVALID);
        const verdict = verifyEvidencePack(
          new Uint8Array(await file.toBuffer()),
          ctx.env.EVIDENCE_SIGNING_KEY,
        );
        return verdict.ok
          ? { ok: true, files: verdict.files, reason: null }
          : { ok: false, files: null, reason: verdict.reason };
      },
    );

    app.get(
      "/documents/settings",
      {
        schema: {
          tags,
          summary: "Document settings: page allowance, retention, reminders",
          response: { 200: documentSettingsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        return db.withMember(m, (tx) => settingsView(tx, m.orgId));
      },
    );

    app.patch(
      "/documents/settings",
      {
        schema: {
          tags,
          summary: "Change document settings (owners and admins)",
          body: documentSettingsPatchSchema,
          response: { 200: documentSettingsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "org.edit");
        return db.withMember(m, async (tx) => {
          const b = req.body;
          const data = {
            ...b,
            mutedKinds: b.mutedKinds as never,
            keepOriginalsReason: b.keepOriginals ? b.keepOriginalsReason?.trim() : null,
            reminderDays: b.reminderDays
              ? [...new Set(b.reminderDays)].sort((x, y) => y - x)
              : undefined,
          };
          await tx.documentSettings.upsert({
            where: { organizationId: m.orgId },
            create: { organizationId: m.orgId, ...data },
            update: data,
          });
          return settingsView(tx, m.orgId);
        });
      },
    );

    app.post(
      "/messages/:id/save-document",
      {
        schema: {
          tags,
          summary: "Save a file a customer sent on WhatsApp to their documents",
          params: idParamsSchema,
          response: { 201: documentSummarySchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "documents.upload");
        const msg = found(
          await db.withMember(m, (tx) => tx.message.findUnique({ where: { id: req.params.id } })),
        );
        if (msg.direction !== "INBOUND" || !msg.mediaKey || msg.mediaKey.startsWith("provider:"))
          throw new AppError(ErrorCode.NOT_FOUND);
        const file = found(await ctx.storage.getObject(msg.mediaKey));
        const doc = await db.withMember(m, async (tx) => {
          try {
            return await receiveDocument(deps, tx, {
              orgId: m.orgId,
              bytes: new Uint8Array(file.body),
              fileName: `whatsapp-${msg.id.slice(0, 8)}`,
              source: "WHATSAPP",
              uploadedByUserId: m.userId,
              sourceRef: msg.id,
              context: {
                contactId: msg.contactId,
                dealId: msg.dealId,
                bookingId: msg.bookingId,
              },
            });
          } catch (err) {
            if (err instanceof DocumentRejected)
              throw new AppError(ErrorCode.DOCUMENT_TYPE_NOT_ALLOWED);
            throw err;
          }
        });
        return reply.status(201).send(documentView(doc));
      },
    );

    // Development only: an email with attachments, as if it arrived at the company's
    // documents address (the real inbound email adapter is listed in docs/later.md).
    if (ctx.env.NODE_ENV !== "production") {
      app.post(
        "/dev/documents/email",
        {
          schema: {
            tags,
            summary: "Simulate an email to the documents address (development only)",
            consumes: ["multipart/form-data"],
            response: { 201: z.object({ items: z.array(documentSummarySchema) }) },
          },
        },
        async (req, reply) => {
          const m = requireMember(req, "documents.upload");
          const items = [];
          let from = "";
          for await (const part of req.parts({
            limits: { fileSize: DOCUMENT_MAX_BYTES, files: 5 },
          })) {
            if (part.type === "field") {
              if (part.fieldname === "from") from = String(part.value).trim().toLowerCase();
              continue;
            }
            const bytes = await part.toBuffer();
            const doc = await db.withMember(m, async (tx) => {
              // A sender who is neither a team member nor a known contact: held for a person.
              const member = await tx.membership.count({
                where: { status: "ACTIVE", user: { email: from } },
              });
              const contact = await tx.contactEmail.findFirst({ where: { email: from } });
              try {
                return await receiveDocument(deps, tx, {
                  orgId: m.orgId,
                  bytes: new Uint8Array(bytes),
                  fileName: part.filename.slice(0, 200) || "attachment",
                  source: "EMAIL",
                  uploadedByUserId: null,
                  sourceRef: `email:${randomUUID()}`,
                  hold: !member && !contact,
                  context: { contactId: contact?.contactId ?? null },
                });
              } catch (err) {
                if (err instanceof DocumentRejected) return null;
                throw err;
              }
            });
            if (doc) items.push(documentView(doc));
          }
          return reply.status(201).send({ items });
        },
      );
    }
  };

async function tx_activity(ctx: AppContext, m: MemberAuth, documentId: string, action: string) {
  await ctx.db.withMember(m, (tx) =>
    tx.documentActivity.create({
      data: { organizationId: m.orgId, documentId, action, detail: {}, actorUserId: m.userId },
    }),
  );
}

async function settingsView(tx: Tx, orgId: string) {
  const s =
    (await tx.documentSettings.findUnique({ where: { organizationId: orgId } })) ??
    (await tx.documentSettings.create({ data: { organizationId: orgId } }));
  const used = await tx.$queryRaw<Array<{ n: number }>>`SELECT document_pages_this_month() AS n`;
  return {
    monthlyPageAllowance: s.monthlyPageAllowance,
    pagesUsedThisMonth: Number(used[0]?.n ?? 0),
    dealRetentionYears: s.dealRetentionYears,
    idRetentionDays: s.idRetentionDays,
    keepOriginals: s.keepOriginals,
    keepOriginalsReason: s.keepOriginalsReason,
    buyerShareableTypes: s.buyerShareableTypes,
    reminderDays: s.reminderDays,
    escalateAfterDays: s.escalateAfterDays,
    mutedKinds: s.mutedKinds,
    requireRegisteredAgreement: s.requireRegisteredAgreement,
  };
}

/**
 * Reads a stored document file; a file that is no longer in storage (deleted outside the app)
 * is a clear "missing, upload again" error instead of a server error.
 */
async function readOrMissing(...args: Parameters<typeof readStoredFile>): Promise<Buffer> {
  try {
    return await readStoredFile(...args);
  } catch (err) {
    const e = err as { code?: string; name?: string; Code?: string };
    if (e.code === "ENOENT" || e.name === "NoSuchKey" || e.Code === "NoSuchKey") {
      throw new AppError(ErrorCode.DOCUMENT_FILE_MISSING);
    }
    throw err;
  }
}
