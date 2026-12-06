import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  platformFailedEvents,
  platformListOrganizations,
  platformOrganizationSummary,
  platformRecentSignups,
  platformSetOrganizationStatus,
} from "@eigen/db";
import {
  AppError,
  ErrorCode,
  platformCompanyDetailSchema,
  platformCompanyListSchema,
  suspendBodySchema,
} from "@eigen/shared";
import { requirePlatformAdmin } from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";
import { metrics } from "@eigen/shared/node";

const tags = ["platform"];
const idParams = z.object({ id: z.uuid() });
const iso = (d: Date | null) => d?.toISOString() ?? null;

/**
 * Platform area for Eigen Estate staff. Every cross-company read goes through a narrow,
 * audited database function. Company data itself (members, audit log) is readable only
 * with the company's support-access grant, checked by the database.
 */
export const platformRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/platform/companies",
      {
        schema: {
          tags,
          summary: "Search companies",
          querystring: z.object({
            search: z.string().trim().max(100).optional(),
            page: z.coerce.number().int().min(1).default(1),
            pageSize: z.coerce.number().int().min(1).max(100).default(25),
          }),
          response: { 200: platformCompanyListSchema },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const q = req.query;
        const result = await db.withUser(auth.user.id, (tx) =>
          platformListOrganizations(tx, {
            search: q.search,
            limit: q.pageSize,
            offset: (q.page - 1) * q.pageSize,
          }),
        );
        return {
          total: result.total,
          items: result.items.map((o) => ({ ...o, createdAt: o.createdAt.toISOString() })),
        };
      },
    );

    app.get(
      "/platform/companies/:id",
      {
        schema: {
          tags,
          summary: "Company summary (counts only, no company records)",
          params: idParams,
          response: { 200: platformCompanyDetailSchema },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const s = await db.withUser(auth.user.id, (tx) =>
          platformOrganizationSummary(tx, req.params.id),
        );
        if (!s) throw new AppError(ErrorCode.NOT_FOUND);
        return {
          ...s,
          createdAt: s.createdAt.toISOString(),
          suspendedAt: iso(s.suspendedAt),
          supportAccessUntil: iso(s.supportAccessUntil),
        };
      },
    );

    for (const action of ["suspend", "reactivate"] as const) {
      app.post(
        `/platform/companies/:id/${action}`,
        {
          schema: {
            tags,
            summary: action === "suspend" ? "Suspend a company" : "Reactivate a company",
            params: idParams,
            body: action === "suspend" ? suspendBodySchema : z.object({}).optional(),
            response: { 200: z.object({ changed: z.boolean() }) },
          },
        },
        async (req) => {
          const auth = requirePlatformAdmin(req);
          const changed = await db.withUser(auth.user.id, (tx) =>
            platformSetOrganizationStatus(tx, {
              organizationId: req.params.id,
              status: action === "suspend" ? "SUSPENDED" : "ACTIVE",
              reason: action === "suspend" ? (req.body as { reason: string }).reason : null,
            }),
          );
          return { changed };
        },
      );
    }

    app.get(
      "/platform/signups",
      {
        schema: {
          tags,
          summary: "Recent sign-ups",
          response: {
            200: z.array(
              z.object({
                userId: z.uuid(),
                name: z.string(),
                email: z.string(),
                createdAt: z.iso.datetime(),
                emailVerified: z.boolean(),
                companyCount: z.number().int(),
              }),
            ),
          },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const rows = await db.withUser(auth.user.id, (tx) => platformRecentSignups(tx, 20));
        return rows.map((r) => ({
          userId: r.userId,
          name: r.name,
          email: r.email,
          createdAt: r.createdAt.toISOString(),
          emailVerified: !!r.emailVerifiedAt,
          companyCount: r.companyCount,
        }));
      },
    );

    app.get(
      "/platform/failed-jobs",
      {
        schema: {
          tags,
          summary: "Background jobs that failed after all retries",
          response: {
            200: z.array(
              z.object({
                eventId: z.uuid(),
                organizationId: z.uuid().nullable(),
                organizationName: z.string().nullable(),
                type: z.string(),
                attempts: z.number().int(),
                lastError: z.string().nullable(),
                failedAt: z.iso.datetime(),
              }),
            ),
          },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const rows = await db.withUser(auth.user.id, (tx) => platformFailedEvents(tx, 20));
        return rows.map((r) => ({ ...r, failedAt: r.failedAt.toISOString() }));
      },
    );

    app.get(
      "/platform/companies/:id/support-view",
      {
        schema: {
          tags,
          summary: "Read-only view of a company under its support-access grant",
          description:
            "Works only while the company has granted support access. Every view is recorded in the company's audit log and the platform audit log.",
          params: idParams,
          response: {
            200: z.object({
              organization: z.object({ id: z.uuid(), name: z.string(), status: z.string() }),
              accessUntil: z.iso.datetime(),
              members: z.array(
                z.object({
                  name: z.string(),
                  email: z.string(),
                  role: z.string(),
                  status: z.string(),
                }),
              ),
              recentAudit: z.array(
                z.object({
                  action: z.string(),
                  actorName: z.string().nullable(),
                  createdAt: z.iso.datetime(),
                }),
              ),
            }),
          },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const orgId = req.params.id;
        const view = await db.withSupport({ orgId, adminUserId: auth.user.id }, async (tx) => {
          // The database returns nothing here unless the company granted access.
          const org = await tx.organization.findUnique({ where: { id: orgId } });
          const grant = await tx.supportAccessGrant.findFirst({
            where: { revokedAt: null, expiresAt: { gt: new Date() } },
            orderBy: { expiresAt: "desc" },
          });
          if (!org || !grant) return null;
          const members = await tx.membership.findMany({
            include: { user: true },
            orderBy: { createdAt: "asc" },
          });
          const recentAudit = await tx.auditEvent.findMany({
            orderBy: { createdAt: "desc" },
            take: 20,
          });
          await tx.platformAuditEvent.create({
            data: {
              adminUserId: auth.user.id,
              action: "platform.support_view.opened",
              organizationId: orgId,
            },
          });
          await tx.auditEvent.create({
            data: {
              organizationId: orgId,
              actorType: "PLATFORM_ADMIN",
              actorUserId: auth.user.id,
              actorLabel: auth.user.name,
              action: "support_access.used",
              entityType: "organization",
              entityId: orgId,
              metadata: { view: "overview" },
            },
          });
          return {
            organization: { id: org.id, name: org.name, status: org.status },
            accessUntil: grant.expiresAt.toISOString(),
            members: members.map((x) => ({
              name: x.user.name,
              email: x.user.email,
              role: x.role,
              status: x.status,
            })),
            recentAudit: recentAudit.map((a) => ({
              action: a.action,
              actorName: a.actorLabel,
              createdAt: a.createdAt.toISOString(),
            })),
          };
        });
        if (!view) {
          await db.withUser(auth.user.id, (tx) =>
            tx.platformAuditEvent.create({
              data: {
                adminUserId: auth.user.id,
                action: "platform.support_view.denied",
                organizationId: orgId,
              },
            }),
          );
          throw new AppError(ErrorCode.FORBIDDEN);
        }
        return view;
      },
    );

    app.get(
      "/platform/system-health",
      {
        schema: {
          tags: ["platform"],
          summary:
            "Platform system health, queue lag, DB connections, AI cost and alert thresholds",
        },
      },
      async (req) => {
        requirePlatformAdmin(req);
        const [outboxLag, dbStats, webhookFails, aiCost] = await Promise.all([
          db.prisma.$queryRaw<Array<{ pending: string; lag_seconds: number | null }>>`
            SELECT count(*)::text AS pending,
                   extract(epoch FROM (now() - min(created_at)))::int AS lag_seconds
              FROM outbox_events WHERE status = 'PENDING'`
            .then((r) => r[0] ?? { pending: "0", lag_seconds: 0 })
            .catch(() => ({ pending: "0", lag_seconds: 0 })),
          db.prisma.$queryRaw<Array<{ active: number; max_conn: number }>>`
            SELECT (SELECT count(*)::int FROM pg_stat_activity) AS active,
                   current_setting('max_connections')::int AS max_conn`
            .then((r) => r[0] ?? { active: 0, max_conn: 100 })
            .catch(() => ({ active: 0, max_conn: 100 })),
          db.prisma.$queryRaw<Array<{ count: string }>>`
            SELECT count(*)::text AS count FROM webhook_events
             WHERE status = 'FAILED' AND created_at > now() - interval '1 hour'`
            .then((r) => Number(r[0]?.count ?? 0))
            .catch(() => 0),
          db.prisma.$queryRaw<Array<{ paise: string }>>`
            SELECT coalesce(sum(cost_minor), 0)::text AS paise FROM advisor_turns
             WHERE created_at > now() - interval '1 hour'`
            .then((r) => Number(r[0]?.paise ?? 0))
            .catch(() => 0),
        ]);

        const lagSec = outboxLag.lag_seconds ?? 0;
        const dbPct =
          dbStats.max_conn > 0 ? Math.round((dbStats.active / dbStats.max_conn) * 100) : 0;
        const thresholds = {
          outboxLagSeconds: ctx.env.ALERT_OUTBOX_LAG_SECONDS,
          queueBacklog: ctx.env.ALERT_QUEUE_BACKLOG,
          dbConnPct: ctx.env.ALERT_DB_CONN_PCT,
          errorRatePct: ctx.env.ALERT_ERROR_RATE_PCT,
          p95Ms: ctx.env.ALERT_P95_MS,
        };
        const activeAlerts: Array<{
          kind: string;
          severity: string;
          value: number;
          threshold: number;
        }> = [];
        if (lagSec > thresholds.outboxLagSeconds) {
          activeAlerts.push({
            kind: "OUTBOX_LAG",
            severity: "HIGH",
            value: lagSec,
            threshold: thresholds.outboxLagSeconds,
          });
        }
        if (dbPct > thresholds.dbConnPct) {
          activeAlerts.push({
            kind: "DB_CONNECTIONS_HIGH",
            severity: "HIGH",
            value: dbPct,
            threshold: thresholds.dbConnPct,
          });
        }

        return {
          status: activeAlerts.length ? "degraded" : "healthy",
          release: ctx.env.APP_RELEASE,
          outbox: { pending: Number(outboxLag.pending), lagSeconds: lagSec },
          database: {
            activeConnections: dbStats.active,
            maxConnections: dbStats.max_conn,
            usedPct: dbPct,
          },
          webhooks: { failedLastHour: webhookFails },
          ai: { costPaiseLastHour: aiCost },
          thresholds,
          activeAlerts,
          uptimeTargets: [
            { name: "Web App", url: ctx.env.APP_BASE_URL },
            { name: "API Health", url: `${ctx.env.API_PUBLIC_URL}/api/v1/health` },
            { name: "Chat Widget", url: `${ctx.env.APP_BASE_URL}/widget.js` },
          ],
        };
      },
    );

    app.get(
      "/platform/metrics",
      {
        schema: {
          tags: ["platform"],
          summary: "Prometheus metrics (platform staff only)",
        },
      },
      async (req, reply) => {
        requirePlatformAdmin(req);
        return reply
          .header("content-type", "text/plain; version=0.0.4")
          .send(metrics.renderPrometheus());
      },
    );
  };
