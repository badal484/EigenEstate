import { randomUUID } from "node:crypto";
import {
  KNOWLEDGE_FILE_TYPES,
  MAX_KNOWLEDGE_FILE_BYTES,
  refreshProjectKnowledge,
  searchKnowledge,
} from "@eigen/agent";
import { emitEvent } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  ErrorCode,
  faqBodySchema,
  idParamsSchema,
  isSupportedLocale,
  KNOWLEDGE_KINDS,
  knowledgePatchSchema,
  knowledgeSearchResultSchema,
  knowledgeSourceSchema,
  okSchema,
} from "@eigen/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import { tags } from "./common.ts";

type SourceRow = Prisma.KnowledgeSourceGetPayload<{
  include: { _count: { select: { chunks: true } } };
}>;
const view = (s: SourceRow) => ({
  id: s.id,
  kind: s.kind,
  title: s.title,
  locale: s.locale,
  tags: s.tags,
  shareable: s.shareable,
  status: s.status,
  question: s.question,
  answer: s.answer,
  fileName: s.fileName,
  sizeBytes: s.sizeBytes,
  projectId: s.projectId,
  error: s.error,
  chunks: s._count.chunks,
  indexedAt: s.indexedAt?.toISOString() ?? null,
  updatedAt: s.updatedAt.toISOString(),
});
const include = { _count: { select: { chunks: true } } } as const;

/** The file really is what its type says (first bytes), so nothing else is indexed. */
export function knowledgeFileLooksValid(bytes: Buffer, contentType: string): boolean {
  const kind = KNOWLEDGE_FILE_TYPES[contentType as keyof typeof KNOWLEDGE_FILE_TYPES];
  if (kind === "pdf") return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  if (kind === "docx") return bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (kind === "txt") return !bytes.includes(0);
  return false;
}

