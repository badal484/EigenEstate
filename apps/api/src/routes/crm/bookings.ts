import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { CrmError, emitEvent, lockUnit, setUnitStatus, type TenantTx } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  bookingBodySchema,
  bookingCancelBodySchema,
  bookingSchema,
  buildPaymentSchedule,
  type CalendarDate,
  costSheetToJson,
  ErrorCode,
  holdBodySchema,
  holdSchema,
  idParamsSchema,
  pagedSchema,
  pageQuerySchema,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertNoAadhaar, bigOut, dateIn, dateOut, found, isoOut, tags } from "./common.ts";
import { moveDealStage } from "./deals.ts";
import { paymentPlanView, unitCostSheet, unitLabel } from "./properties.ts";

type HoldRow = Prisma.HoldGetPayload<object>;
const holdView = (h: HoldRow) => ({
  id: h.id,
  unitId: h.unitId,
  dealId: h.dealId,
  status: h.status,
  expiresAt: h.expiresAt.toISOString(),
  createdByUserId: h.createdByUserId,
  endedAt: isoOut(h.endedAt),
});

const bookingInclude = { unit: { include: { tower: { select: { name: true } } } } } as const;
type BookingRow = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;
type ScheduleRow = z.infer<typeof bookingSchema>["paymentSchedule"][number];
function normalizeSchedule(raw: unknown): ScheduleRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const r = (item ?? {}) as Record<string, unknown>;
    const name =
      typeof r.name === "string"
        ? { en: r.name }
        : ((r.name as Record<string, string> | undefined) ?? { en: `Milestone ${idx + 1}` });
    return {
      position: typeof r.position === "number" ? r.position : idx,
      name,
      percentBps: typeof r.percentBps === "number" ? r.percentBps : 0,
      amountMinor: String(r.amountMinor ?? "0"),
      dueRule: (typeof r.dueRule === "string" ? r.dueRule : "FIXED_DATE") as ScheduleRow["dueRule"],
      dueDate: typeof r.dueDate === "string" ? r.dueDate : null,
      stageName: typeof r.stageName === "string" ? r.stageName : null,
    };
  });
}

function bookingView(b: BookingRow) {
  return {
    id: b.id,
    reference: b.reference,
    unitId: b.unitId,
    unitLabel: unitLabel(b.unit),
    dealId: b.dealId,
    status: b.status,
    bookingDate: dateOut(b.bookingDate)!,
    bookingAmountMinor: b.bookingAmountMinor.toString(),
    costSheet: b.costSheet as z.infer<typeof bookingSchema>["costSheet"],
    paymentSchedule: normalizeSchedule(b.paymentSchedule),
    paymentPlanId: b.paymentPlanId,
    applicantContactIds: b.applicantContactIds,
    channelPartnerFirmId: b.channelPartnerFirmId,
    cancelReason: b.cancelReason,
    refundMinor: bigOut(b.refundMinor),
    cancelledOn: dateOut(b.cancelledOn),
    createdAt: b.createdAt.toISOString(),
  };
}

/** True when the error is the "one active booking per unit" or "one active hold" rule. */
function isOneActiveViolation(error: unknown, index: string) {
  const e = error as { code?: string; message?: string; meta?: { target?: unknown } };
  return (
    (e?.code === "P2002" && JSON.stringify(e.meta ?? {}).includes(index)) ||
    (typeof e?.message === "string" && e.message.includes(index))
  );
}

