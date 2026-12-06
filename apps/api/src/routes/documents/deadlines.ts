import { randomUUID } from "node:crypto";
import { emitEvent } from "@eigen/db";
import {
  BrokerageError,
  completeDeadlines,
  dealChecklists,
  RequestError,
  requestMissingDocument,
  resolveCheck,
  setBrokerage,
  updateBrokerage,
  upsertDeadline,
} from "@eigen/documents";
import {
  AppError,
  brokerageSchema,
  brokerageTermsBodySchema,
  brokerageUpdateSchema,
  calendarDateFromDb,
  checklistSchema,
  deadlineActionSchema,
  deadlineQuerySchema,
  deadlineSchema,
  documentCheckSchema,
  documentRequestBodySchema,
  documentRequestResultSchema,
  ErrorCode,
  hasPermission,
  idParamsSchema,
  legalRuleSchema,
  legalRuleVersionBodySchema,
  manualDeadlineSchema,
  okSchema,
} from "@eigen/shared";
import type { BrokerageItem, Deadline, DocumentCheck, LegalRule } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, requireMember, requirePlatformAdmin } from "../../lib/auth.ts";
import { apiHubOptions } from "../notify/common.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";

const tags = ["documents"];
const OPEN = ["UPCOMING", "DUE_SOON", "OVERDUE"] as const;

export const deadlineView = (d: Deadline) => ({
  id: d.id,
  kind: d.kind,
  title: d.title as Record<string, string>,
  dueDate: d.dueDate ? calendarDateFromDb(d.dueDate) : null,
  waitingFor: d.waitingFor,
  status: d.status,
  audience: d.audience,
  source: d.source,
  ruleCode: d.ruleCode,
  ruleVersion: d.ruleVersion,
  ruleInputs: d.ruleInputs,
  dealId: d.dealId,
  bookingId: d.bookingId,
  documentId: d.documentId,
  fieldId: d.fieldId,
  amountMinor: d.amountMinor?.toString() ?? null,
  clauseQuote: d.clauseQuote,
  ownerUserId: d.ownerUserId,
  completedAt: d.completedAt?.toISOString() ?? null,
  completionProof: d.completionProof,
});

const checkView = (c: DocumentCheck) => ({
  id: c.id,
  code: c.code,
  dealId: c.dealId,
  documentId: c.documentId,
  details: c.details,
  resolvedAt: c.resolvedAt?.toISOString() ?? null,
  createdAt: c.createdAt.toISOString(),
});

const brokerageView = (b: BrokerageItem) => ({
  id: b.id,
  dealId: b.dealId,
  termsSource: b.termsSource,
  termsDocumentId: b.termsDocumentId,
  terms: b.terms,
  termsNote: b.termsNote,
  expectedMinor: b.expectedMinor.toString(),
  receivedMinor: b.receivedMinor.toString(),
  calculation: b.calculation,
  status: b.status,
  invoiceReference: b.invoiceReference,
  invoicedOn: b.invoicedOn ? calendarDateFromDb(b.invoicedOn) : null,
  note: b.note,
});

const ruleView = (r: LegalRule) => ({
  id: r.id,
  code: r.code,
  version: r.version,
  name: r.name as Record<string, string>,
  explanation: r.explanation as Record<string, string>,
  law: r.law,
  section: r.section,
  names: r.names,
  effectiveFrom: calendarDateFromDb(r.effectiveFrom),
  effectiveTo: r.effectiveTo ? calendarDateFromDb(r.effectiveTo) : null,
  parameters: r.parameters,
  sourceUrl: r.sourceUrl,
  reviewedByLawyer: r.reviewedByLawyer,
});

