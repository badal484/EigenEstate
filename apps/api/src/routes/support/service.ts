import { textPdf } from "@eigen/documents";
import {
  addServiceMessage,
  addSnag,
  checkEntitlement,
  createServiceRequest,
  rateServiceRequest,
  serviceDeskSettings,
  updateServiceRequest,
  updateSnag,
} from "@eigen/db";
import {
  AppError,
  type BusinessHours,
  csatBodySchema,
  DEFAULT_SERVICE_TARGETS,
  ErrorCode,
  formatDateTime,
  refundContextSchema,
  serviceDeskSettingsSchema,
  servicePatchBodySchema,
  serviceReplyBodySchema,
  serviceRequestCreateBodySchema,
  serviceRequestDetailSchema,
  serviceRequestQuerySchema,
  serviceRequestRowSchema,
  snagBodySchema,
  snagPatchBodySchema,
  snagSchema,
} from "@eigen/shared";
import type { Prisma, ServiceRequest } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, type MemberAuth, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import type { TenantTx } from "@eigen/db";
import { found } from "../crm/common.ts";
import { serviceMessageView, serviceNames, serviceRow, snagView, supportCall } from "./common.ts";

const tags = ["service-desk"];
const params = z.object({ id: z.uuid() });
const ok = z.object({ ok: z.literal(true) });
/** pdf-lib's standard font only has Latin letters. */
const latin = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

