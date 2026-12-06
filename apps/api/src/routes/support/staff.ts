import {
  addTicketMessage,
  mergeTicket,
  minutesLeft,
  setTicketStatus,
  supportCalendar,
  supportSettings,
  type TenantTx,
} from "@eigen/db";
import {
  accessRequestBodySchema,
  AppError,
  callbackOutcomeBodySchema,
  cannedReplyBodySchema,
  cannedReplySchema,
  ErrorCode,
  platformDashboardSchema,
  staffReplyBodySchema,
  staffTicketDetailSchema,
  staffTicketPatchSchema,
  staffTicketQuerySchema,
  staffTicketRowSchema,
  supportSettingsSchema,
  type BusinessHours,
} from "@eigen/shared";
import type { Prisma, SupportTicket } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import {
  alertView,
  requireStaff,
  staffAudit,
  supportCall,
  ticketDetail,
  ticketSummary,
} from "./common.ts";

const tags = ["platform"];
const params = z.object({ id: z.uuid() });
const ok = z.object({ ok: z.literal(true) });

/**
 * The staff support console (Prompt 10). Staff read tickets of every company through the
 * support tables' staff policy (actor "user" + platform staff); that never opens company data
 * (CRM, documents): for that a company must grant time-limited access on the ticket, and the
 * platform support view (withSupport) records every view. Staff changes to a ticket are audited
 * first and then written in that company's context, touching only its support tables.
 */
