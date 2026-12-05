import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { CrmError, emitEvent, type EventActor, type TenantTx } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  activityBodySchema,
  activitySchema,
  AppError,
  assignBodySchema,
  dealBodySchema,
  dealBulkBodySchema,
  dealFiltersSchema,
  dealPatchSchema,
  dealSchema,
  ErrorCode,
  idParamsSchema,
  okSchema,
  pagedSchema,
  pageQuerySchema,
  savedViewBodySchema,
  savedViewSchema,
  siteVisitBodySchema,
  siteVisitSchema,
  siteVisitUpdateSchema,
  SITE_VISIT_STATUSES,
  taskBodySchema,
  taskSchema,
  todayIn,
  type CalendarDate,
} from "@eigen/shared";
import { actorOf, type MemberAuth, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import {
  assertActiveMember,
  assertNoAadhaar,
  bigIn,
  bigOut,
  dateIn,
  dateOut,
  found,
  isoOut,
  tags,
  userNames,
} from "./common.ts";
import { activityViews, canAssign, chooseOwner, partnerFirmOf } from "./contacts.ts";
import { unitLabel } from "./properties.ts";

export const dealInclude = {
  stage: true,
  unit: { include: { tower: { select: { name: true } } } },
  contacts: { include: { contact: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
} as const satisfies Prisma.DealInclude;
type DealRow = Prisma.DealGetPayload<{ include: typeof dealInclude }>;

async function dealViews(tx: TenantTx, rows: DealRow[]) {
  const names = await userNames(
    tx,
    rows.map((r) => r.ownerUserId),
  );
  const ids = rows.map((r) => r.id);
  const [holds, bookings] = await Promise.all([
    tx.hold.findMany({
      where: { dealId: { in: ids }, status: "ACTIVE" },
      select: { id: true, dealId: true },
    }),
    tx.booking.findMany({
      where: { dealId: { in: ids }, status: "ACTIVE" },
      select: { id: true, dealId: true },
    }),
  ]);
  return rows.map((d) => ({
    id: d.id,
    title: d.title,
    enquiryId: d.enquiryId,
    unitId: d.unitId,
    unitLabel: d.unit ? unitLabel(d.unit) : null,
    listingId: d.listingId,
    ownerUserId: d.ownerUserId,
    ownerName: d.ownerUserId ? (names.get(d.ownerUserId) ?? null) : null,
    channelPartnerFirmId: d.channelPartnerFirmId,
    stageId: d.stageId,
    stageType: d.stage.type,
    valueMinor: bigOut(d.valueMinor),
    expectedCloseDate: dateOut(d.expectedCloseDate),
    probability: d.probability,
    lostReason: d.lostReason,
    tags: d.tags,
    contacts: [...d.contacts]
      .sort((a, b) => Number(b.isMain) - Number(a.isMain))
      .map((c) => ({ id: c.contactId, name: c.contact.name, isMain: c.isMain })),
    activeHoldId: holds.find((h) => h.dealId === d.id)?.id ?? null,
    activeBookingId: bookings.find((b) => b.dealId === d.id)?.id ?? null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  }));
}

/** Moves a deal to another stage, with a timeline entry and an event. */
export async function moveDealStage(
  tx: TenantTx,
  orgId: string,
  deal: { id: string; stageId: string; contacts?: Array<{ contactId: string; isMain: boolean }> },
  stageId: string,
  actor: EventActor,
  lostReason?: string | null,
) {
  if (deal.stageId === stageId) return;
  const stage = found(await tx.pipelineStage.findUnique({ where: { id: stageId } }));
  if (!stage.isActive) throw new AppError(ErrorCode.VALIDATION_FAILED);
  if (stage.type === "LOST" && !lostReason?.trim()) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, {
      details: [{ path: "lostReason", message: "REQUIRED" }],
    });
  }
  await tx.deal.update({
    where: { id: deal.id },
    data: {
      stageId,
      probability: stage.probability,
      lostReason: stage.type === "LOST" ? lostReason : null,
    },
  });
  await tx.activity.create({
    data: {
      organizationId: orgId,
      type: "STAGE_CHANGE",
      dealId: deal.id,
      contactId: deal.contacts?.find((c) => c.isMain)?.contactId ?? null,
      body: stage.type === "LOST" ? (lostReason ?? null) : null,
      metadata: { from: deal.stageId, to: stageId },
      actorUserId: actor.userId ?? null,
    },
  });
  await emitEvent(tx, {
    type: "deal.stage_changed",
    organizationId: orgId,
    payload: { dealId: deal.id, fromStageId: deal.stageId, toStageId: stageId },
    actor,
  });
}

async function assignDeal(
  tx: TenantTx,
  m: MemberAuth,
  deal: { id: string; ownerUserId: string | null },
  to: string | null,
  reason: string,
) {
  if (to) await assertActiveMember(tx, to);
  if (deal.ownerUserId === to) return;
  await tx.deal.update({ where: { id: deal.id }, data: { ownerUserId: to } });
  await tx.activity.create({
    data: {
      organizationId: m.orgId,
      type: "ASSIGNMENT",
      dealId: deal.id,
      body: reason,
      metadata: { from: deal.ownerUserId, to },
      actorUserId: m.userId,
    },
  });
  await emitEvent(tx, {
    type: "deal.assigned",
    organizationId: m.orgId,
    payload: { dealId: deal.id, fromUserId: deal.ownerUserId, toUserId: to },
    actor: actorOf(m.auth),
  });
}

async function setDealContacts(tx: TenantTx, orgId: string, dealId: string, contactIds: string[]) {
  const unique = [...new Set(contactIds)];
  for (const c of unique) {
    const contact = found(await tx.contact.findUnique({ where: { id: c } }));
    if (contact.mergedIntoId) throw new CrmError("CONTACT_MERGED");
  }
  await tx.dealContact.deleteMany({ where: { dealId, contactId: { notIn: unique } } });
  for (const [i, contactId] of unique.entries()) {
    await tx.dealContact.upsert({
      where: { dealId_contactId: { dealId, contactId } },
      update: { isMain: i === 0 },
      create: { organizationId: orgId, dealId, contactId, isMain: i === 0 },
    });
  }
}

function dealWhere(f: z.infer<typeof dealFiltersSchema>): Prisma.DealWhereInput {
  return {
    stageId: f.stageId,
    ownerUserId: f.ownerUserId,
    channelPartnerFirmId: f.channelPartnerFirmId,
    ...(f.projectId ? { unit: { projectId: f.projectId } } : {}),
    ...(f.stageType ? { stage: { type: f.stageType } } : {}),
    ...(f.contactId ? { contacts: { some: { contactId: f.contactId } } } : {}),
    ...(f.tag ? { tags: { has: f.tag } } : {}),
    ...(f.q
      ? {
          OR: [
            { title: { contains: f.q, mode: "insensitive" } },
            { contacts: { some: { contact: { name: { contains: f.q, mode: "insensitive" } } } } },
          ],
        }
      : {}),
  };
}

function siteVisitView(v: Prisma.SiteVisitGetPayload<object>, contactName: string) {
  return {
    id: v.id,
    contactId: v.contactId,
    contactName,
    dealId: v.dealId,
    enquiryId: v.enquiryId,
    projectId: v.projectId,
    listingId: v.listingId,
    scheduledAt: v.scheduledAt.toISOString(),
    hostUserId: v.hostUserId,
    ownerUserId: v.ownerUserId,
    status: v.status,
    feedback: v.feedback,
    rescheduleCount: v.rescheduleCount,
  };
}

function taskView(t: Prisma.CrmTaskGetPayload<object>) {
  return {
    id: t.id,
    title: t.title,
    contactId: t.contactId,
    dealId: t.dealId,
    ownerUserId: t.ownerUserId,
    dueDate: dateOut(t.dueDate)!,
    priority: t.priority,
    status: t.status,
    doneAt: isoOut(t.doneAt),
  };
}

export const dealRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const load = async (tx: TenantTx, id: string) =>
      found(await tx.deal.findUnique({ where: { id }, include: dealInclude }));
    const one = async (tx: TenantTx, id: string) => (await dealViews(tx, [await load(tx, id)]))[0]!;

    // ---------------------------------------------------------------- deals

    app.get(
      "/crm/deals",
      {
        schema: {
          tags,
          summary: "Deals I can see (list or kanban; filter by stage, owner, project, partner)",
          querystring: dealFiltersSchema.extend(pageQuerySchema.shape).extend({
            limit: z.coerce.number().int().min(1).max(500).default(100),
          }),
          response: { 200: pagedSchema(dealSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        const where = dealWhere(req.query);
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.deal.findMany({
              where,
              include: dealInclude,
              orderBy: { updatedAt: "desc" },
              take: req.query.limit,
              skip: req.query.offset,
            }),
            tx.deal.count({ where }),
          ]);
          return { items: await dealViews(tx, rows), total };
        });
      },
    );

    app.post(
      "/crm/deals",
      {
        schema: {
          tags,
          summary: "Start a deal (main buyer first, then co-applicants)",
          body: dealBodySchema,
          response: { 201: dealSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.deals.edit");
        const b = req.body;
        assertNoAadhaar({ title: b.title, tags: b.tags });
        return reply.status(201).send(
          await db.withMember(m, async (tx) => {
            const enquiry = b.enquiryId
              ? found(await tx.enquiry.findUnique({ where: { id: b.enquiryId } }))
              : null;
            if (b.unitId) found(await tx.unit.findUnique({ where: { id: b.unitId } }));
            if (b.listingId) found(await tx.listing.findUnique({ where: { id: b.listingId } }));
            const stage = b.stageId
              ? found(await tx.pipelineStage.findUnique({ where: { id: b.stageId } }))
              : found(
                  await tx.pipelineStage.findFirst({
                    where: { type: "OPEN", isActive: true },
                    orderBy: { position: "asc" },
                  }),
                );
            if (stage.type !== "OPEN") throw new AppError(ErrorCode.VALIDATION_FAILED);
            const firm =
              (await partnerFirmOf(tx, m)) ??
              b.channelPartnerFirmId ??
              enquiry?.channelPartnerFirmId ??
              null;
            if (firm) found(await tx.channelPartnerFirm.findUnique({ where: { id: firm } }));
            const owner = await chooseOwner(
              tx,
              m,
              b.ownerUserId === undefined && enquiry?.ownerUserId && canAssign(m)
                ? enquiry.ownerUserId
                : b.ownerUserId,
              canAssign(m),
            );
            const d = await tx.deal.create({
              data: {
                organizationId: m.orgId,
                title: b.title,
                enquiryId: b.enquiryId,
                unitId: b.unitId,
                listingId: b.listingId,
                ownerUserId: owner,
                channelPartnerFirmId: firm,
                stageId: stage.id,
                probability: stage.probability,
                valueMinor: bigIn(b.valueMinor),
                expectedCloseDate: dateIn(b.expectedCloseDate),
                tags: b.tags,
              },
            });
            await setDealContacts(tx, m.orgId, d.id, b.contactIds);
            const registration =
              firm && enquiry
                ? await tx.leadRegistration.findFirst({
                    where: { enquiryId: enquiry.id, firmId: firm },
                  })
                : null;
            if (registration) {
              const ev = await tx.attributionEvidence.create({
                data: {
                  organizationId: m.orgId,
                  dealId: d.id,
                  firmId: firm!,
                  kind: "REGISTRATION",
                  details: {
                    registrationId: registration.id,
                    registeredAt: registration.registeredAt.toISOString(),
                    protectionEndsAt: registration.protectionEndsAt.toISOString(),
                  },
                  recordedByUserId: m.userId,
                },
              });
              await emitEvent(tx, {
                type: "attribution.recorded",
                organizationId: m.orgId,
                payload: { evidenceId: ev.id, dealId: d.id, firmId: firm!, kind: "REGISTRATION" },
                actor: actorOf(m.auth),
              });
            }
            await emitEvent(tx, {
              type: "deal.created",
              organizationId: m.orgId,
              payload: { dealId: d.id, stageId: stage.id },
              actor: actorOf(m.auth),
            });
            return one(tx, d.id);
          }),
        );
      },
    );

    app.get(
      "/crm/deals/:id",
      {
        schema: { tags, summary: "A deal", params: idParamsSchema, response: { 200: dealSchema } },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        return db.withMember(m, (tx) => one(tx, req.params.id));
      },
    );

    app.patch(
      "/crm/deals/:id",
      {
        schema: {
          tags,
          summary: "Change a deal (moving to a LOST stage needs a reason)",
          params: idParamsSchema,
          body: dealPatchSchema,
          response: { 200: dealSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.edit");
        const b = req.body;
        assertNoAadhaar({ title: b.title, lostReason: b.lostReason, tags: b.tags });
        return db.withMember(m, async (tx) => {
          const d = await load(tx, req.params.id);
          if (b.unitId) found(await tx.unit.findUnique({ where: { id: b.unitId } }));
          if (b.listingId) found(await tx.listing.findUnique({ where: { id: b.listingId } }));
          const data: Prisma.DealUncheckedUpdateManyInput = {};
          if (b.title !== undefined) data.title = b.title;
          if (b.unitId !== undefined) data.unitId = b.unitId;
          if (b.listingId !== undefined) data.listingId = b.listingId;
          if (b.valueMinor !== undefined) data.valueMinor = bigIn(b.valueMinor);
          if (b.expectedCloseDate !== undefined)
            data.expectedCloseDate = dateIn(b.expectedCloseDate);
          if (b.tags !== undefined) data.tags = b.tags;
          if (Object.keys(data).length) {
            const r = await tx.deal.updateMany({ where: { id: d.id }, data });
            if (r.count !== 1) throw new CrmError("NOT_FOUND");
          }
          if (b.contactIds) await setDealContacts(tx, m.orgId, d.id, b.contactIds);
          if (b.stageId) {
            await moveDealStage(tx, m.orgId, d, b.stageId, actorOf(m.auth), b.lostReason);
          }
          const changed = Object.keys(b).filter((k) => k !== "stageId" && k !== "lostReason");
          if (changed.length) {
            await emitEvent(tx, {
              type: "deal.updated",
              organizationId: m.orgId,
              payload: { dealId: d.id, changedFields: changed },
              actor: actorOf(m.auth),
            });
          }
          return one(tx, d.id);
        });
      },
    );

    app.post(
      "/crm/deals/:id/assign",
      {
        schema: {
          tags,
          summary: "Give a deal to another person (with a reason; audited)",
          params: idParamsSchema,
          body: assignBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.assign");
        assertNoAadhaar({ reason: req.body.reason });
        await db.withMember(m, async (tx) => {
          const d = found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          await assignDeal(tx, m, d, req.body.ownerUserId, req.body.reason);
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/crm/deals/bulk",
      {
        schema: {
          tags,
          summary: "Move, assign or tag many deals at once",
          body: dealBulkBodySchema,
          response: { 200: z.object({ updated: z.number().int() }) },
        },
      },
      async (req) => {
        const b = req.body;
        const m = requireMember(req, b.action === "ASSIGN" ? "crm.assign" : "crm.deals.edit");
        assertNoAadhaar({ reason: b.reason, tag: b.tag });
        if (b.action === "MOVE_STAGE" && !b.stageId)
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        if (b.action === "ASSIGN" && !b.ownerUserId)
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        if (b.action === "ADD_TAG" && !b.tag) throw new AppError(ErrorCode.VALIDATION_FAILED);
        return db.withMember(m, async (tx) => {
          const deals = await tx.deal.findMany({
            where: { id: { in: b.dealIds } },
            include: { contacts: true },
          });
          // Every id must be visible; otherwise nothing changes.
          if (deals.length !== new Set(b.dealIds).size) throw new AppError(ErrorCode.NOT_FOUND);
          for (const d of deals) {
            if (b.action === "MOVE_STAGE") {
              await moveDealStage(tx, m.orgId, d, b.stageId!, actorOf(m.auth), b.reason);
            } else if (b.action === "ASSIGN") {
              await assignDeal(tx, m, d, b.ownerUserId!, b.reason || "bulk");
            } else if (!d.tags.includes(b.tag!)) {
              await tx.deal.update({ where: { id: d.id }, data: { tags: [...d.tags, b.tag!] } });
              await emitEvent(tx, {
                type: "deal.updated",
                organizationId: m.orgId,
                payload: { dealId: d.id, changedFields: ["tags"] },
                actor: actorOf(m.auth),
              });
            }
          }
          return { updated: deals.length };
        });
      },
    );

    app.get(
      "/crm/deals/:id/timeline",
      {
        schema: {
          tags,
          summary: "Everything that happened on a deal, newest first",
          params: idParamsSchema,
          querystring: pageQuerySchema,
          response: { 200: z.array(activitySchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        return db.withMember(m, async (tx) => {
          const d = found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.activity.findMany({
            where: { dealId: d.id },
            orderBy: { occurredAt: "desc" },
            take: req.query.limit,
            skip: req.query.offset,
          });
          return activityViews(tx, rows);
        });
      },
    );

    // ---------------------------------------------------------------- saved views

    app.get(
      "/crm/saved-views",
      {
        schema: {
          tags,
          summary: "My saved filters",
          querystring: z.object({ entity: z.enum(["DEALS", "CONTACTS"]).optional() }),
          response: { 200: z.array(savedViewSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const rows = await db.withMember(m, (tx) =>
          tx.savedView.findMany({
            where: { userId: m.userId, entity: req.query.entity },
            orderBy: { name: "asc" },
          }),
        );
        return rows.map((v) => ({
          id: v.id,
          entity: v.entity as "DEALS" | "CONTACTS",
          name: v.name,
          filters: (v.filters ?? {}) as Record<string, unknown>,
        }));
      },
    );

    app.post(
      "/crm/saved-views",
      {
        schema: {
          tags,
          summary: "Save a filter",
          body: savedViewBodySchema,
          response: { 201: savedViewSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.contacts.view");
        const v = await db.withMember(m, (tx) =>
          tx.savedView.create({
            data: {
              organizationId: m.orgId,
              userId: m.userId,
              entity: req.body.entity,
              name: req.body.name,
              filters: req.body.filters as Prisma.InputJsonValue,
            },
          }),
        );
        return reply.status(201).send({ id: v.id, ...req.body });
      },
    );

    app.delete(
      "/crm/saved-views/:id",
      {
        schema: {
          tags,
          summary: "Delete a saved filter",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const r = await db.withMember(m, (tx) =>
          tx.savedView.deleteMany({ where: { id: req.params.id, userId: m.userId } }),
        );
        if (r.count !== 1) throw new AppError(ErrorCode.NOT_FOUND);
        return { ok: true as const };
      },
    );

    // ---------------------------------------------------------------- activities

    app.post(
      "/crm/activities",
      {
        schema: {
          tags,
          summary: "Log a note or a call on a contact, enquiry or deal",
          body: activityBodySchema,
          response: { 201: activitySchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.contacts.edit");
        const b = req.body;
        assertNoAadhaar({ body: b.body });
        if (!b.contactId && !b.dealId && !b.enquiryId)
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        const rows = await db.withMember(m, async (tx) => {
          if (b.contactId) found(await tx.contact.findUnique({ where: { id: b.contactId } }));
          if (b.dealId) found(await tx.deal.findUnique({ where: { id: b.dealId } }));
          if (b.enquiryId) found(await tx.enquiry.findUnique({ where: { id: b.enquiryId } }));
          const a = await tx.activity.create({
            data: {
              ...b,
              organizationId: m.orgId,
              actorUserId: m.userId,
              channel: b.type === "CALL_LOG" ? "CALL" : null,
            },
          });
          await emitEvent(tx, {
            type: "activity.logged",
            organizationId: m.orgId,
            payload: { activityId: a.id, type: a.type },
            actor: actorOf(m.auth),
          });
          return activityViews(tx, [a]);
        });
        return reply.status(201).send(rows[0]!);
      },
    );

    // ---------------------------------------------------------------- tasks

    app.get(
      "/crm/tasks",
      {
        schema: {
          tags,
          summary: "Tasks (default: my open tasks due today or earlier)",
          querystring: z.object({
            scope: z.enum(["MY_TODAY", "MY_OPEN", "ALL_OPEN"]).default("MY_TODAY"),
            dealId: z.uuid().optional(),
            contactId: z.uuid().optional(),
          }),
          response: { 200: z.array(taskSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const today = dateIn(todayIn())!;
        const q = req.query;
        const where: Prisma.CrmTaskWhereInput = {
          status: "OPEN",
          dealId: q.dealId,
          contactId: q.contactId,
          ...(q.scope !== "ALL_OPEN" ? { ownerUserId: m.userId } : {}),
          ...(q.scope === "MY_TODAY" ? { dueDate: { lte: today } } : {}),
        };
        const rows = await db.withMember(m, (tx) =>
          tx.crmTask.findMany({
            where,
            orderBy: [{ dueDate: "asc" }, { priority: "desc" }],
            take: 500,
          }),
        );
        return rows.map(taskView);
      },
    );

    app.post(
      "/crm/tasks",
      {
        schema: {
          tags,
          summary: "Add a task",
          body: taskBodySchema,
          response: { 201: taskSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.contacts.edit");
        const b = req.body;
        assertNoAadhaar({ title: b.title });
        const t = await db.withMember(m, async (tx) => {
          if (b.contactId) found(await tx.contact.findUnique({ where: { id: b.contactId } }));
          if (b.dealId) found(await tx.deal.findUnique({ where: { id: b.dealId } }));
          const owner = b.ownerUserId ?? m.userId;
          if (owner !== m.userId && !canAssign(m)) throw new AppError(ErrorCode.FORBIDDEN);
          await assertActiveMember(tx, owner);
          const t = await tx.crmTask.create({
            data: {
              organizationId: m.orgId,
              title: b.title,
              contactId: b.contactId,
              dealId: b.dealId,
              ownerUserId: owner,
              dueDate: dateIn(b.dueDate as CalendarDate)!,
              priority: b.priority,
              createdByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "task.created",
            organizationId: m.orgId,
            payload: { taskId: t.id },
            actor: actorOf(m.auth),
          });
          return t;
        });
        return reply.status(201).send(taskView(t));
      },
    );

    app.post(
      "/crm/tasks/:id/done",
      {
        schema: {
          tags,
          summary: "Mark a task done",
          params: idParamsSchema,
          response: { 200: taskSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.edit");
        const t = await db.withMember(m, async (tx) => {
          const t = found(await tx.crmTask.findUnique({ where: { id: req.params.id } }));
          if (t.status === "DONE") return t;
          const after = await tx.crmTask.update({
            where: { id: t.id },
            data: { status: "DONE", doneAt: new Date() },
          });
          await tx.activity.create({
            data: {
              organizationId: m.orgId,
              type: "TASK",
              contactId: t.contactId,
              dealId: t.dealId,
              body: t.title,
              metadata: { taskId: t.id, action: "done" },
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "task.completed",
            organizationId: m.orgId,
            payload: { taskId: t.id },
            actor: actorOf(m.auth),
          });
          return after;
        });
        return taskView(t);
      },
    );

    // ---------------------------------------------------------------- site visits

    app.get(
      "/crm/site-visits",
      {
        schema: {
          tags,
          summary: "Site visits in a time range (default: next 30 days)",
          querystring: z.object({
            from: z.iso.datetime({ offset: true }).optional(),
            to: z.iso.datetime({ offset: true }).optional(),
            status: z.enum(SITE_VISIT_STATUSES).optional(),
            dealId: z.uuid().optional(),
            contactId: z.uuid().optional(),
          }),
          response: { 200: z.array(siteVisitSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const q = req.query;
        const from = q.from ? new Date(q.from) : new Date(Date.now() - 86_400_000);
        const to = q.to ? new Date(q.to) : new Date(Date.now() + 30 * 86_400_000);
        return db.withMember(m, async (tx) => {
          const rows = await tx.siteVisit.findMany({
            where: {
              scheduledAt: q.dealId || q.contactId ? undefined : { gte: from, lte: to },
              status: q.status,
              dealId: q.dealId,
              contactId: q.contactId,
            },
            orderBy: { scheduledAt: "asc" },
            take: 500,
          });
          const contacts = await tx.contact.findMany({
            where: { id: { in: rows.map((r) => r.contactId) } },
            select: { id: true, name: true },
          });
          const names = new Map(contacts.map((c) => [c.id, c.name]));
          return rows.map((v) => siteVisitView(v, names.get(v.contactId) ?? ""));
        });
      },
    );

    app.post(
      "/crm/site-visits",
      {
        schema: {
          tags,
          summary: "Schedule a site visit",
          body: siteVisitBodySchema,
          response: { 201: siteVisitSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.contacts.edit");
        const b = req.body;
        const v = await db.withMember(m, async (tx) => {
          const contact = found(await tx.contact.findUnique({ where: { id: b.contactId } }));
          if (contact.mergedIntoId) throw new CrmError("CONTACT_MERGED");
          if (b.dealId) found(await tx.deal.findUnique({ where: { id: b.dealId } }));
          if (b.enquiryId) found(await tx.enquiry.findUnique({ where: { id: b.enquiryId } }));
          if (b.projectId) found(await tx.project.findUnique({ where: { id: b.projectId } }));
          if (b.listingId) found(await tx.listing.findUnique({ where: { id: b.listingId } }));
          if (b.hostUserId) await assertActiveMember(tx, b.hostUserId);
          const firm = await partnerFirmOf(tx, m);
          const v = await tx.siteVisit.create({
            data: {
              organizationId: m.orgId,
              contactId: contact.id,
              dealId: b.dealId,
              enquiryId: b.enquiryId,
              projectId: b.projectId,
              listingId: b.listingId,
              scheduledAt: new Date(b.scheduledAt),
              hostUserId: b.hostUserId,
              ownerUserId: m.role === "CHANNEL_PARTNER" ? null : m.userId,
              channelPartnerFirmId: firm,
            },
          });
          await tx.activity.create({
            data: {
              organizationId: m.orgId,
              type: "SITE_VISIT",
              contactId: contact.id,
              dealId: b.dealId,
              enquiryId: b.enquiryId,
              metadata: { siteVisitId: v.id, action: "scheduled", at: v.scheduledAt.toISOString() },
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "site_visit.scheduled",
            organizationId: m.orgId,
            payload: { siteVisitId: v.id, scheduledAt: v.scheduledAt.toISOString() },
            actor: actorOf(m.auth),
          });
          return siteVisitView(v, contact.name);
        });
        return reply.status(201).send(v);
      },
    );

    app.post(
      "/crm/site-visits/:id",
      {
        schema: {
          tags,
          summary: "Reschedule a visit, or mark it done, no-show or cancelled (with feedback)",
          params: idParamsSchema,
          body: siteVisitUpdateSchema,
          response: { 200: siteVisitSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.edit");
        const b = req.body;
        if (b.action !== "RESCHEDULE") assertNoAadhaar({ feedback: b.feedback });
        return db.withMember(m, async (tx) => {
          const v = found(await tx.siteVisit.findUnique({ where: { id: req.params.id } }));
          if (v.status !== "SCHEDULED") throw new AppError(ErrorCode.CONFLICT);
          let after;
          if (b.action === "RESCHEDULE") {
            after = await tx.siteVisit.update({
              where: { id: v.id },
              data: {
                scheduledAt: new Date(b.scheduledAt),
                rescheduleCount: { increment: 1 },
                reminderSentAt: null,
              },
            });
            await emitEvent(tx, {
              type: "site_visit.rescheduled",
              organizationId: m.orgId,
              payload: { siteVisitId: v.id, scheduledAt: after.scheduledAt.toISOString() },
              actor: actorOf(m.auth),
            });
          } else {
            const status =
              b.action === "DONE" ? "DONE" : b.action === "NO_SHOW" ? "NO_SHOW" : "CANCELLED";
            after = await tx.siteVisit.update({
              where: { id: v.id },
              data: {
                status,
                feedback: b.feedback,
                ...(status === "DONE"
                  ? { confirmedByUserId: m.userId, confirmedAt: new Date() }
                  : {}),
              },
            });
            await emitEvent(tx, {
              type: "site_visit.completed",
              organizationId: m.orgId,
              payload: { siteVisitId: v.id, status },
              actor: actorOf(m.auth),
            });
            // A partner-sourced visit that happened is attribution evidence for the deal.
            if (status === "DONE" && v.channelPartnerFirmId && v.dealId) {
              const ev = await tx.attributionEvidence.create({
                data: {
                  organizationId: m.orgId,
                  dealId: v.dealId,
                  firmId: v.channelPartnerFirmId,
                  kind: "SITE_VISIT_CONFIRMED",
                  details: { siteVisitId: v.id, visitedAt: v.scheduledAt.toISOString() },
                  recordedByUserId: m.userId,
                },
              });
              await emitEvent(tx, {
                type: "attribution.recorded",
                organizationId: m.orgId,
                payload: {
                  evidenceId: ev.id,
                  dealId: v.dealId,
                  firmId: v.channelPartnerFirmId,
                  kind: ev.kind,
                },
                actor: actorOf(m.auth),
              });
            }
          }
          await tx.activity.create({
            data: {
              organizationId: m.orgId,
              type: "SITE_VISIT",
              contactId: v.contactId,
              dealId: v.dealId,
              enquiryId: v.enquiryId,
              body: b.action === "RESCHEDULE" ? null : b.feedback,
              metadata: { siteVisitId: v.id, action: b.action.toLowerCase() },
              actorUserId: m.userId,
            },
          });
          const contact = await tx.contact.findUnique({
            where: { id: v.contactId },
            select: { name: true },
          });
          return siteVisitView(after, contact?.name ?? "");
        });
      },
    );
  };
