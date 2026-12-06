import { assistantDiagnosis, linkAssistantTicket } from "@eigen/agent";
import { addTicketMessage, createTicket, emitEvent, rateTicket, setTicketStatus } from "@eigen/db";
import {
  AppError,
  accessDecisionBodySchema,
  callbackBodySchema,
  csatBodySchema,
  ErrorCode,
  normalizePhone,
  ticketCreateBodySchema,
  ticketDetailSchema,
  ticketReplyBodySchema,
  ticketSummarySchema,
  TICKET_STATUSES,
} from "@eigen/shared";
import type { Prisma } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import { supportCall, ticketDetail, ticketSummary } from "./common.ts";

const tags = ["support"];
const params = z.object({ id: z.uuid() });
const ok = z.object({ ok: z.literal(true) });
const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
]);

/**
 * A company's own support tickets (Prompt 10): open from the form or the Help assistant (its
 * diagnosis and request ids go on the ticket), reply, rate, ask for a call back, attach files
 * (scanned before anyone can open them, stored encrypted), and allow or refuse a staff request
 * for time-limited access. Messages to the company go through the hub (purpose ACCOUNT).
 */
export const supportTicketRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/support/tickets",
      {
        schema: {
          tags,
          summary: "Your company's support tickets",
          querystring: z.object({ status: z.enum(TICKET_STATUSES).optional() }),
          response: { 200: z.object({ items: z.array(ticketSummarySchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "support.tickets.view");
        const rows = await db.withMember(m, (tx) =>
          tx.supportTicket.findMany({
            where: { status: req.query.status ?? { not: "MERGED" } },
            orderBy: { updatedAt: "desc" },
            take: 200,
          }),
        );
        return { items: rows.map(ticketSummary) };
      },
    );

    app.post(
      "/support/tickets",
      {
        schema: {
          tags,
          summary: "Open a ticket (URGENT only for an outage, security or a blocked company)",
          body: ticketCreateBodySchema,
          response: { 201: ticketDetailSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "support.tickets.create");
        const b = req.body;
        const diagnosis = b.assistantSessionId
          ? await assistantDiagnosis(db, {
              orgId: m.orgId,
              userId: m.userId,
              sessionId: b.assistantSessionId,
            })
          : null;
        const requestIds = [...new Set([...b.requestIds, String(req.id)])].slice(0, 20);
        const detail = await supportCall(() =>
          db.withMember(m, async (tx) => {
            const t = await createTicket(tx, {
              orgId: m.orgId,
              subject: b.subject,
              body: b.body,
              category: b.category,
              priority: b.priority,
              source: b.assistantSessionId ? "ASSISTANT" : "FORM",
              requesterUserId: m.userId,
              diagnosis: diagnosis as Prisma.InputJsonValue | null,
              requestIds,
              actor: actorOf(m.auth),
            });
            return ticketDetail(tx, t, false);
          }),
        );
        if (b.assistantSessionId) {
          await linkAssistantTicket(db, {
            orgId: m.orgId,
            userId: m.userId,
            sessionId: b.assistantSessionId,
            ticketId: detail.id,
          });
        }
        return reply.status(201).send(detail);
      },
    );

    app.get(
      "/support/tickets/:id",
      { schema: { tags, summary: "One ticket", params, response: { 200: ticketDetailSchema } } },
      async (req) => {
        const m = requireMember(req, "support.tickets.view");
        return db.withMember(m, async (tx) =>
          ticketDetail(
            tx,
            found(await tx.supportTicket.findUnique({ where: { id: req.params.id } })),
            false,
          ),
        );
      },
    );

    app.post(
      "/support/tickets/:id/messages",
      {
        schema: {
          tags,
          summary: "Reply on a ticket (reopens it and restarts our clock)",
          params,
          body: ticketReplyBodySchema,
          response: { 200: ticketDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "support.tickets.create");
        return supportCall(() =>
          db.withMember(m, async (tx) => {
            found(await tx.supportTicket.findUnique({ where: { id: req.params.id } }));
            await addTicketMessage(tx, {
              ticketId: req.params.id,
              author: "CUSTOMER",
              authorUserId: m.userId,
              body: req.body.body,
              liveChat: req.body.liveChat,
              actor: actorOf(m.auth),
            });
            const t = await tx.supportTicket.findUniqueOrThrow({ where: { id: req.params.id } });
            return ticketDetail(tx, t, false);
          }),
        );
      },
    );

    app.post(
      "/support/tickets/:id/resolve",
      {
        schema: { tags, summary: "Mark your ticket solved", params, response: { 200: ok } },
      },
      async (req) => {
        const m = requireMember(req, "support.tickets.create");
        await supportCall(() =>
          db.withMember(m, async (tx) => {
            found(await tx.supportTicket.findUnique({ where: { id: req.params.id } }));
            await setTicketStatus(tx, {
              ticketId: req.params.id,
              status: "RESOLVED",
              actor: actorOf(m.auth),
            });
          }),
        );
        return { ok: true as const };
      },
    );

    app.post(
      "/support/tickets/:id/csat",
      {
        schema: {
          tags,
          summary: "Rate our help (1 to 5)",
          params,
          body: csatBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "support.tickets.create");
        await supportCall(() =>
          db.withMember(m, async (tx) => {
            found(await tx.supportTicket.findUnique({ where: { id: req.params.id } }));
            await rateTicket(tx, {
              ticketId: req.params.id,
              score: req.body.score,
              comment: req.body.comment,
            });
          }),
        );
        return { ok: true as const };
      },
    );

    app.post(
      "/support/tickets/:id/callback",
      {
        schema: {
          tags,
          summary: "Ask support to call you back (a slot, or as soon as possible)",
          params,
          body: callbackBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "support.tickets.create");
        await db.withMember(m, async (tx) => {
          found(await tx.supportTicket.findUnique({ where: { id: req.params.id } }));
          await tx.supportCallback.create({
            data: {
              organizationId: m.orgId,
              ticketId: req.params.id,
              phone: normalizePhone(req.body.phone) ?? req.body.phone,
              slotAt: req.body.slotAt ? new Date(req.body.slotAt) : null,
            },
          });
          await addTicketMessage(tx, {
            ticketId: req.params.id,
            author: "SYSTEM",
            authorUserId: m.userId,
            body: req.body.slotAt
              ? `Call back requested for ${req.body.slotAt}.`
              : "Call back requested.",
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/support/tickets/:id/access-requests/:requestId",
      {
        schema: {
          tags,
          summary: "Allow or refuse support's request for time-limited, read-only access",
          params: z.object({ id: z.uuid(), requestId: z.uuid() }),
          body: accessDecisionBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "support_access.manage");
        await db.withMember(m, async (tx) => {
          const r = found(
            await tx.supportAccessRequest.findFirst({
              where: { id: req.params.requestId, ticketId: req.params.id, status: "REQUESTED" },
            }),
          );
          const t = await tx.supportTicket.findUniqueOrThrow({ where: { id: r.ticketId } });
          let grantId: string | null = null;
          if (req.body.grant) {
            await tx.supportAccessGrant.updateMany({
              where: { revokedAt: null, expiresAt: { gt: new Date() } },
              data: { revokedAt: new Date(), revokedByUserId: m.userId },
            });
            const g = await tx.supportAccessGrant.create({
              data: {
                organizationId: m.orgId,
                ticketId: t.id,
                grantedByUserId: m.userId,
                reason: `Ticket #${t.number}: ${r.reason}`.slice(0, 500),
                expiresAt: new Date(Date.now() + r.hours * 3_600_000),
              },
            });
            grantId = g.id;
            await emitEvent(tx, {
              type: "support_access.granted",
              organizationId: m.orgId,
              payload: { grantId: g.id, expiresAt: g.expiresAt.toISOString() },
              actor: actorOf(m.auth),
              metadata: { hours: r.hours, ticketNumber: t.number },
            });
          }
          await tx.supportAccessRequest.update({
            where: { id: r.id },
            data: {
              status: req.body.grant ? "GRANTED" : "DECLINED",
              grantId,
              decidedByUserId: m.userId,
              decidedAt: new Date(),
            },
          });
          await addTicketMessage(tx, {
            ticketId: t.id,
            author: "SYSTEM",
            authorUserId: m.userId,
            body: req.body.grant
              ? `Access allowed for ${r.hours} hours. Every view is recorded in your audit log.`
              : "Access refused.",
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/support/tickets/:id/attachments",
      {
        schema: {
          tags,
          summary:
            "Attach a file (PDF, image or text, up to 10 MB). It is scanned before anyone can open it.",
          consumes: ["multipart/form-data"],
          params,
          response: { 201: z.object({ id: z.uuid(), status: z.string() }) },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "support.tickets.create");
        const file = await req.file({ limits: { fileSize: ATTACHMENT_MAX_BYTES, files: 1 } });
        if (!file || !ATTACHMENT_TYPES.has(file.mimetype))
          throw new AppError(ErrorCode.DOCUMENT_TYPE_NOT_ALLOWED);
        const bytes = await file.toBuffer();
        if (file.file.truncated) throw new AppError(ErrorCode.DOCUMENT_TOO_LARGE);
        const a = await db.withMember(m, async (tx) => {
          found(await tx.supportTicket.findUnique({ where: { id: req.params.id } }));
          const row = await tx.supportAttachment.create({
            data: {
              organizationId: m.orgId,
              ticketId: req.params.id,
              fileName: file.filename.slice(0, 200) || "file",
              contentType: file.mimetype,
              sizeBytes: bytes.length,
            },
          });
          const key = `support/${m.orgId}/${row.id}`;
          await ctx.documents.store.put(
            key,
            await ctx.encryption.encryptBytes(tx, m.orgId, new Uint8Array(bytes)),
          );
          return tx.supportAttachment.update({ where: { id: row.id }, data: { storageKey: key } });
        });
        return reply.status(201).send({ id: a.id, status: a.status });
      },
    );

    app.get(
      "/support/tickets/:id/attachments/:attachmentId",
      {
        schema: {
          tags,
          summary: "Download an attachment (only after a clean scan)",
          params: z.object({ id: z.uuid(), attachmentId: z.uuid() }),
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "support.tickets.view");
        const { a, bytes } = await db.withMember(m, async (tx) => {
          const a = found(
            await tx.supportAttachment.findFirst({
              where: { id: req.params.attachmentId, ticketId: req.params.id, status: "CLEAN" },
            }),
          );
          const sealed = await ctx.documents.store.get(a.storageKey!);
          return { a, bytes: await ctx.encryption.decryptBytes(tx, m.orgId, sealed) };
        });
        return reply
          .header("content-type", a.contentType)
          .header(
            "content-disposition",
            `attachment; filename="${a.fileName.replace(/[^\w.-]/g, "_")}"`,
          )
          .send(bytes);
      },
    );
  };