function brokerageFailure(err: unknown): never {
  if (err instanceof BrokerageError) {
    if (err.code === "BROKERAGE_NO_BOOKING") throw new AppError(ErrorCode.BROKERAGE_NEEDS_BOOKING);
    if (err.code === "BROKERAGE_NOTE_REQUIRED") throw new AppError(ErrorCode.NOTE_REQUIRED);
    if (err.code === "BROKERAGE_NOT_FOUND") throw new AppError(ErrorCode.NOT_FOUND);
    throw new AppError(ErrorCode.VALIDATION_FAILED);
  }
  throw err;
}

export const deadlineRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/deadlines",
      {
        schema: {
          tags,
          summary: "Deadlines you can see (open by default), soonest first",
          querystring: deadlineQuerySchema,
          response: { 200: z.object({ items: z.array(deadlineSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        const q = req.query;
        const rows = await db.withMember(m, (tx) =>
          tx.deadline.findMany({
            where: {
              dealId: q.dealId,
              ...(q.status === "OPEN"
                ? { status: { in: [...OPEN] } }
                : q.status === "DONE"
                  ? { status: { notIn: [...OPEN] } }
                  : {}),
            },
            orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
            take: q.limit,
          }),
        );
        return { items: rows.map(deadlineView) };
      },
    );

    app.post(
      "/deadlines",
      {
        schema: {
          tags,
          summary: "Add a deadline by hand to a deal",
          body: manualDeadlineSchema,
          response: { 201: deadlineSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "deadlines.manage");
        const b = req.body;
        const d = await db.withMember(m, async (tx) => {
          const deal = found(await tx.deal.findUnique({ where: { id: b.dealId } }));
          const booking = await tx.booking.findFirst({
            where: { dealId: deal.id, status: "ACTIVE" },
          });
          const { deadline } = await upsertDeadline(
            tx,
            m.orgId,
            {
              kind: "OTHER",
              source: "MANUAL",
              sourceKey: `manual:${randomUUID()}`,
              dueDate: b.dueDate,
              title: { en: b.title, hi: b.title },
              dealId: deal.id,
              bookingId: booking?.id ?? null,
              contactId: booking?.applicantContactIds[0] ?? null,
              amountMinor: b.amountMinor ? BigInt(b.amountMinor) : null,
              ownerUserId: deal.ownerUserId ?? m.userId,
              audience: b.audience,
            },
            actorOf(m.auth),
          );
          return deadline;
        });
        return reply.status(201).send(deadlineView(d));
      },
    );

    app.post(
      "/deadlines/:id/close",
      {
        schema: {
          tags,
          summary: "Mark a deadline done, waived or cancelled (with a note)",
          params: idParamsSchema,
          body: deadlineActionSchema,
          response: { 200: deadlineSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "deadlines.manage");
        return db.withMember(m, async (tx) => {
          const d = found(await tx.deadline.findUnique({ where: { id: req.params.id } }));
          const { action, note } = req.body;
          if (action === "DONE") {
            await completeDeadlines(
              tx,
              m.orgId,
              { id: d.id },
              { kind: "NOTE", note },
              m.userId,
              actorOf(m.auth),
            );
          } else if ((OPEN as readonly string[]).includes(d.status)) {
            await tx.deadline.update({
              where: { id: d.id },
              data: {
                status: action,
                completedAt: new Date(),
                completedByUserId: m.userId,
                completionProof: { kind: "NOTE", note },
              },
            });
            await emitEvent(tx, {
              type: "deadline.completed",
              organizationId: m.orgId,
              payload: { deadlineId: d.id, kind: d.kind, how: action },
              actor: actorOf(m.auth),
              entity: { type: "deadline", id: d.id },
            });
          }
          return deadlineView(await tx.deadline.findUniqueOrThrow({ where: { id: d.id } }));
        });
      },
    );

    app.get(
      "/deals/:id/checklists",
      {
        schema: {
          tags,
          summary: "The deal's document checklists with each item's status today",
          params: idParamsSchema,
          response: { 200: z.object({ items: z.array(checklistSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        return db.withMember(m, async (tx) => {
          found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          return { items: await dealChecklists(tx, req.params.id) };
        });
      },
    );

    app.post(
      "/deals/:id/checklists/:checklistId/items/:itemKey/request",
      {
        schema: {
          tags,
          summary:
            "Ask the customer for a missing document (template through the hub, canContact, their language)",
          params: z.object({
            id: z.uuid(),
            checklistId: z.uuid(),
            itemKey: z.string().max(40),
          }),
          body: documentRequestBodySchema,
          response: { 200: documentRequestResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        if (!hasPermission(m.role, "messages.send")) throw new AppError(ErrorCode.FORBIDDEN);
        return db.withMember(m, async (tx) => {
          found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          try {
            const sent = await requestMissingDocument(
              tx,
              {
                orgId: m.orgId,
                dealId: req.params.id,
                checklistId: req.params.checklistId,
                itemKey: req.params.itemKey,
                contactId: req.body.contactId,
                userId: m.userId,
                requestKey: `${m.userId}:${req.body.idempotencyKey}`,
              },
              apiHubOptions(ctx),
            );
            return {
              messageId: sent.message.id,
              status: sent.message.status,
              reasons: sent.message.reasons as Array<{ channel?: string; reason: string }>,
            };
          } catch (err) {
            if (err instanceof RequestError) {
              if (err.code === "NOT_FOUND") throw new AppError(ErrorCode.NOT_FOUND);
              if (err.code === "NOT_MISSING") throw new AppError(ErrorCode.CHECKLIST_ITEM_PRESENT);
              if (err.code === "NO_CONTACT") throw new AppError(ErrorCode.NO_CUSTOMER_ON_DEAL);
              throw new AppError(ErrorCode.VALIDATION_FAILED);
            }
            throw err;
          }
        });
      },
    );

    app.get(
      "/document-checks",
      {
        schema: {
          tags,
          summary: "Things for a person to look at (differences, missing OC, more than 10% paid)",
          querystring: z.object({
            dealId: z.uuid().optional(),
            open: z
              .enum(["true", "false"])
              .default("true")
              .transform((v) => v === "true"),
          }),
          response: { 200: z.object({ items: z.array(documentCheckSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        const rows = await db.withMember(m, (tx) =>
          tx.documentCheck.findMany({
            where: {
              dealId: req.query.dealId,
              ...(req.query.open ? { resolvedAt: null } : {}),
            },
            orderBy: { createdAt: "desc" },
            take: 200,
          }),
        );
        return { items: rows.map(checkView) };
      },
    );

    app.post(
      "/document-checks/:id/resolve",
      {
        schema: {
          tags,
          summary: "Resolve a check with a note (it stays in the history)",
          params: idParamsSchema,
          body: z.object({ note: z.string().trim().min(3).max(500) }),
          response: { 200: documentCheckSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.review");
        return db.withMember(m, async (tx) => {
          found(await tx.documentCheck.findUnique({ where: { id: req.params.id } }));
          return checkView((await resolveCheck(tx, req.params.id, m.userId, req.body.note))!);
        });
      },
    );

    app.get(
      "/deals/:id/brokerage",
      {
        schema: {
          tags,
          summary: "The deal's brokerage: terms, calculation (GST and TDS are estimates), status",
          params: idParamsSchema,
          response: { 200: z.object({ item: brokerageSchema.nullable() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "brokerage.view");
        return db.withMember(m, async (tx) => {
          found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          const item = await tx.brokerageItem.findUnique({ where: { dealId: req.params.id } });
          return { item: item ? brokerageView(item) : null };
        });
      },
    );

    app.put(
      "/deals/:id/brokerage",
      {
        schema: {
          tags,
          summary: "Set brokerage terms by hand (a note says where they come from)",
          params: idParamsSchema,
          body: brokerageTermsBodySchema,
          response: { 200: brokerageSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "brokerage.manage");
        return db.withMember(m, async (tx) => {
          found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          try {
            const item = await setBrokerage(
              tx,
              m.orgId,
              req.params.id,
              { source: "MANUAL", terms: req.body.terms, note: req.body.note },
              actorOf(m.auth),
            );
            return brokerageView(found(item));
          } catch (err) {
            brokerageFailure(err);
          }
        });
      },
    );

    app.post(
      "/brokerage/:id/update",
      {
        schema: {
          tags,
          summary: "Record the invoice, money received, a dispute or a cancellation",
          params: idParamsSchema,
          body: brokerageUpdateSchema,
          response: { 200: brokerageSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "brokerage.manage");
        const b = req.body;
        return db.withMember(m, async (tx) => {
          try {
            const item = await updateBrokerage(
              tx,
              m.orgId,
              req.params.id,
              b.action === "RECEIVED"
                ? { action: "RECEIVED", amountMinor: BigInt(b.amountMinor) }
                : b,
              actorOf(m.auth),
            );
            return brokerageView(item);
          } catch (err) {
            brokerageFailure(err);
          }
        });
      },
    );

    app.get(
      "/legal-rules",
      {
        schema: {
          tags,
          summary: "The legal rules used for deadlines, every version (pending legal review)",
          response: { 200: z.object({ items: z.array(legalRuleSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        const rows = await db.withMember(m, (tx) =>
          tx.legalRule.findMany({ orderBy: [{ code: "asc" }, { version: "desc" }] }),
        );
        return { items: rows.map(ruleView) };
      },
    );

    app.post(
      "/platform/legal-rules",
      {
        schema: {
          tags,
          summary: "Platform staff: add a new version of a legal rule (old versions stay)",
          body: legalRuleVersionBodySchema,
          response: { 201: legalRuleSchema },
        },
      },
      async (req, reply) => {
        const auth = requirePlatformAdmin(req);
        const b = req.body;
        const row = await db.withUser(auth.user.id, async (tx) => {
          const latest = await tx.legalRule.findFirst({
            where: { code: b.code },
            orderBy: { version: "desc" },
          });
          if (!latest) throw new AppError(ErrorCode.NOT_FOUND);
          const from = new Date(`${b.effectiveFrom}T00:00:00Z`);
          // The previous version ends the day before the new one starts.
          await tx.legalRule.update({
            where: { id: latest.id },
            data: {
              effectiveTo: new Date(from.getTime() - 86_400_000),
              changedByUserId: auth.user.id,
            },
          });
          return tx.legalRule.create({
            data: {
              code: b.code,
              version: latest.version + 1,
              name: latest.name as object,
              explanation: latest.explanation as object,
              law: latest.law,
              section: b.section,
              names: b.names as object[],
              states: latest.states,
              effectiveFrom: from,
              parameters: b.parameters as object,
              sourceUrl: b.sourceUrl,
              reviewedByLawyer: b.reviewedByLawyer,
              changedByUserId: auth.user.id,
            },
          });
        });
        return reply.status(201).send(ruleView(row));
      },
    );

    app.get(
      "/deals/:id/documents-summary",
      {
        schema: {
          tags,
          summary: "Counts for the deal's documents tab",
          params: idParamsSchema,
          response: {
            200: z.object({
              documents: z.number().int(),
              toReview: z.number().int(),
              openDeadlines: z.number().int(),
              openChecks: z.number().int(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "documents.view");
        return db.withMember(m, async (tx) => {
          const dealId = req.params.id;
          const [documents, toReview, openDeadlines, openChecks] = await Promise.all([
            tx.document.count({ where: { dealId } }),
            tx.extractedField.count({ where: { status: "PROPOSED", document: { dealId } } }),
            tx.deadline.count({ where: { dealId, status: { in: [...OPEN] } } }),
            tx.documentCheck.count({ where: { dealId, resolvedAt: null } }),
          ]);
          return { documents, toReview, openDeadlines, openChecks };
        });
      },
    );
  };

export { okSchema };