async function detail(tx: TenantTx, r: ServiceRequest) {
  const [names, messages, snags] = await Promise.all([
    serviceNames(tx, [r]),
    tx.serviceRequestMessage.findMany({
      where: { requestId: r.id },
      orderBy: { createdAt: "asc" },
    }),
    tx.snag.findMany({ where: { requestId: r.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const authorIds = [...new Set(messages.map((m) => m.authorUserId).filter(Boolean))] as string[];
  const notifIds = messages.map((m) => m.notificationMessageId).filter(Boolean) as string[];
  const [authors, delivered] = await Promise.all([
    authorIds.length
      ? tx.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
      : [],
    notifIds.length
      ? tx.message.findMany({ where: { id: { in: notifIds } }, select: { id: true, status: true } })
      : [],
  ]);
  return {
    ...serviceRow(r, names),
    description: r.description,
    dealId: r.dealId,
    bookingId: r.bookingId,
    unitId: r.unitId,
    messages: messages.map((m) =>
      serviceMessageView(
        m,
        new Map(authors.map((a) => [a.id, a.name])),
        new Map(delivered.map((d) => [d.id, d.status])),
      ),
    ),
    snags: snags.map(snagView),
    csatScore: r.csatScore,
  };
}

/**
 * The service desk for buyers (Prompt 10): requests with references and response times, replies
 * (buyer updates go through the hub with purpose SERVICE, so canContact and the buyer's language
 * apply), snag lists with photos and a PDF report, the complaints register (flagged requests)
 * and, for a person handling a refund request, the booking, its terms and payments. No amount is
 * ever worked out here or shown to the buyer. Records follow the person's record scope.
 */
export const serviceDeskRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    const withRequest = <T>(
      m: MemberAuth,
      id: string,
      fn: (tx: TenantTx, r: ServiceRequest) => Promise<T>,
    ) =>
      supportCall(() =>
        db.withMember(m, async (tx) =>
          fn(tx, found(await tx.serviceRequest.findUnique({ where: { id } }))),
        ),
      );

    app.get(
      "/service/requests",
      {
        schema: {
          tags,
          summary: "Service requests you may see (filters: status, category, flagged, breached)",
          querystring: serviceRequestQuerySchema,
          response: { 200: z.object({ items: z.array(serviceRequestRowSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.view");
        const q = req.query;
        return db.withMember(m, async (tx) => {
          const where: Prisma.ServiceRequestWhereInput = {
            ...(q.status ? { status: q.status } : {}),
            ...(q.category ? { category: q.category } : {}),
            ...(q.contactId ? { contactId: q.contactId } : {}),
            ...(q.flagged === "true" ? { flaggedAt: { not: null } } : {}),
            ...(q.breached === "true" ? { breachedAt: { not: null } } : {}),
          };
          const rows = await tx.serviceRequest.findMany({
            where,
            orderBy: [{ status: "asc" }, { dueAt: "asc" }],
            take: 300,
          });
          const names = await serviceNames(tx, rows);
          return { items: rows.map((r) => serviceRow(r, names)) };
        });
      },
    );

    app.post(
      "/service/requests",
      {
        schema: {
          tags,
          summary: "Record a buyer's request (phone call, visit, letter)",
          body: serviceRequestCreateBodySchema,
          response: { 201: serviceRequestDetailSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "service_desk.manage");
        const out = await supportCall(() =>
          db.withMember(m, async (tx) => {
            const allowed = await checkEntitlement(tx, m.orgId, "SERVICE_DESK");
            if (!allowed.allowed) throw new AppError(ErrorCode.SERVICE_DESK_NOT_IN_PLAN);
            found(await tx.contact.findUnique({ where: { id: req.body.contactId } }));
            const r = await createServiceRequest(tx, {
              orgId: m.orgId,
              ...req.body,
              source: "STAFF",
              createdByUserId: m.userId,
              actor: actorOf(m.auth),
            });
            return detail(tx, r);
          }),
        );
        return reply.status(201).send(out);
      },
    );

    app.get(
      "/service/requests/:id",
      {
        schema: {
          tags,
          summary: "One request",
          params,
          response: { 200: serviceRequestDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.view");
        return withRequest(m, req.params.id, detail);
      },
    );

    app.post(
      "/service/requests/:id/messages",
      {
        schema: {
          tags,
          summary: "Reply to the buyer, ask them for something, or add an internal note",
          params,
          body: serviceReplyBodySchema,
          response: { 200: serviceRequestDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.manage");
        return withRequest(m, req.params.id, async (tx, r) => {
          await addServiceMessage(tx, {
            orgId: m.orgId,
            requestId: r.id,
            author: "STAFF",
            authorUserId: m.userId,
            body: req.body.body,
            internal: req.body.internal,
            waitingOnBuyer: req.body.waitingOnBuyer,
            actor: actorOf(m.auth),
          });
          return detail(tx, await tx.serviceRequest.findUniqueOrThrow({ where: { id: r.id } }));
        });
      },
    );

    app.patch(
      "/service/requests/:id",
      {
        schema: {
          tags,
          summary:
            "Status, priority or assignee (handover waits for open snags when the setting is on)",
          params,
          body: servicePatchBodySchema,
          response: { 200: serviceRequestDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.manage");
        return withRequest(m, req.params.id, async (tx, r) =>
          detail(
            tx,
            await updateServiceRequest(tx, {
              orgId: m.orgId,
              requestId: r.id,
              ...req.body,
              actor: actorOf(m.auth),
            }),
          ),
        );
      },
    );

    app.post(
      "/service/requests/:id/csat",
      {
        schema: {
          tags,
          summary: "Record the buyer's rating (1 to 5)",
          params,
          body: csatBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.manage");
        await withRequest(m, req.params.id, async (tx, r) => {
          if (
            !(await rateServiceRequest(tx, {
              requestId: r.id,
              score: req.body.score,
              comment: req.body.comment,
            }))
          ) {
            throw new AppError(ErrorCode.ALREADY_RATED);
          }
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/service/requests/:id/snags",
      {
        schema: {
          tags,
          summary: "Add a snag (with before photos)",
          params,
          body: snagBodySchema,
          response: { 201: snagSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "snags.manage");
        const s = await withRequest(m, req.params.id, (tx, r) =>
          addSnag(tx, {
            orgId: m.orgId,
            requestId: r.id,
            ...req.body,
            unitId: req.body.unitId ?? r.unitId,
            actor: actorOf(m.auth),
          }),
        );
        return reply.status(201).send(snagView(s));
      },
    );

    app.patch(
      "/service/snags/:id",
      {
        schema: {
          tags,
          summary: "Update a snag (fixed: the buyer is told)",
          params,
          body: snagPatchBodySchema,
          response: { 200: snagSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "snags.manage");
        const s = await supportCall(() =>
          db.withMember(m, async (tx) => {
            found(await tx.snag.findUnique({ where: { id: req.params.id } }));
            return updateSnag(tx, {
              orgId: m.orgId,
              snagId: req.params.id,
              ...req.body,
              actor: actorOf(m.auth),
            });
          }),
        );
        return snagView(s);
      },
    );

    app.get(
      "/service/requests/:id/snags.pdf",
      { schema: { tags, summary: "The snag report (PDF)", params } },
      async (req, reply) => {
        const m = requireMember(req, "service_desk.view");
        const pdf = await withRequest(m, req.params.id, async (tx, r) => {
          const [snags, org, contact] = await Promise.all([
            tx.snag.findMany({
              where: { requestId: r.id },
              orderBy: [{ room: "asc" }, { createdAt: "asc" }],
            }),
            tx.organization.findUniqueOrThrow({ where: { id: m.orgId } }),
            tx.contact.findUnique({ where: { id: r.contactId }, select: { name: true } }),
          ]);
          const header = [
            `Snag report - ${r.reference}`,
            `${org.name}`,
            `Buyer: ${contact?.name ?? ""}`,
            `Printed: ${formatDateTime(new Date())}`,
            "",
          ];
          const lines = snags.flatMap((s, i) => [
            `${i + 1}. ${s.room} / ${s.category} - ${s.status}`,
            `   ${s.description.slice(0, 90)}`,
            `   Photos: ${s.beforeDocumentIds.length} before, ${s.afterDocumentIds.length} after`,
          ]);
          const all = [...header, ...(lines.length ? lines : ["No snags recorded."])].map(latin);
          const pages: string[][] = [];
          for (let i = 0; i < all.length; i += 40) pages.push(all.slice(i, i + 40));
          return textPdf(pages, { title: `Snag report ${r.reference}` });
        });
        return reply
          .header("content-type", "application/pdf")
          .header("content-disposition", `inline; filename="snags-${req.params.id}.pdf"`)
          .send(pdf);
      },
    );

    app.get(
      "/service/requests/:id/refund-context",
      {
        schema: {
          tags,
          summary:
            "For a person handling a cancellation or refund request: booking, quoted terms, payments (never an amount to promise)",
          params,
          response: { 200: refundContextSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.manage");
        return withRequest(m, req.params.id, async (tx, r) => {
          if (r.category !== "CANCELLATION_OR_REFUND_REQUEST")
            throw new AppError(ErrorCode.NOT_FOUND);
          const booking = r.bookingId
            ? await tx.booking.findUnique({ where: { id: r.bookingId }, include: { unit: true } })
            : null;
          const terms = booking
            ? await tx.extractedField.findMany({
                where: {
                  key: { in: ["cancellationClause", "refundClause", "forfeitureClause"] },
                  status: { in: ["CONFIRMED", "EDITED"] },
                  document: { OR: [{ bookingId: booking.id }, { dealId: booking.dealId }] },
                },
                take: 10,
              })
            : [];
          const payments = booking
            ? await tx.bookingPayment.findMany({
                where: { bookingId: booking.id },
                orderBy: { paidOn: "asc" },
              })
            : [];
          return {
            booking: booking
              ? {
                  id: booking.id,
                  status: booking.status,
                  bookedAt: booking.bookingDate.toISOString(),
                  unitLabel: booking.unit?.unitNumber ?? null,
                }
              : null,
            cancellationTerms: terms.map((t) => ({
              documentId: t.documentId,
              page: t.page,
              quote: t.quote,
            })),
            payments: payments.map((p) => ({
              amountMinor: p.amountMinor.toString(),
              currency: p.currency,
              paidOn: p.paidOn.toISOString().slice(0, 10),
              reference: p.reference,
            })),
          };
        });
      },
    );

    app.get(
      "/service/settings",
      {
        schema: {
          tags,
          summary: "Service desk settings",
          response: { 200: serviceDeskSettingsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.view");
        const s = await supportCall(() =>
          db.withMember(m, (tx) => serviceDeskSettings(tx, m.orgId)),
        );
        return {
          targets: {
            ...DEFAULT_SERVICE_TARGETS,
            ...((s.targets ?? {}) as Record<string, number>),
          },
          businessHours: s.businessHours as BusinessHours,
          holidays: s.holidays,
          blockHandoverOnSnags: s.blockHandoverOnSnags,
          serviceEmail: s.serviceEmail,
          referencePrefix: s.referencePrefix,
        };
      },
    );

    app.put(
      "/service/settings",
      {
        schema: {
          tags,
          summary: "Change service desk settings",
          body: serviceDeskSettingsSchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "service_desk.manage");
        await db.withMember(m, (tx) =>
          tx.serviceDeskSettings.update({
            where: { organizationId: m.orgId },
            data: {
              ...req.body,
              targets: req.body.targets as Prisma.InputJsonValue,
              businessHours: req.body.businessHours as Prisma.InputJsonValue,
            },
          }),
        );
        return { ok: true as const };
      },
    );
  };
