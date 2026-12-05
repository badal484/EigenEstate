import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { takeOver } from "@eigen/agent";
import { emitEvent, HubError, sendNotification, type TenantTx } from "@eigen/db";
import type { Conversation, Prisma } from "@prisma/client";
import {
  AppError,
  conversationAssignBodySchema,
  conversationDetailSchema,
  conversationListQuerySchema,
  conversationSchema,
  conversationStatusBodySchema,
  ErrorCode,
  idParamsSchema,
  messageDetailSchema,
  noteBodySchema,
  okSchema,
  pagedSchema,
  replyBodySchema,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertActiveMember, found, userNames } from "../crm/common.ts";
import { apiHubOptions, hubErrorCode, maskAddress, messageDetail, windowEnds } from "./common.ts";

const tags = ["inbox"];

async function views(tx: TenantTx, rows: Conversation[]) {
  const contacts = await tx.contact.findMany({
    where: { id: { in: rows.map((r) => r.contactId) } },
    select: { id: true, name: true },
  });
  const names = new Map(contacts.map((c) => [c.id, c.name]));
  const people = await userNames(
    tx,
    rows.map((r) => r.assignedUserId),
  );
  return rows.map((c) => ({
    id: c.id,
    contactId: c.contactId,
    contactName: names.get(c.contactId) ?? "",
    channel: c.channel,
    address: maskAddress(c.address) ?? "",
    assignedUserId: c.assignedUserId,
    assignedName: c.assignedUserId ? (people.get(c.assignedUserId) ?? null) : null,
    status: c.status,
    unreadCount: c.unreadCount,
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
    lastInboundAt: c.lastInboundAt?.toISOString() ?? null,
    lastPreview: c.lastPreview,
    windowEndsAt: windowEnds(c.lastInboundAt, c.channel),
  }));
}

/**
 * The shared inbox: one conversation per contact and channel. The database shows a person only
 * the conversations of contacts they can see (an agent: their own contacts).
 */
