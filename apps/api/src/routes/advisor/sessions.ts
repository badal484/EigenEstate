import {
  createChatSession,
  giveBackToAi,
  recordCustomerMessage,
  runTurn,
  takeOver,
  type TurnResult,
} from "@eigen/agent";
import { emitEvent, HubError, sendNotification } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  ADVISOR_SESSION_CHANNELS,
  ADVISOR_SESSION_STATUSES,
  advisorMessageSchema,
  advisorSessionDetailSchema,
  advisorSessionSchema,
  AppError,
  draftDecisionBodySchema,
  ErrorCode,
  faqFromMessageBodySchema,
  feedbackBodySchema,
  humanReplyBodySchema,
  idParamsSchema,
  okSchema,
  playgroundMessageBodySchema,
  playgroundStartBodySchema,
  turnResultSchema,
} from "@eigen/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import { apiHubOptions } from "../notify/common.ts";
import { messageView, tags } from "./common.ts";

type SessionRow = Prisma.AdvisorSessionGetPayload<object>;

export function turnResultView(r: TurnResult) {
  return {
    turnId: r.turnId,
    outcome: r.outcome,
    reply: r.reply
      ? {
          messageId: r.reply.messageId,
          text: r.reply.text,
          status: r.reply.status,
          quickReplies: r.reply.quickReplies,
          media: r.reply.media.map((m) => ({
            fileName: m.fileName,
            contentType: m.contentType,
            url: m.url,
          })),
        }
      : null,
    handover: r.handover,
    grounding: r.grounding,
    toolCalls: r.toolCalls,
    costMinor: r.costMinor.toString(),
  };
}