export const supportStaffRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    /** Staff writes: audited, then in the ticket's own company context. */
    const asCompany = async <T>(
      auth: Auth,
      ticketId: string,
      action: string,
      fn: (tx: TenantTx, t: SupportTicket) => Promise<T>,
    ) => {
      const t = found(
        await db.withUser(auth.user.id, (tx) =>
          tx.supportTicket.findUnique({ where: { id: ticketId } }),
        ),
      );
      await db.withUser(auth.user.id, (tx) =>
        staffAudit(tx, action, t.organizationId, { ticketId: t.id, number: t.number }),
      );
      return supportCall(() =>
        db.withContext({ actor: "system", orgId: t.organizationId }, (tx) => fn(tx, t)),
      );
    };
    const staffActor = (auth: Auth) => ({
      type: "USER" as const,
      userId: auth.user.id,
      label: "Eigen Estate support",
    });

    app.get(
      "/platform/support/tickets",
      {
        schema: {
          tags,
          summary: "Ticket queues: mine, unassigned, about to breach, all",
          querystring: staffTicketQuerySchema,
          response: { 200: z.object({ items: z.array(staffTicketRowSchema) }) },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        const q = req.query;
        return db.withUser(auth.user.id, async (tx) => {
          const soon = new Date(Date.now() + 2 * 3_600_000);
          const where: Prisma.SupportTicketWhereInput = {
            status: q.status ?? { notIn: ["CLOSED", "MERGED"] },
            ...(q.plan ? { planCode: q.plan } : {}),
            ...(q.queue === "mine" ? { assigneeUserId: auth.user.id } : {}),
            ...(q.queue === "unassigned" ? { assigneeUserId: null } : {}),
            ...(q.queue === "breaching"
              ? { status: { in: ["NEW", "OPEN"] }, dueAt: { lte: soon } }
              : {}),
          };
          const rows = await tx.supportTicket.findMany({
            where,
            orderBy: [{ priority: "desc" }, { dueAt: "asc" }],
            take: 300,
          });
          const orgIds = [...new Set(rows.map((r) => r.organizationId))];
          const staffIds = [
            ...new Set(rows.map((r) => r.assigneeUserId).filter(Boolean)),
          ] as string[];
          const [orgs, staff, settings] = await Promise.all([
            tx.$queryRaw<Array<{ id: string; name: string }>>`
              SELECT id, name FROM platform_organization_names(${orgIds}::uuid[])`,
            tx.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }),
            supportSettings(tx),
          ]);
          const cal = supportCalendar(settings);
          const orgName = new Map(orgs.map((o) => [o.id, o.name]));
          const staffName = new Map(staff.map((s) => [s.id, s.name]));
          return {
            items: rows.map((t) => ({
              ...ticketSummary(t),
              organizationId: t.organizationId,
              companyName: orgName.get(t.organizationId) ?? "",
              planCode: t.planCode,
              assigneeName: t.assigneeUserId ? (staffName.get(t.assigneeUserId) ?? null) : null,
              minutesLeft: ["NEW", "OPEN"].includes(t.status) ? minutesLeft(cal, t.dueAt) : null,
            })),
          };
        });
      },
    );

    app.get(
      "/platform/support/tickets/:id",
      {
        schema: {
          tags,
          summary: "A ticket with internal notes and a company summary (no company data)",
          params,
          response: { 200: staffTicketDetailSchema },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        return asCompany(auth, req.params.id, "platform.support.ticket_viewed", async (tx, t) => {
          const [detail, account, open, recent, grant, settings, org] = await Promise.all([
            ticketDetail(tx, t, true),
            tx.billingAccount.findUnique({ where: { organizationId: t.organizationId } }),
            tx.proactiveAlert.findMany({
              where: { status: "OPEN" },
              orderBy: { lastSeenAt: "desc" },
            }),
            tx.proactiveAlert.findMany({
              where: { status: "RESOLVED" },
              orderBy: { resolvedAt: "desc" },
              take: 5,
            }),
            tx.supportAccessGrant.findFirst({
              where: { revokedAt: null, expiresAt: { gt: new Date() } },
            }),
            supportSettings(tx),
            tx.organization.findUniqueOrThrow({ where: { id: t.organizationId } }),
          ]);
          return {
            ...detail,
            organizationId: t.organizationId,
            companyName: org.name,
            planCode: t.planCode,
            assigneeUserId: t.assigneeUserId,
            minutesLeft: ["NEW", "OPEN"].includes(t.status)
              ? minutesLeft(supportCalendar(settings), t.dueAt)
              : null,
            company: {
              billingStatus: account?.status ?? null,
              openAlerts: open.map(alertView),
              recentAlerts: recent.map(alertView),
              hasAccessGrant: Boolean(grant),
            },
          };
        });
      },
    );

    app.patch(
      "/platform/support/tickets/:id",
      {
        schema: {
          tags,
          summary: "Status, priority or assignee",
          params,
          body: staffTicketPatchSchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        const b = req.body;
        await asCompany(auth, req.params.id, "platform.support.ticket_updated", async (tx, t) => {
          if (
            b.priority === "URGENT" &&
            !["OUTAGE", "SECURITY", "BILLING", "ACCOUNT"].includes(t.category)
          ) {
            throw new AppError(ErrorCode.URGENT_NOT_ALLOWED);
          }
          if (b.priority || b.assigneeUserId !== undefined) {
            await tx.supportTicket.update({
              where: { id: t.id },
              data: {
                ...(b.priority ? { priority: b.priority } : {}),
                ...(b.assigneeUserId !== undefined ? { assigneeUserId: b.assigneeUserId } : {}),
              },
            });
          }
          if (b.status && b.status !== t.status) {
            await setTicketStatus(tx, {
              ticketId: t.id,
              status: b.status,
              actor: staffActor(auth),
            });
          }
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/platform/support/tickets/:id/messages",
      {
        schema: {
          tags,
          summary: "Reply to the company, or add an internal note",
          params,
          body: staffReplyBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        await asCompany(
          auth,
          req.params.id,
          req.body.internal ? "platform.support.note_added" : "platform.support.replied",
          async (tx, t) => {
            await addTicketMessage(tx, {
              ticketId: t.id,
              author: "STAFF",
              authorUserId: auth.user.id,
              body: req.body.body,
              internal: req.body.internal,
              liveChat: req.body.liveChat,
              actor: staffActor(auth),
            });
            if (!t.assigneeUserId) {
              await tx.supportTicket.update({
                where: { id: t.id },
                data: { assigneeUserId: auth.user.id },
              });
            }
          },
        );
        return { ok: true as const };
      },
    );

    app.post(
      "/platform/support/tickets/:id/merge",
      {
        schema: {
          tags,
          summary: "Merge this duplicate into another ticket of the same company",
          params,
          body: z.object({ intoTicketId: z.uuid() }),
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        await asCompany(auth, req.params.id, "platform.support.merged", (tx) =>
          mergeTicket(tx, {
            fromId: req.params.id,
            intoId: req.body.intoTicketId,
            staffUserId: auth.user.id,
          }),
        );
        return { ok: true as const };
      },
    );

    app.post(
      "/platform/support/tickets/:id/access-requests",
      {
        schema: {
          tags,
          summary: "Ask the company for time-limited, read-only access for this ticket",
          params,
          body: accessRequestBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        await asCompany(auth, req.params.id, "platform.support.access_requested", async (tx, t) => {
          await tx.supportAccessRequest.create({
            data: {
              organizationId: t.organizationId,
              ticketId: t.id,
              requestedByUserId: auth.user.id,
              hours: req.body.hours,
              reason: req.body.reason,
            },
          });
          await addTicketMessage(tx, {
            ticketId: t.id,
            author: "STAFF",
            authorUserId: auth.user.id,
            body: `We ask for ${req.body.hours} hours of read-only access to your company: ${req.body.reason}. You can allow or refuse it on this ticket.`,
            actor: staffActor(auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.patch(
      "/platform/support/callbacks/:id",
      {
        schema: {
          tags,
          summary: "Record a call back's outcome",
          params,
          body: callbackOutcomeBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        const c = found(
          await db.withUser(auth.user.id, (tx) =>
            tx.supportCallback.findUnique({ where: { id: req.params.id } }),
          ),
        );
        await asCompany(auth, c.ticketId, "platform.support.callback_done", async (tx, t) => {
          await tx.supportCallback.update({
            where: { id: c.id },
            data: {
              status: req.body.status,
              outcome: req.body.outcome,
              handledByUserId: auth.user.id,
              handledAt: new Date(),
            },
          });
          await addTicketMessage(tx, {
            ticketId: t.id,
            author: "STAFF",
            authorUserId: auth.user.id,
            body: `Call back: ${req.body.outcome}`,
            internal: true,
            actor: staffActor(auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/platform/support/presence",
      {
        schema: {
          tags,
          summary:
            "Mark yourself available for live chat (call every minute while the console is open)",
          body: z.object({ available: z.boolean() }),
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        await db.withUser(
          auth.user.id,
          (tx) => tx.$executeRaw`SELECT support_staff_presence(${req.body.available})`,
        );
        return { ok: true as const };
      },
    );

    app.get(
      "/platform/support/canned-replies",
      {
        schema: {
          tags,
          summary: "Canned replies",
          response: { 200: z.object({ items: z.array(cannedReplySchema) }) },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        const rows = await db.withUser(auth.user.id, (tx) =>
          tx.supportCannedReply.findMany({ orderBy: [{ locale: "asc" }, { title: "asc" }] }),
        );
        return {
          items: rows.map((r) => ({ id: r.id, locale: r.locale, title: r.title, body: r.body })),
        };
      },
    );

    app.post(
      "/platform/support/canned-replies",
      {
        schema: {
          tags,
          summary: "Add a canned reply",
          body: cannedReplyBodySchema,
          response: { 200: cannedReplySchema },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.lead");
        return db.withUser(auth.user.id, async (tx) => {
          const r = await tx.supportCannedReply.create({ data: req.body });
          await staffAudit(tx, "platform.support.canned_reply_added", null, { id: r.id });
          return { id: r.id, locale: r.locale, title: r.title, body: r.body };
        });
      },
    );

    app.get(
      "/platform/support/settings",
      {
        schema: {
          tags,
          summary: "Support hours, holidays and auto-close",
          response: { 200: supportSettingsSchema },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.agent");
        const s = await db.withUser(auth.user.id, (tx) => supportSettings(tx));
        return {
          businessHours: s.businessHours as BusinessHours,
          holidays: s.holidays,
          autoCloseDays: s.autoCloseDays,
          supportEmail: s.supportEmail,
        };
      },
    );

    app.put(
      "/platform/support/settings",
      {
        schema: {
          tags,
          summary: "Change support hours, holidays and auto-close",
          body: supportSettingsSchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.lead");
        await db.withUser(auth.user.id, async (tx) => {
          await tx.platformSupportSettings.update({
            where: { id: 1 },
            data: { ...req.body, businessHours: req.body.businessHours as Prisma.InputJsonValue },
          });
          await staffAudit(tx, "platform.support.settings_changed", null, {});
        });
        return { ok: true as const };
      },
    );

    app.get(
      "/platform/support/dashboard",
      {
        schema: {
          tags,
          summary: "Platform numbers: tickets, response times, CSAT, alerts, deflection (staff)",
          querystring: z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }),
          response: { 200: platformDashboardSchema },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.lead");
        const since = new Date(Date.now() - req.query.days * 86_400_000);
        const rows = await db.withUser(
          auth.user.id,
          (tx) =>
            tx.$queryRaw<Array<{ metric: string; dimension: string; value: bigint }>>`
            SELECT metric, dimension, value FROM platform_support_dashboard(${since})`,
        );
        return {
          since: since.toISOString(),
          rows: rows.map((r) => ({
            metric: r.metric,
            dimension: r.dimension,
            value: r.value.toString(),
          })),
        };
      },
    );
  };