export const inboxRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/inbox/conversations",
      {
        schema: {
          tags,
          summary: "Conversations",
          querystring: conversationListQuerySchema,
          response: { 200: pagedSchema(conversationSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.view");
        const q = req.query;
        const where: Prisma.ConversationWhereInput = {
          ...(q.status ? { status: q.status } : {}),
          ...(q.channel ? { channel: q.channel } : {}),
          ...(q.assigned === "me" ? { assignedUserId: m.userId } : {}),
          ...(q.assigned === "unassigned" ? { assignedUserId: null } : {}),
          ...(q.unread ? { unreadCount: { gt: 0 } } : {}),
        };
        return db.withMember(m, async (tx) => {
          if (q.q) {
            const matches = await tx.contact.findMany({
              where: { name: { contains: q.q, mode: "insensitive" } },
              select: { id: true },
              take: 200,
            });
            where.contactId = { in: matches.map((c) => c.id) };
          }
          const [rows, total] = await Promise.all([
            tx.conversation.findMany({
              where,
              orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }],
              take: q.limit,
              skip: q.offset,
            }),
            tx.conversation.count({ where }),
          ]);
          return { items: await views(tx, rows), total };
        });
      },
    );

    app.get(
      "/inbox/unread",
      { schema: { tags, summary: "Unread conversations count" } },
      async (req) => {
        const m = requireMember(req, "inbox.view");
        const count = await db.withMember(m, (tx) =>
          tx.conversation.count({ where: { unreadCount: { gt: 0 }, status: { not: "CLOSED" } } }),
        );
        return { count };
      },
    );

    app.get(
      "/inbox/conversations/:id",
      {
        schema: {
          tags,
          summary: "A conversation with its messages and notes (marks it read)",
          params: idParamsSchema,
          response: { 200: conversationDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.view");
        return db.withMember(m, async (tx) => {
          let c = found(await tx.conversation.findUnique({ where: { id: req.params.id } }));
          if (c.unreadCount > 0) {
            c = await tx.conversation.update({ where: { id: c.id }, data: { unreadCount: 0 } });
          }
          const [view] = await views(tx, [c]);
          const messages = await tx.message.findMany({
            where: { conversationId: c.id },
            orderBy: { createdAt: "asc" },
            include: { statusEvents: true },
            take: 500,
          });
          const notes = await tx.conversationNote.findMany({
            where: { conversationId: c.id },
            orderBy: { createdAt: "asc" },
          });
          const authors = await userNames(
            tx,
            notes.map((n) => n.authorUserId),
          );
          return {
            ...view!,
            messages: messages.map((msg) => messageDetail(msg, view!.contactName)),
            notes: notes.map((n) => ({
              id: n.id,
              authorUserId: n.authorUserId,
              authorName: n.authorUserId ? (authors.get(n.authorUserId) ?? null) : null,
              body: n.body,
              createdAt: n.createdAt.toISOString(),
            })),
          };
        });
      },
    );

    app.post(
      "/inbox/conversations/:id/reply",
      {
        schema: {
          tags,
          summary:
            "Reply: free text inside the WhatsApp 24-hour window, otherwise an approved template",
          params: idParamsSchema,
          body: replyBodySchema,
          response: { 200: messageDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.reply");
        const b = req.body;
        try {
          return await db.withMember(m, async (tx) => {
            const c = found(await tx.conversation.findUnique({ where: { id: req.params.id } }));
            const template = b.templateKey
              ? found(
                  await tx.messageTemplate.findUnique({
                    where: { organizationId_key: { organizationId: m.orgId, key: b.templateKey } },
                  }),
                )
              : null;
            const result = await sendNotification(
              tx,
              {
                organizationId: m.orgId,
                recipient: { type: "CONTACT", contactId: c.contactId },
                purpose: template?.purpose ?? "SERVICE",
                ...(template
                  ? { templateKey: template.key, variables: b.variables }
                  : { freeText: { text: b.text! } }),
                channels: [c.channel],
                idempotencyKey: `reply:${m.userId}:${b.idempotencyKey}`,
                priority: "URGENT",
                createdByUserId: m.userId,
              },
              apiHubOptions(ctx),
            );
            // A person answered: the AI advisor stays silent until someone gives it back.
            const session = await tx.advisorSession.findUnique({ where: { conversationId: c.id } });
            if (session)
              await takeOver(tx, { orgId: m.orgId, sessionId: session.id, userId: m.userId });
            if (c.status !== "OPEN" || !c.assignedUserId) {
              await tx.conversation.update({
                where: { id: c.id },
                data: {
                  status: c.status === "CLOSED" ? "OPEN" : c.status,
                  assignedUserId: c.assignedUserId ?? m.userId,
                },
              });
            }
            const row = await tx.message.findUniqueOrThrow({
              where: { id: result.message.id },
              include: { statusEvents: true },
            });
            return messageDetail(row, null);
          });
        } catch (error) {
          if (error instanceof HubError) throw new AppError(ErrorCode[hubErrorCode(error.code)]);
          throw error;
        }
      },
    );

    app.post(
      "/inbox/conversations/:id/assign",
      {
        schema: {
          tags,
          summary: "Assign a conversation",
          params: idParamsSchema,
          body: conversationAssignBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.assign");
        await db.withMember(m, async (tx) => {
          const c = found(await tx.conversation.findUnique({ where: { id: req.params.id } }));
          if (req.body.userId) await assertActiveMember(tx, req.body.userId);
          await tx.conversation.update({
            where: { id: c.id },
            data: { assignedUserId: req.body.userId },
          });
          await emitEvent(tx, {
            type: "conversation.assigned",
            organizationId: m.orgId,
            payload: { conversationId: c.id, assignedUserId: req.body.userId },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/inbox/conversations/:id/status",
      {
        schema: {
          tags,
          summary: "Open, pending or closed",
          params: idParamsSchema,
          body: conversationStatusBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.reply");
        await db.withMember(m, async (tx) => {
          const c = found(await tx.conversation.findUnique({ where: { id: req.params.id } }));
          await tx.conversation.update({ where: { id: c.id }, data: { status: req.body.status } });
          await emitEvent(tx, {
            type: "conversation.status_changed",
            organizationId: m.orgId,
            payload: { conversationId: c.id, status: req.body.status },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/inbox/conversations/:id/notes",
      {
        schema: {
          tags,
          summary: "Internal note (never sent to the customer)",
          params: idParamsSchema,
          body: noteBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.reply");
        await db.withMember(m, async (tx) => {
          const c = found(await tx.conversation.findUnique({ where: { id: req.params.id } }));
          await tx.conversationNote.create({
            data: {
              organizationId: m.orgId,
              conversationId: c.id,
              authorUserId: m.userId,
              body: req.body.body,
            },
          });
        });
        return { ok: true as const };
      },
    );
  };
