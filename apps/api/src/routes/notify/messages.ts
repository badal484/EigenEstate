import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { HubError, sendNotification } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  ErrorCode,
  idParamsSchema,
  messageDetailSchema,
  messageListQuerySchema,
  messageSummarySchema,
  pagedSchema,
  sendMessageBodySchema,
} from "@eigen/shared";
import { requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import {
  apiHubOptions,
  contactNames,
  hubErrorCode,
  messageDetail,
  messageSummary,
  tags,
} from "./common.ts";

/**
 * The message log: every message in and out, with its status history. People see only
 * messages to contacts they can see (and team messages addressed to them), by the database.
 */
export const messageRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/messages",
      {
        schema: {
          tags,
          summary: "Message log",
          querystring: messageListQuerySchema,
          response: { 200: pagedSchema(messageSummarySchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "messages.view");
        const q = req.query;
        const where: Prisma.MessageWhereInput = {
          ...(q.status ? { status: q.status } : {}),
          ...(q.channel ? { channel: q.channel } : {}),
          ...(q.purpose ? { purpose: q.purpose } : {}),
          ...(q.contactId ? { contactId: q.contactId } : {}),
          ...(q.direction ? { direction: q.direction } : {}),
        };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.message.findMany({
              where,
              orderBy: { createdAt: "desc" },
              take: q.limit,
              skip: q.offset,
            }),
            tx.message.count({ where }),
          ]);
          const names = await contactNames(
            tx,
            rows.map((r) => r.contactId),
          );
          return {
            items: rows.map((r) =>
              messageSummary(r, r.contactId ? (names.get(r.contactId) ?? null) : null),
            ),
            total,
          };
        });
      },
    );

    app.get(
      "/messages/:id",
      {
        schema: {
          tags,
          summary: "One message with its full status history",
          params: idParamsSchema,
          response: { 200: messageDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "messages.view");
        return db.withMember(m, async (tx) => {
          const row = found(
            await tx.message.findUnique({
              where: { id: req.params.id },
              include: { statusEvents: true },
            }),
          );
          const names = await contactNames(tx, [row.contactId]);
          return messageDetail(row, row.contactId ? (names.get(row.contactId) ?? null) : null);
        });
      },
    );

    app.get(
      "/messages/:id/media",
      {
        schema: {
          tags,
          summary: "Media a customer sent (photo or document)",
          params: idParamsSchema,
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "messages.view");
        const row = found(
          await db.withMember(m, (tx) => tx.message.findUnique({ where: { id: req.params.id } })),
        );
        if (!row.mediaKey || row.mediaKey.startsWith("provider:"))
          throw new AppError(ErrorCode.NOT_FOUND);
        const file = found(await ctx.storage.getObject(row.mediaKey));
        return reply
          .header("content-type", file.contentType)
          .header("content-disposition", "attachment")
          .header("x-content-type-options", "nosniff")
          .send(file.body);
      },
    );

    app.post(
      "/messages/send",
      {
        schema: {
          tags,
          summary: "Send a template to a contact (through every hub check)",
          body: sendMessageBodySchema,
          response: { 200: messageDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "messages.send");
        const b = req.body;
        try {
          return await db.withMember(m, async (tx) => {
            const contact = found(await tx.contact.findUnique({ where: { id: b.contactId } }));
            const result = await sendNotification(
              tx,
              {
                organizationId: m.orgId,
                recipient: { type: "CONTACT", contactId: contact.id },
                purpose: b.purpose,
                templateKey: b.templateKey,
                variables: b.variables,
                channels: b.channels,
                priority: b.priority,
                scheduledFor: b.scheduledFor ? new Date(b.scheduledFor) : null,
                idempotencyKey: `api:${m.userId}:${b.idempotencyKey}`,
                createdByUserId: m.userId,
              },
              apiHubOptions(ctx),
            );
            const row = await tx.message.findUniqueOrThrow({
              where: { id: result.message.id },
              include: { statusEvents: true },
            });
            return messageDetail(row, contact.name);
          });
        } catch (error) {
          if (error instanceof HubError) throw new AppError(ErrorCode[hubErrorCode(error.code)]);
          throw error;
        }
      },
    );
  };
