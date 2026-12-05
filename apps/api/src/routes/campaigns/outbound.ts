import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emergencyStopOn, emitEvent, outboundSettings, type TenantTx } from "@eigen/db";
import {
  AppError,
  bookingPaymentBodySchema,
  bookingPaymentSchema,
  calendarDateFromDb,
  calendarDateToDb,
  type CalendarDate,
  ErrorCode,
  holidaySchema,
  idParamsSchema,
  LEGAL_CALL_WINDOW,
  outboundSettingsSchema,
} from "@eigen/shared";
import { actorOf, requireMember, requirePlatformAdmin } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found, userNames } from "../crm/common.ts";
import { tags } from "./audiences.ts";

const settingsView = outboundSettingsSchema.extend({
  stopAll: z.boolean(),
  stopAllChangedAt: z.string().nullable(),
  emergencyStop: z.boolean(),
  legalWindow: z.object({ startMinute: z.number(), endMinute: z.number() }),
  holidays: z.array(holidaySchema),
});

async function view(tx: TenantTx, orgId: string) {
  const s = await outboundSettings(tx, orgId);
  const holidays = await tx.companyHoliday.findMany({ orderBy: { date: "asc" } });
  return {
    callStartMinute: s.callStartMinute,
    callEndMinute: s.callEndMinute,
    callDays: s.callDays,
    maxConcurrentCalls: s.maxConcurrentCalls,
    maxConcurrentPerNumber: s.maxConcurrentPerNumber,
    callsPerMinutePerNumber: s.callsPerMinutePerNumber,
    dailyCapPerNumber: s.dailyCapPerNumber,
    retryGapMinutes: s.retryGapMinutes,
    maxCallAttempts: s.maxCallAttempts,
    maxJourneysPerContact: s.maxJourneysPerContact,
    recentContactDays: s.recentContactDays,
    excludedDealStageIds: s.excludedDealStageIds,
    pauseOptOutBp: s.pauseOptOutBp,
    pauseFailureBp: s.pauseFailureBp,
    pauseMinSends: s.pauseMinSends,
    attributionReplyDays: s.attributionReplyDays,
    attributionBookingDays: s.attributionBookingDays,
    stopAll: s.stopAll,
    stopAllChangedAt: s.stopAllChangedAt?.toISOString() ?? null,
    emergencyStop: await emergencyStopOn(tx),
    legalWindow: {
      startMinute: LEGAL_CALL_WINDOW.startMinute,
      endMinute: LEGAL_CALL_WINDOW.endMinute,
    },
    holidays: holidays.map((h) => ({ date: calendarDateFromDb(h.date), name: h.name })),
  };
}