export const advisorKnowledgeRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/advisor/knowledge",
      {
        schema: {
          tags,
          summary: "Knowledge base sources (FAQs, files, projects)",
          querystring: z.object({
            kind: z.enum(KNOWLEDGE_KINDS).optional(),
            q: z.string().trim().max(100).optional(),
          }),
          response: { 200: z.object({ items: z.array(knowledgeSourceSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        return db.withMember(m, async (tx) => {
          const rows = await tx.knowledgeSource.findMany({
            where: {
              kind: req.query.kind,
              ...(req.query.q
                ? {
                    OR: [
                      { title: { contains: req.query.q, mode: "insensitive" } },
                      { answer: { contains: req.query.q, mode: "insensitive" } },
                    ],
                  }
                : {}),
            },
            include,
            orderBy: [{ kind: "asc" }, { updatedAt: "desc" }],
            take: 500,
          });
          return { items: rows.map(view) };
        });
      },
    );

    app.post(
      "/advisor/knowledge/faqs",
      {
        schema: {
          tags,
          summary: "Add a question and approved answer",
          body: faqBodySchema,
          response: { 201: knowledgeSourceSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        const b = req.body;
        const row = await db.withMember(m, async (tx) => {
          const s = await tx.knowledgeSource.create({
            data: {
              organizationId: m.orgId,
              kind: "FAQ",
              title: b.question.slice(0, 200),
              question: b.question,
              answer: b.answer,
              locale: b.locale,
              tags: b.tags,
              shareable: b.shareable,
              createdByUserId: m.userId,
            },
            include,
          });
          await emitEvent(tx, {
            type: "knowledge.source_created",
            organizationId: m.orgId,
            payload: { sourceId: s.id, kind: "FAQ" },
            actor: actorOf(m.auth),
          });
          return s;
        });
        return reply.status(201).send(view(row));
      },
    );

    app.post(
      "/advisor/knowledge/files",
      {
        schema: {
          tags,
          summary: "Upload a reference file (PDF, DOCX or TXT, up to 10 MB)",
          consumes: ["multipart/form-data"],
          response: { 201: knowledgeSourceSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        const file = await req.file({ limits: { fileSize: MAX_KNOWLEDGE_FILE_BYTES, files: 1 } });
        if (!file) throw new AppError(ErrorCode.KNOWLEDGE_FILE_INVALID);
        const bytes = await file.toBuffer();
        if (file.file.truncated || bytes.length > MAX_KNOWLEDGE_FILE_BYTES || !bytes.length) {
          throw new AppError(ErrorCode.KNOWLEDGE_FILE_INVALID);
        }
        if (!knowledgeFileLooksValid(bytes, file.mimetype)) {
          throw new AppError(ErrorCode.KNOWLEDGE_FILE_INVALID);
        }
        const field = (name: string) => {
          const f = file.fields[name] as { value?: unknown } | undefined;
          return typeof f?.value === "string" ? f.value : undefined;
        };
        const locale = field("locale");
        const key = `orgs/${m.orgId}/knowledge/${randomUUID()}`;
        await ctx.storage.putObject(key, bytes, file.mimetype);
        const row = await db.withMember(m, async (tx) => {
          const s = await tx.knowledgeSource.create({
            data: {
              organizationId: m.orgId,
              kind: "FILE",
              title: (field("title") || file.filename).slice(0, 200),
              locale: isSupportedLocale(locale) ? locale : "en",
              shareable: field("shareable") !== "false",
              fileName: file.filename.slice(0, 200),
              contentType: file.mimetype,
              sizeBytes: bytes.length,
              storageKey: key,
              createdByUserId: m.userId,
            },
            include,
          });
          await emitEvent(tx, {
            type: "knowledge.source_created",
            organizationId: m.orgId,
            payload: { sourceId: s.id, kind: "FILE" },
            actor: actorOf(m.auth),
          });
          return s;
        });
        return reply.status(201).send(view(row));
      },
    );

    app.patch(
      "/advisor/knowledge/:id",
      {
        schema: {
          tags,
          summary: "Edit a knowledge source (changed text is indexed again)",
          params: idParamsSchema,
          body: knowledgePatchSchema,
          response: { 200: knowledgeSourceSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        const b = req.body;
        return db.withMember(m, async (tx) => {
          const before = found(
            await tx.knowledgeSource.findUnique({ where: { id: req.params.id } }),
          );
          if (before.kind !== "FAQ" && (b.question !== undefined || b.answer !== undefined)) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, { details: [{ path: "answer" }] });
          }
          const textChanged =
            (b.question !== undefined && b.question !== before.question) ||
            (b.answer !== undefined && b.answer !== before.answer) ||
            (b.locale !== undefined && b.locale !== before.locale);
          const s = await tx.knowledgeSource.update({
            where: { id: before.id },
            data: { ...b, ...(textChanged ? { status: "PENDING" } : {}) },
            include,
          });
          await emitEvent(tx, {
            type: "knowledge.source_updated",
            organizationId: m.orgId,
            payload: { sourceId: s.id },
            actor: actorOf(m.auth),
          });
          return view(s);
        });
      },
    );

    app.post(
      "/advisor/knowledge/:id/reindex",
      {
        schema: {
          tags,
          summary: "Index a source again",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        await db.withMember(m, async (tx) => {
          const s = found(await tx.knowledgeSource.findUnique({ where: { id: req.params.id } }));
          await tx.knowledgeSource.update({
            where: { id: s.id },
            data: { status: "PENDING", contentHash: null, error: null },
          });
          await emitEvent(tx, {
            type: "knowledge.source_updated",
            organizationId: m.orgId,
            payload: { sourceId: s.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.delete(
      "/advisor/knowledge/:id",
      {
        schema: {
          tags,
          summary: "Delete a FAQ or file (project knowledge follows the project)",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        await db.withMember(m, async (tx) => {
          const s = found(await tx.knowledgeSource.findUnique({ where: { id: req.params.id } }));
          if (s.kind === "PROJECT") throw new AppError(ErrorCode.CONFLICT);
          await tx.knowledgeSource.delete({ where: { id: s.id } });
          await emitEvent(tx, {
            type: "knowledge.source_deleted",
            organizationId: m.orgId,
            payload: { sourceId: s.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/advisor/knowledge/projects/refresh",
      {
        schema: {
          tags,
          summary: "Build or refresh the automatic knowledge of every project",
          response: { 200: z.object({ projects: z.number() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        return db.withMember(m, async (tx) => {
          const projects = await tx.project.findMany({ select: { id: true }, take: 1000 });
          for (const p of projects) await refreshProjectKnowledge(tx, m.orgId, p.id);
          return { projects: projects.length };
        });
      },
    );

    app.post(
      "/advisor/knowledge/search",
      {
        schema: {
          tags,
          summary: "Try a search as the advisor would (includes team-only sources)",
          body: z.object({ query: z.string().trim().min(2).max(300) }),
          response: { 200: knowledgeSearchResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        return db.withMember(m, async (tx) => {
          const found = await searchKnowledge(tx, ctx.advisor.services.embeddings, req.body.query, {
            limit: 8,
            shareableOnly: false,
          });
          return {
            passages: found.map((p) => ({
              sourceId: p.sourceId,
              title: p.title,
              page: p.page,
              content: p.content,
              score: p.score,
            })),
          };
        });
      },
    );
  };