export const advisorSessionRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    const sessionView = async (
      tx: Parameters<Parameters<typeof db.withMember>[1]>[0],
      rows: SessionRow[],
    ) => {
      const contactIds = rows.map((r) => r.contactId).filter((x): x is string => Boolean(x));
      const contacts = await tx.contact.findMany({
        where: { id: { in: contactIds } },
        select: { id: true, name: true },
      });
      const names = new Map(contacts.map((c) => [c.id, c.name]));
      const drafts = await tx.advisorMessage.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: rows.map((r) => r.id) }, status: "DRAFT" },
        _count: true,
      });
      const draftCount = new Map(drafts.map((d) => [d.sessionId, d._count]));
      return rows.map((s) => ({
        id: s.id,
        channel: s.channel,
        status: s.status,
        contactId: s.contactId,
        contactName: s.contactId ? (names.get(s.contactId) ?? null) : null,
        conversationId: s.conversationId,
        humanUserId: s.humanUserId,
        handoverReason: s.handoverReason,
        handoverSummary: s.handoverSummary,
        handedOverAt: s.handedOverAt?.toISOString() ?? null,
        verified: Boolean(s.verifiedAt),
        locale: s.locale,
        turnCount: s.turnCount,
        costMinor: s.costMinor.toString(),
        pendingDrafts: draftCount.get(s.id) ?? 0,
        lastCustomerAt: s.lastCustomerAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
      }));
    };

    const detail = async (
      orgId: string,
      tx: Parameters<Parameters<typeof db.withMember>[1]>[0],
      s: SessionRow,
    ) => {
      const [base] = await sessionView(tx, [s]);
      const messages = await tx.advisorMessage.findMany({
        where: { sessionId: s.id },
        orderBy: { createdAt: "asc" },
        take: 500,
      });
      const turns = await tx.advisorTurn.findMany({
        where: { sessionId: s.id },
        orderBy: { createdAt: "asc" },
        take: 500,
      });
      return {
        ...base!,
        messages: messages.map((m) => messageView(ctx.advisor, orgId, m)),
        turns: turns.map((t) => ({
          id: t.id,
          status: t.status,
          model: t.model,
          promptVersion: t.promptVersion,
          inputTokens: t.inputTokens,
          outputTokens: t.outputTokens,
          costMinor: t.costMinor.toString(),
          durationMs: t.durationMs,
          toolCalls: (t.toolCalls ?? []) as Array<{
            name: string;
            ok: boolean;
            ms: number;
            errorCode: string | null;
          }>,
          grounding: t.grounding,
          groundingMisses: (t.groundingMisses ?? []) as string[],
          handoverReason: t.handoverReason,
          injectionDetected: t.injectionDetected,
          language: t.language,
          createdAt: t.createdAt.toISOString(),
        })),
      };
    };

    app.get(
      "/advisor/sessions",
      {
        schema: {
          tags,
          summary: "AI conversations you can see (newest first)",
          querystring: z.object({
            status: z.enum(ADVISOR_SESSION_STATUSES).optional(),
            channel: z.enum(ADVISOR_SESSION_CHANNELS).optional(),
            drafts: z.coerce.boolean().optional(),
          }),
          response: { 200: z.object({ items: z.array(advisorSessionSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.view");
        return db.withMember(m, async (tx) => {
          const rows = await tx.advisorSession.findMany({
            where: {
              status: req.query.status,
              channel: req.query.channel ?? { not: "PLAYGROUND" },
              ...(req.query.drafts ? { messages: { some: { status: "DRAFT" } } } : {}),
            },
            orderBy: { updatedAt: "desc" },
            take: 100,
          });
          return { items: await sessionView(tx, rows) };
        });
      },
    );

    app.get(
      "/advisor/sessions/:id",
      {
        schema: {
          tags,
          summary: "One AI conversation with its messages and turns",
          params: idParamsSchema,
          response: { 200: advisorSessionDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.view");
        return db.withMember(m, async (tx) =>
          detail(
            m.orgId,
            tx,
            found(await tx.advisorSession.findUnique({ where: { id: req.params.id } })),
          ),
        );
      },
    );

    app.get(
      "/advisor/conversations/:id",
      {
        schema: {
          tags,
          summary: "The AI conversation of an inbox conversation (if the advisor took part)",
          params: idParamsSchema,
          response: { 200: z.object({ session: advisorSessionDetailSchema.nullable() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.view");
        return db.withMember(m, async (tx) => {
          const s = await tx.advisorSession.findUnique({
            where: { conversationId: req.params.id },
          });
          return { session: s ? await detail(m.orgId, tx, s) : null };
        });
      },
    );

    app.post(
      "/advisor/sessions/:id/take-over",
      {
        schema: {
          tags,
          summary: "Take over from the AI",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.review");
        await db.withMember(m, async (tx) => {
          const s = found(await tx.advisorSession.findUnique({ where: { id: req.params.id } }));
          await takeOver(tx, { orgId: m.orgId, sessionId: s.id, userId: m.userId });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/advisor/sessions/:id/give-back",
      {
        schema: {
          tags,
          summary: "Give the conversation back to the AI",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.review");
        await db.withMember(m, async (tx) => {
          const s = found(await tx.advisorSession.findUnique({ where: { id: req.params.id } }));
          await giveBackToAi(tx, { orgId: m.orgId, sessionId: s.id, userId: m.userId });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/advisor/sessions/:id/reply",
      {
        schema: {
          tags,
          summary: "A team member writes in a web chat (WhatsApp replies use the inbox)",
          params: idParamsSchema,
          body: humanReplyBodySchema,
          response: { 200: advisorMessageSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "inbox.reply");
        return db.withMember(m, async (tx) => {
          const s = found(await tx.advisorSession.findUnique({ where: { id: req.params.id } }));
          if (s.channel !== "WEB_CHAT") throw new AppError(ErrorCode.CONFLICT);
          await takeOver(tx, { orgId: m.orgId, sessionId: s.id, userId: m.userId });
          const msg = await tx.advisorMessage.create({
            data: {
              organizationId: m.orgId,
              sessionId: s.id,
              role: "HUMAN",
              text: req.body.text,
              reviewedByUserId: m.userId,
            },
          });
          return messageView(ctx.advisor, m.orgId, msg);
        });
      },
    );

    app.post(
      "/advisor/messages/:id/decision",
      {
        schema: {
          tags,
          summary: "Approve (optionally edited) or reject an AI draft",
          params: idParamsSchema,
          body: draftDecisionBodySchema,
          response: { 200: advisorMessageSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.review");
        const b = req.body;
        try {
          return await db.withMember(m, async (tx) => {
            const msg = found(await tx.advisorMessage.findUnique({ where: { id: req.params.id } }));
            const session = await tx.advisorSession.findUniqueOrThrow({
              where: { id: msg.sessionId },
            });
            const claimed = await tx.advisorMessage.updateMany({
              where: { id: msg.id, status: "DRAFT" },
              data: {
                status: b.decision === "APPROVE" ? "APPROVED" : "REJECTED",
                text: b.decision === "APPROVE" && b.text ? b.text : msg.text,
                reviewedByUserId: m.userId,
                reviewedAt: new Date(),
              },
            });
            if (claimed.count !== 1) throw new AppError(ErrorCode.DRAFT_NOT_PENDING);
            const text = b.decision === "APPROVE" && b.text ? b.text : msg.text;
            if (
              b.decision === "APPROVE" &&
              session.channel === "WHATSAPP" &&
              session.contactId &&
              !msg.mediaKey
            ) {
              const sent = await sendNotification(
                tx,
                {
                  organizationId: m.orgId,
                  recipient: { type: "CONTACT", contactId: session.contactId },
                  purpose: "SERVICE",
                  freeText: { text },
                  channels: ["WHATSAPP"],
                  idempotencyKey: `advisor-draft:${msg.id}`,
                  createdByUserId: m.userId,
                },
                apiHubOptions(ctx),
              );
              await tx.advisorMessage.update({
                where: { id: msg.id },
                data: {
                  hubMessageId: sent.message.id,
                  ...(sent.message.status === "BLOCKED" || sent.message.status === "SKIPPED"
                    ? { status: "NOT_SENT" }
                    : {}),
                },
              });
            }
            await emitEvent(tx, {
              type: "advisor.draft_reviewed",
              organizationId: m.orgId,
              payload: {
                sessionId: session.id,
                messageId: msg.id,
                decision:
                  b.decision === "REJECT"
                    ? "REJECTED"
                    : b.text && b.text !== msg.text
                      ? "EDITED"
                      : "APPROVED",
              },
              actor: actorOf(m.auth),
            });
            return messageView(
              ctx.advisor,
              m.orgId,
              await tx.advisorMessage.findUniqueOrThrow({ where: { id: msg.id } }),
            );
          });
        } catch (error) {
          if (error instanceof HubError) throw new AppError(ErrorCode.CONFLICT);
          throw error;
        }
      },
    );

    app.post(
      "/advisor/messages/:id/feedback",
      {
        schema: {
          tags,
          summary: "Thumbs up or down on an AI reply, with a note",
          params: idParamsSchema,
          body: feedbackBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.review");
        await db.withMember(m, async (tx) => {
          const msg = found(await tx.advisorMessage.findUnique({ where: { id: req.params.id } }));
          if (msg.role !== "ADVISOR") throw new AppError(ErrorCode.CONFLICT);
          await tx.advisorMessage.update({
            where: { id: msg.id },
            data: {
              feedback: req.body.feedback,
              feedbackNote: req.body.note ?? null,
              feedbackByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "advisor.feedback_given",
            organizationId: m.orgId,
            payload: { messageId: msg.id, feedback: req.body.feedback },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/advisor/messages/:id/faq",
      {
        schema: {
          tags,
          summary: "Turn a reply into a knowledge base FAQ",
          params: idParamsSchema,
          body: faqFromMessageBodySchema,
          response: { 200: z.object({ sourceId: z.uuid() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.knowledge.manage");
        return db.withMember(m, async (tx) => {
          found(await tx.advisorMessage.findUnique({ where: { id: req.params.id } }));
          const s = await tx.knowledgeSource.create({
            data: {
              organizationId: m.orgId,
              kind: "FAQ",
              title: req.body.question.slice(0, 200),
              question: req.body.question,
              answer: req.body.answer,
              locale: req.body.locale,
              createdByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "knowledge.source_created",
            organizationId: m.orgId,
            payload: { sourceId: s.id, kind: "FAQ" },
            actor: actorOf(m.auth),
          });
          return { sourceId: s.id };
        });
      },
    );

    // ---------------------------------------------------------------- playground

    app.post(
      "/advisor/playground/sessions",
      {
        schema: {
          tags,
          summary: "Start a playground test (dry run: nothing is changed or sent)",
          body: playgroundStartBodySchema,
          response: { 200: z.object({ sessionId: z.uuid() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.playground");
        // The test customer must be one the tester can see.
        if (req.body.contactId) {
          await db.withMember(m, async (tx) =>
            found(await tx.contact.findUnique({ where: { id: req.body.contactId! } })),
          );
        }
        const session = await db.withMember(m, (tx) =>
          createChatSession(tx, {
            orgId: m.orgId,
            channel: "PLAYGROUND",
            contactId: req.body.contactId,
            testerUserId: m.userId,
            locale: req.body.locale ?? null,
          }),
        );
        return { sessionId: session.id };
      },
    );

    app.post(
      "/advisor/playground/sessions/:id/messages",
      {
        schema: {
          tags,
          summary: "Send a test message to the advisor and see what it did",
          params: idParamsSchema,
          body: playgroundMessageBodySchema,
          response: { 200: turnResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.playground");
        const message = await db.withMember(m, async (tx) => {
          const s = found(await tx.advisorSession.findUnique({ where: { id: req.params.id } }));
          if (s.channel !== "PLAYGROUND" || s.testerUserId !== m.userId)
            throw new AppError(ErrorCode.NOT_FOUND);
          return recordCustomerMessage(tx, {
            orgId: m.orgId,
            sessionId: s.id,
            text: req.body.text,
          });
        });
        const result = await runTurn(ctx.advisor, {
          orgId: m.orgId,
          sessionId: req.params.id,
          customerMessageId: message.id,
          rawText: req.body.text,
        });
        return turnResultView(result);
      },
    );
  };