export const outboundRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/outbound/settings",
      {
        schema: {
          tags,
          summary: "Calling window, holidays, limits, auto-pause and the stop switches",
          response: { 200: settingsView },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, (tx) => view(tx, m.orgId));
      },
    );

    app.put(
      "/outbound/settings",
      {
        schema: {
          tags,
          summary:
            "Change the outbound settings. The calling window can only be narrower than the law (09:00 to 21:00 India time).",
          body: outboundSettingsSchema,
          response: { 200: settingsView },
        },
      },
      async (req) => {
        const m = requireMember(req, "outbound.settings");
        const b = req.body;
        if (
          b.callStartMinute >= b.callEndMinute ||
          b.callStartMinute < LEGAL_CALL_WINDOW.startMinute ||
          b.callEndMinute > LEGAL_CALL_WINDOW.endMinute
        ) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "callStartMinute", message: "OUTSIDE_LEGAL_WINDOW" }],
          });
        }
        return db.withMember(m, async (tx) => {
          await outboundSettings(tx, m.orgId);
          if (b.excludedDealStageIds.length) {
            const n = await tx.pipelineStage.count({
              where: { id: { in: b.excludedDealStageIds } },
            });
            if (n !== new Set(b.excludedDealStageIds).size) throw new AppError(ErrorCode.NOT_FOUND);
          }
          await tx.outboundSettings.update({
            where: { organizationId: m.orgId },
            data: { ...b, callDays: [...new Set(b.callDays)].sort() },
          });
          await emitEvent(tx, {
            type: "outbound.settings_updated",
            organizationId: m.orgId,
            payload: {},
            actor: actorOf(m.auth),
          });
          return view(tx, m.orgId);
        });
      },
    );

    app.put(
      "/outbound/holidays",
      {
        schema: {
          tags,
          summary: "Company holidays (no automated calls or campaign messages on these days)",
          body: z.object({ holidays: z.array(holidaySchema).max(60) }),
          response: { 200: settingsView },
        },
      },
      async (req) => {
        const m = requireMember(req, "outbound.settings");
        return db.withMember(m, async (tx) => {
          await tx.companyHoliday.deleteMany({});
          const unique = new Map(req.body.holidays.map((h) => [h.date, h.name]));
          await tx.companyHoliday.createMany({
            data: [...unique].map(([date, name]) => ({
              organizationId: m.orgId,
              date: calendarDateToDb(date as CalendarDate),
              name,
            })),
          });
          await emitEvent(tx, {
            type: "outbound.settings_updated",
            organizationId: m.orgId,
            payload: {},
            actor: actorOf(m.auth),
          });
          return view(tx, m.orgId);
        });
      },
    );

    app.post(
      "/outbound/stop-all",
      {
        schema: {
          tags,
          summary:
            "Company switch: stop ALL automated outbound (campaigns, journeys, AI calls) at once, or allow it again. Recorded.",
          body: z.object({ stopAll: z.boolean() }),
          response: { 200: settingsView },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const s = await outboundSettings(tx, m.orgId);
          if (s.stopAll !== req.body.stopAll) {
            await tx.outboundSettings.update({
              where: { organizationId: m.orgId },
              data: {
                stopAll: req.body.stopAll,
                stopAllChangedAt: new Date(),
                stopAllChangedByUserId: m.userId,
              },
            });
            await emitEvent(tx, {
              type: "outbound.stop_all_changed",
              organizationId: m.orgId,
              payload: { stopAll: req.body.stopAll },
              actor: actorOf(m.auth),
            });
          }
          return view(tx, m.orgId);
        });
      },
    );

    // ---------------------------------------------------------- platform emergency stop

    const emergencyView = z.object({
      emergencyStop: z.boolean(),
      reason: z.string().nullable(),
      changedAt: z.string().nullable(),
    });

    app.get(
      "/platform/outbound-stop",
      {
        schema: {
          tags: ["platform"],
          summary: "Platform emergency stop of all automated outbound (staff only)",
          response: { 200: emergencyView },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const row = await db.withUser(auth.user.id, (tx) =>
          tx.platformControl.findUnique({ where: { id: 1 } }),
        );
        return {
          emergencyStop: row?.emergencyStop ?? true,
          reason: row?.reason ?? null,
          changedAt: row?.changedAt?.toISOString() ?? null,
        };
      },
    );

    app.post(
      "/platform/outbound-stop",
      {
        schema: {
          tags: ["platform"],
          summary:
            "Turn the platform emergency stop on or off for every company (staff only, recorded)",
          body: z.object({ emergencyStop: z.boolean(), reason: z.string().trim().min(5).max(300) }),
          response: { 200: emergencyView },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const row = await db.withUser(auth.user.id, async (tx) => {
          const now = new Date();
          const updated = await tx.platformControl.update({
            where: { id: 1 },
            data: {
              emergencyStop: req.body.emergencyStop,
              reason: req.body.reason,
              changedAt: now,
              changedByUserId: auth.user.id,
            },
          });
          await tx.platformAuditEvent.create({
            data: {
              adminUserId: auth.user.id,
              action: req.body.emergencyStop
                ? "platform.outbound_stop.on"
                : "platform.outbound_stop.off",
              metadata: { reason: req.body.reason },
            },
          });
          return updated;
        });
        return {
          emergencyStop: row.emergencyStop,
          reason: row.reason,
          changedAt: row.changedAt?.toISOString() ?? null,
        };
      },
    );

    // ---------------------------------------------------------- booking payments

    app.get(
      "/crm/bookings/:id/payments",
      {
        schema: {
          tags: ["crm"],
          summary: "Payments received against a booking",
          params: idParamsSchema,
          response: { 200: z.array(bookingPaymentSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        return db.withMember(m, async (tx) => {
          const b = found(await tx.booking.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.bookingPayment.findMany({
            where: { bookingId: b.id },
            orderBy: { paidOn: "asc" },
          });
          const names = await userNames(
            tx,
            rows.map((r) => r.recordedByUserId),
          );
          return rows.map((r) => ({
            id: r.id,
            bookingId: r.bookingId,
            scheduleIndex: r.scheduleIndex,
            amountMinor: r.amountMinor.toString(),
            currency: r.currency,
            paidOn: calendarDateFromDb(r.paidOn),
            reference: r.reference,
            recordedBy:
              r.recordedByUserId && names.has(r.recordedByUserId)
                ? { id: r.recordedByUserId, name: names.get(r.recordedByUserId)! }
                : null,
            createdAt: r.createdAt.toISOString(),
          }));
        });
      },
    );

    app.post(
      "/crm/bookings/:id/payments",
      {
        schema: {
          tags: ["crm"],
          summary: "Record a payment received (ends the payment reminders for that line)",
          params: idParamsSchema,
          body: bookingPaymentBodySchema,
          response: { 201: z.object({ id: z.uuid() }) },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "bookings.payments.record");
        const b = req.body;
        const out = await db.withMember(m, async (tx) => {
          const booking = found(await tx.booking.findUnique({ where: { id: req.params.id } }));
          const lines = (booking.paymentSchedule ?? []) as unknown[];
          if (b.scheduleIndex !== null && b.scheduleIndex >= lines.length) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, {
              details: [{ path: "scheduleIndex", message: "NOT_IN_SCHEDULE" }],
            });
          }
          const row = await tx.bookingPayment.create({
            data: {
              organizationId: m.orgId,
              bookingId: booking.id,
              scheduleIndex: b.scheduleIndex,
              amountMinor: BigInt(b.amountMinor),
              paidOn: calendarDateToDb(b.paidOn as CalendarDate),
              reference: b.reference,
              recordedByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "booking.payment_recorded",
            organizationId: m.orgId,
            payload: { bookingPaymentId: row.id, bookingId: booking.id },
            actor: actorOf(m.auth),
            entity: { type: "booking", id: booking.id },
          });
          return { id: row.id };
        });
        return reply.status(201).send(out);
      },
    );
  };