export const bookingRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    // ---------------------------------------------------------------- holds

    app.get(
      "/crm/holds",
      {
        schema: {
          tags,
          summary: "Holds (default: active)",
          querystring: z.object({
            unitId: z.uuid().optional(),
            dealId: z.uuid().optional(),
            all: z.coerce.boolean().default(false),
          }),
          response: { 200: z.array(holdSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        const rows = await db.withMember(m, (tx) =>
          tx.hold.findMany({
            where: {
              unitId: req.query.unitId,
              dealId: req.query.dealId,
              ...(req.query.all ? {} : { status: "ACTIVE" }),
            },
            orderBy: { createdAt: "desc" },
            take: 500,
          }),
        );
        return rows.map(holdView);
      },
    );

    app.post(
      "/crm/holds",
      {
        schema: {
          tags,
          summary: "Hold an available unit for a while (default from settings, 48 hours)",
          body: holdBodySchema,
          response: { 201: holdSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "units.hold");
        const b = req.body;
        try {
          const h = await db.withMember(m, async (tx) => {
            if (b.dealId) found(await tx.deal.findUnique({ where: { id: b.dealId } }));
            found(await tx.unit.findUnique({ where: { id: b.unitId } }));
            const settings = await tx.crmSettings.findFirst();
            const hours = b.hours ?? settings?.holdHours ?? 48;
            await setUnitStatus(
              tx,
              m.orgId,
              b.unitId,
              "AVAILABLE",
              "ON_HOLD",
              "HOLD",
              actorOf(m.auth),
            );
            const h = await tx.hold.create({
              data: {
                organizationId: m.orgId,
                unitId: b.unitId,
                dealId: b.dealId,
                expiresAt: new Date(Date.now() + hours * 3_600_000),
                createdByUserId: m.userId,
              },
            });
            if (b.dealId) {
              await tx.activity.create({
                data: {
                  organizationId: m.orgId,
                  type: "SYSTEM",
                  dealId: b.dealId,
                  metadata: { action: "hold_created", holdId: h.id, unitId: b.unitId },
                  actorUserId: m.userId,
                },
              });
            }
            await emitEvent(tx, {
              type: "hold.created",
              organizationId: m.orgId,
              payload: {
                holdId: h.id,
                unitId: h.unitId,
                dealId: h.dealId,
                expiresAt: h.expiresAt.toISOString(),
              },
              actor: actorOf(m.auth),
            });
            return h;
          });
          return reply.status(201).send(holdView(h));
        } catch (error) {
          if (isOneActiveViolation(error, "holds_one_active_per_unit")) {
            throw new CrmError("UNIT_NOT_AVAILABLE");
          }
          throw error;
        }
      },
    );

    app.post(
      "/crm/holds/:id/release",
      {
        schema: {
          tags,
          summary: "Release a hold early (the unit becomes available again)",
          params: idParamsSchema,
          response: { 200: holdSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "units.hold");
        const h = await db.withMember(m, async (tx) => {
          const hold = found(await tx.hold.findUnique({ where: { id: req.params.id } }));
          if (hold.status !== "ACTIVE") throw new AppError(ErrorCode.CONFLICT);
          await lockUnit(tx, hold.unitId);
          const ended = await tx.hold.updateMany({
            where: { id: hold.id, status: "ACTIVE" },
            data: { status: "RELEASED", endedAt: new Date() },
          });
          if (ended.count !== 1) throw new AppError(ErrorCode.CONFLICT);
          await setUnitStatus(
            tx,
            m.orgId,
            hold.unitId,
            "ON_HOLD",
            "AVAILABLE",
            "HOLD_RELEASED",
            actorOf(m.auth),
          );
          await emitEvent(tx, {
            type: "hold.released",
            organizationId: m.orgId,
            payload: { holdId: hold.id, unitId: hold.unitId },
            actor: actorOf(m.auth),
          });
          return tx.hold.findUniqueOrThrow({ where: { id: hold.id } });
        });
        return holdView(h);
      },
    );

    // ---------------------------------------------------------------- bookings

    app.get(
      "/crm/bookings",
      {
        schema: {
          tags,
          summary: "Bookings I can see",
          querystring: pageQuerySchema.extend({
            dealId: z.uuid().optional(),
            unitId: z.uuid().optional(),
            status: z.enum(["ACTIVE", "CANCELLED"]).optional(),
          }),
          response: { 200: pagedSchema(bookingSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        const q = req.query;
        const where = { dealId: q.dealId, unitId: q.unitId, status: q.status };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.booking.findMany({
              where,
              include: bookingInclude,
              orderBy: { createdAt: "desc" },
              take: q.limit,
              skip: q.offset,
            }),
            tx.booking.count({ where }),
          ]);
          return { items: rows.map(bookingView), total };
        });
      },
    );

    app.get(
      "/crm/bookings/:id",
      {
        schema: {
          tags,
          summary: "A booking",
          params: idParamsSchema,
          response: { 200: bookingSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        const b = await db.withMember(m, (tx) =>
          tx.booking.findUnique({ where: { id: req.params.id }, include: bookingInclude }),
        );
        return bookingView(found(b));
      },
    );

    app.post(
      "/crm/bookings",
      {
        schema: {
          tags,
          summary:
            "Book a unit for a deal: the cost sheet and payment schedule are frozen; a unit can only be booked once",
          body: bookingBodySchema,
          response: { 201: bookingSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "bookings.create");
        const b = req.body;
        try {
          const booking = await db.withMember(m, async (tx) => createBooking(tx, m, b));
          return reply.status(201).send(bookingView(booking));
        } catch (error) {
          if (isOneActiveViolation(error, "bookings_one_active_per_unit")) {
            throw new CrmError("UNIT_ALREADY_BOOKED");
          }
          throw error;
        }
      },
    );

    async function createBooking(
      tx: TenantTx,
      m: ReturnType<typeof requireMember>,
      b: z.infer<typeof bookingBodySchema>,
    ) {
      const deal = found(
        await tx.deal.findUnique({ where: { id: b.dealId }, include: { contacts: true } }),
      );
      const unitId = b.unitId ?? deal.unitId;
      if (!unitId) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, {
          details: [{ path: "unitId", message: "REQUIRED" }],
        });
      }
      found(await tx.unit.findUnique({ where: { id: unitId } }));
      // Row lock: parallel bookings of the same unit wait here, then see the new status.
      const locked = await lockUnit(tx, unitId);
      if (locked.status === "BOOKED" || locked.status === "SOLD")
        throw new CrmError("UNIT_ALREADY_BOOKED");
      const hold = await tx.hold.findFirst({ where: { unitId, status: "ACTIVE" } });
      if (locked.status === "ON_HOLD" && (!hold || hold.dealId !== deal.id)) {
        throw new CrmError("UNIT_NOT_AVAILABLE");
      }
      if (locked.status === "NOT_FOR_SALE") throw new CrmError("UNIT_NOT_AVAILABLE");
      const unit = await tx.unit.findUniqueOrThrow({ where: { id: unitId } });
      const { sheet } = await unitCostSheet(tx, unit);
      let schedule: unknown[] = [];
      if (b.paymentPlanId) {
        const plan = found(
          await tx.paymentPlan.findUnique({
            where: { id: b.paymentPlanId },
            include: { milestones: true },
          }),
        );
        if (plan.projectId !== unit.projectId) throw new AppError(ErrorCode.NOT_FOUND);
        const view = paymentPlanView(plan);
        schedule = buildPaymentSchedule(
          view.milestones.map((x) => ({ ...x, dueDate: x.dueDate as CalendarDate | null })),
          sheet.totalMinor,
          b.bookingDate as CalendarDate,
        ).map((i) => ({ ...i, amountMinor: i.amountMinor.toString() }));
      }
      const settings = await tx.crmSettings.update({
        where: { organizationId: m.orgId },
        data: { bookingCounter: { increment: 1 } },
      });
      const reference = `BK-${String(settings.bookingCounter).padStart(4, "0")}`;
      const applicants = [...deal.contacts]
        .sort((a, c) => Number(c.isMain) - Number(a.isMain))
        .map((c) => c.contactId);
      const booking = await tx.booking.create({
        data: {
          organizationId: m.orgId,
          reference,
          unitId,
          dealId: deal.id,
          bookingDate: dateIn(b.bookingDate)!,
          bookingAmountMinor: BigInt(b.bookingAmountMinor),
          costSheet: costSheetToJson(sheet) as Prisma.InputJsonValue,
          paymentSchedule: schedule as Prisma.InputJsonValue,
          paymentPlanId: b.paymentPlanId,
          applicantContactIds: applicants,
          channelPartnerFirmId: deal.channelPartnerFirmId,
          createdByUserId: m.userId,
        },
        include: bookingInclude,
      });
      if (hold) {
        await tx.hold.update({
          where: { id: hold.id },
          data: { status: "CONVERTED", endedAt: new Date() },
        });
      }
      await setUnitStatus(
        tx,
        m.orgId,
        unitId,
        ["AVAILABLE", "ON_HOLD"],
        "BOOKED",
        "BOOKING",
        actorOf(m.auth),
      );
      if (deal.unitId !== unitId)
        await tx.deal.update({ where: { id: deal.id }, data: { unitId } });
      const bookedStage = await tx.pipelineStage.findFirst({
        where: { key: "BOOKED", isActive: true },
      });
      if (bookedStage) await moveDealStage(tx, m.orgId, deal, bookedStage.id, actorOf(m.auth));
      if (deal.channelPartnerFirmId) {
        const ev = await tx.attributionEvidence.create({
          data: {
            organizationId: m.orgId,
            dealId: deal.id,
            firmId: deal.channelPartnerFirmId,
            kind: "BOOKING",
            details: { bookingId: booking.id, reference },
            recordedByUserId: m.userId,
          },
        });
        await emitEvent(tx, {
          type: "attribution.recorded",
          organizationId: m.orgId,
          payload: {
            evidenceId: ev.id,
            dealId: deal.id,
            firmId: deal.channelPartnerFirmId,
            kind: "BOOKING",
          },
          actor: actorOf(m.auth),
        });
      }
      await tx.activity.create({
        data: {
          organizationId: m.orgId,
          type: "SYSTEM",
          dealId: deal.id,
          contactId: applicants[0] ?? null,
          metadata: { action: "booked", bookingId: booking.id, reference, unitId },
          actorUserId: m.userId,
        },
      });
      await emitEvent(tx, {
        type: "booking.created",
        organizationId: m.orgId,
        payload: { bookingId: booking.id, unitId, dealId: deal.id, reference },
        actor: actorOf(m.auth),
      });
      return booking;
    }

    app.post(
      "/crm/bookings/:id/cancel",
      {
        schema: {
          tags,
          summary: "Cancel a booking with reason, refund and date; the unit is freed",
          params: idParamsSchema,
          body: bookingCancelBodySchema,
          response: { 200: bookingSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "bookings.cancel");
        const b = req.body;
        assertNoAadhaar({ reason: b.reason });
        const booking = await db.withMember(m, async (tx) => {
          const bk = found(await tx.booking.findUnique({ where: { id: req.params.id } }));
          await lockUnit(tx, bk.unitId);
          const r = await tx.booking.updateMany({
            where: { id: bk.id, status: "ACTIVE" },
            data: {
              status: "CANCELLED",
              cancelReason: b.reason,
              refundMinor: BigInt(b.refundMinor),
              cancelledOn: dateIn(b.cancelledOn),
              cancelledByUserId: m.userId,
            },
          });
          if (r.count !== 1) throw new AppError(ErrorCode.CONFLICT);
          await setUnitStatus(
            tx,
            m.orgId,
            bk.unitId,
            "BOOKED",
            b.unitStatusAfter,
            "CANCELLATION",
            actorOf(m.auth),
          );
          await tx.activity.create({
            data: {
              organizationId: m.orgId,
              type: "SYSTEM",
              dealId: bk.dealId,
              body: b.reason,
              metadata: {
                action: "booking_cancelled",
                bookingId: bk.id,
                refundMinor: b.refundMinor,
              },
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "booking.cancelled",
            organizationId: m.orgId,
            payload: { bookingId: bk.id, unitId: bk.unitId, unitStatusAfter: b.unitStatusAfter },
            actor: actorOf(m.auth),
          });
          return tx.booking.findUniqueOrThrow({ where: { id: bk.id }, include: bookingInclude });
        });
        return bookingView(booking);
      },
    );
  };
