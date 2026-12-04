import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, type Prisma } from "@eigen/db";
import {
  AppError,
  auditPageSchema,
  auditQuerySchema,
  ErrorCode,
  privacyRequestBodySchema,
  privacyRequestSchema,
  supportGrantBodySchema,
  supportGrantSchema,
} from "@eigen/shared";
import { actorOf, requireMember } from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";

const ok = z.object({ ok: z.literal(true) });
const idParams = z.object({ id: z.uuid() });
/** Calendar dates in filters are days in India (Asia/Kolkata, UTC+05:30). */
const istStart = (date: string) => new Date(`${date}T00:00:00+05:30`);

export const companyAdminRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/audit-events",
      {
        schema: {
          tags: ["audit"],
          summary: "Audit log of my company (read-only)",
          querystring: auditQuerySchema,
          response: { 200: auditPageSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "audit.view");
        const q = req.query;
        const where: Prisma.AuditEventWhereInput = {
          ...(q.actorUserId ? { actorUserId: q.actorUserId } : {}),
          ...(q.action ? { action: { startsWith: q.action } } : {}),
          ...(q.from || q.to
            ? {
                createdAt: {
                  ...(q.from ? { gte: istStart(q.from) } : {}),
                  ...(q.to ? { lt: new Date(istStart(q.to).getTime() + 86_400_000) } : {}),
                },
              }
            : {}),
        };
        const [items, total] = await db.withMember(m, (tx) =>
          Promise.all([
            tx.auditEvent.findMany({
              where,
              orderBy: { createdAt: "desc" },
              skip: (q.page - 1) * q.pageSize,
              take: q.pageSize,
            }),
            tx.auditEvent.count({ where }),
          ]),
        );
        return {
          items: items.map((a) => ({
            id: a.id,
            action: a.action,
            actorType: a.actorType,
            actorName: a.actorLabel,
            entityType: a.entityType,
            entityId: a.entityId,
            metadata: (a.metadata ?? {}) as Record<string, unknown>,
            createdAt: a.createdAt.toISOString(),
          })),
          total,
          page: q.page,
          pageSize: q.pageSize,
        };
      },
    );

    // ---------- data and privacy ----------
    app.get(
      "/privacy-requests",
      {
        schema: {
          tags: ["privacy"],
          summary: "Data export and deletion requests",
          response: { 200: z.array(privacyRequestSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "privacy.view");
        return db.withMember(m, async (tx) => {
          const list = await tx.privacyRequest.findMany({ orderBy: { createdAt: "desc" } });
          const people = await tx.user.findMany({
            where: { id: { in: list.map((r) => r.requestedByUserId) } },
            select: { id: true, name: true },
          });
          return list.map((r) => ({
            id: r.id,
            type: r.type,
            status: r.status,
            requestedBy: people.find((p) => p.id === r.requestedByUserId)?.name ?? null,
            createdAt: r.createdAt.toISOString(),
            completedAt: r.completedAt?.toISOString() ?? null,
          }));
        });
      },
    );

    app.post(
      "/privacy-requests",
      {
        schema: {
          tags: ["privacy"],
          summary: "Request a data export or the deletion of the company",
          body: privacyRequestBodySchema,
          response: { 201: privacyRequestSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(
          req,
          req.body.type === "EXPORT" ? "privacy.export.request" : "privacy.deletion.request",
        );
        const created = await db.withMember(m, async (tx) => {
          const open = await tx.privacyRequest.findFirst({
            where: { type: req.body.type, status: { in: ["REQUESTED", "IN_PROGRESS"] } },
          });
          if (open) throw new AppError(ErrorCode.CONFLICT);
          const r = await tx.privacyRequest.create({
            data: { organizationId: m.orgId, type: req.body.type, requestedByUserId: m.userId },
          });
          await emitEvent(tx, {
            type: "privacy.request_created",
            organizationId: m.orgId,
            payload: { requestId: r.id, type: r.type },
            actor: actorOf(m.auth),
          });
          return r;
        });
        return reply.status(201).send({
          id: created.id,
          type: created.type,
          status: created.status,
          requestedBy: m.auth.user.name,
          createdAt: created.createdAt.toISOString(),
          completedAt: null,
        });
      },
    );

    // ---------- support access ----------
    app.get(
      "/support-access",
      {
        schema: {
          tags: ["support"],
          summary: "Support access grants (newest first)",
          response: { 200: z.array(supportGrantSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "support_access.manage");
        return db.withMember(m, async (tx) => {
          const grants = await tx.supportAccessGrant.findMany({
            orderBy: { createdAt: "desc" },
            take: 20,
          });
          const people = await tx.user.findMany({
            where: { id: { in: grants.map((g) => g.grantedByUserId) } },
            select: { id: true, name: true },
          });
          const now = new Date();
          return grants.map((g) => ({
            id: g.id,
            grantedBy: people.find((p) => p.id === g.grantedByUserId)?.name ?? null,
            reason: g.reason,
            expiresAt: g.expiresAt.toISOString(),
            revokedAt: g.revokedAt?.toISOString() ?? null,
            active: !g.revokedAt && g.expiresAt > now,
            createdAt: g.createdAt.toISOString(),
          }));
        });
      },
    );

    app.post(
      "/support-access",
      {
        schema: {
          tags: ["support"],
          summary: "Allow Eigen Estate support to view the company (up to 72 hours)",
          body: supportGrantBodySchema,
          response: { 201: supportGrantSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "support_access.manage");
        const grant = await db.withMember(m, async (tx) => {
          // One active grant at a time: a new grant replaces the old one.
          await tx.supportAccessGrant.updateMany({
            where: { revokedAt: null, expiresAt: { gt: new Date() } },
            data: { revokedAt: new Date(), revokedByUserId: m.userId },
          });
          const g = await tx.supportAccessGrant.create({
            data: {
              organizationId: m.orgId,
              grantedByUserId: m.userId,
              reason: req.body.reason,
              expiresAt: new Date(Date.now() + req.body.hours * 3_600_000),
            },
          });
          await emitEvent(tx, {
            type: "support_access.granted",
            organizationId: m.orgId,
            payload: { grantId: g.id, expiresAt: g.expiresAt.toISOString() },
            actor: actorOf(m.auth),
            metadata: { hours: req.body.hours },
          });
          return g;
        });
        return reply.status(201).send({
          id: grant.id,
          grantedBy: m.auth.user.name,
          reason: grant.reason,
          expiresAt: grant.expiresAt.toISOString(),
          revokedAt: null,
          active: true,
          createdAt: grant.createdAt.toISOString(),
        });
      },
    );

    app.delete(
      "/support-access/:id",
      {
        schema: {
          tags: ["support"],
          summary: "End support access now",
          params: idParams,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "support_access.manage");
        await db.withMember(m, async (tx) => {
          const g = await tx.supportAccessGrant.findUnique({ where: { id: req.params.id } });
          if (!g) throw new AppError(ErrorCode.NOT_FOUND);
          if (g.revokedAt) return;
          await tx.supportAccessGrant.update({
            where: { id: g.id },
            data: { revokedAt: new Date(), revokedByUserId: m.userId },
          });
          await emitEvent(tx, {
            type: "support_access.revoked",
            organizationId: m.orgId,
            payload: { grantId: g.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );
  };
