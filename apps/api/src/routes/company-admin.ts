import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  correctPrincipalData,
  emitEvent,
  erasePrincipalData,
  exportPrincipalData,
  findPrincipalData,
  type Prisma,
} from "@eigen/db";
import {
  AppError,
  auditPageSchema,
  auditQuerySchema,
  dataPrincipalCorrectBodySchema,
  dataPrincipalEraseResultSchema,
  dataPrincipalRequestSchema,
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
            scheduledFor: r.scheduledFor?.toISOString() ?? null,
            cancelledAt: r.cancelledAt?.toISOString() ?? null,
            exportReady: Boolean(r.exportStorageKey),
            exportExpiresAt: r.exportExpiresAt?.toISOString() ?? null,
            deletionCertificate: r.deletionCertificate ?? null,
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
        const scheduledFor =
          req.body.type === "DELETION" ? new Date(Date.now() + 30 * 86_400_000) : null;
        const created = await db.withMember(m, async (tx) => {
          const open = await tx.privacyRequest.findFirst({
            where: { type: req.body.type, status: { in: ["REQUESTED", "IN_PROGRESS"] } },
          });
          if (open) throw new AppError(ErrorCode.CONFLICT);
          const r = await tx.privacyRequest.create({
            data: {
              organizationId: m.orgId,
              type: req.body.type,
              requestedByUserId: m.userId,
              scheduledFor,
            },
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
          scheduledFor: created.scheduledFor?.toISOString() ?? null,
          cancelledAt: null,
          exportReady: false,
          exportExpiresAt: null,
          deletionCertificate: null,
          createdAt: created.createdAt.toISOString(),
          completedAt: null,
        });
      },
    );

    app.post(
      "/privacy-requests/:id/cancel",
      {
        schema: {
          tags: ["privacy"],
          summary: "Cancel a pending company deletion request during the 30-day grace period",
          params: idParams,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "privacy.deletion.request");
        await db.withMember(m, async (tx) => {
          const r = await tx.privacyRequest.findUnique({ where: { id: req.params.id } });
          if (!r || r.type !== "DELETION" || r.status !== "REQUESTED") {
            throw new AppError(ErrorCode.NOT_FOUND);
          }
          await tx.privacyRequest.update({
            where: { id: r.id },
            data: {
              status: "CANCELLED",
              cancelledAt: new Date(),
              cancelledByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "privacy.deletion_cancelled",
            organizationId: m.orgId,
            payload: { requestId: r.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.get(
      "/privacy-requests/:id/download",
      {
        schema: {
          tags: ["privacy"],
          summary: "Download the encrypted company data export ZIP (short-lived link, audited)",
          params: idParams,
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "privacy.export.request");
        const { r, zip } = await db.withMember(m, async (tx) => {
          const reqRow = await tx.privacyRequest.findUnique({ where: { id: req.params.id } });
          if (!reqRow || reqRow.type !== "EXPORT" || !reqRow.exportStorageKey) {
            throw new AppError(ErrorCode.NOT_FOUND);
          }
          if (reqRow.exportExpiresAt && reqRow.exportExpiresAt < new Date()) {
            throw new AppError(ErrorCode.NOT_FOUND);
          }
          const obj = await ctx.storage.getObject(reqRow.exportStorageKey);
          if (!obj) throw new AppError(ErrorCode.NOT_FOUND);
          const decrypted = await ctx.encryption.decryptBytes(tx, m.orgId, obj.body);
          await emitEvent(tx, {
            type: "privacy.export_downloaded",
            organizationId: m.orgId,
            payload: { requestId: reqRow.id },
            actor: actorOf(m.auth),
          });
          return { r: reqRow, zip: decrypted };
        });
        return reply
          .header("content-type", "application/zip")
          .header(
            "content-disposition",
            `attachment; filename="eigen-export-${r.id.slice(0, 8)}.zip"`,
          )
          .header("cache-control", "no-store")
          .send(zip);
      },
    );

    // ---------- buyer (data principal) rights ----------
    const contactParams = z.object({ contactId: z.uuid() });

    app.get(
      "/privacy/principals",
      {
        schema: {
          tags: ["privacy"],
          summary: "Buyer (data principal) access, correction and erasure request log",
          response: { 200: z.array(dataPrincipalRequestSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "privacy.view");
        return db.withMember(m, async (tx) => {
          const rows = await tx.dataPrincipalRequest.findMany({
            orderBy: { createdAt: "desc" },
            take: 100,
          });
          return rows.map((r) => ({
            id: r.id,
            contactId: r.contactId,
            contactName: r.contactName,
            kind: r.kind as "ACCESS_EXPORT" | "CORRECTION" | "ERASURE",
            status: r.status as "OPEN" | "COMPLETED" | "PARTIALLY_BLOCKED" | "REJECTED",
            dueAt: r.dueAt.toISOString(),
            notes: r.notes,
            resultSummary: r.resultSummary ?? null,
            completedAt: r.completedAt?.toISOString() ?? null,
            createdAt: r.createdAt.toISOString(),
          }));
        });
      },
    );

    app.get(
      "/privacy/principals/:contactId",
      {
        schema: {
          tags: ["privacy"],
          summary:
            "Find everything stored about one buyer (CRM, messages, calls, documents, consents)",
          params: contactParams,
        },
      },
      async (req) => {
        const m = requireMember(req, "privacy.view");
        return db.withMember(m, async (tx) => {
          const data = await findPrincipalData(tx, req.params.contactId);
          if (!data) throw new AppError(ErrorCode.NOT_FOUND);
          return data;
        });
      },
    );

    app.post(
      "/privacy/principals/:contactId/export",
      {
        schema: {
          tags: ["privacy"],
          summary: "Export everything stored about one buyer (logged & audited)",
          params: contactParams,
        },
      },
      async (req) => {
        const m = requireMember(req, "privacy.export.request");
        return db.withMember(m, async (tx) => {
          const out = await exportPrincipalData(
            tx,
            m.orgId,
            req.params.contactId,
            m.userId,
            actorOf(m.auth),
          );
          if (!out) throw new AppError(ErrorCode.NOT_FOUND);
          return out.bundle;
        });
      },
    );

    app.post(
      "/privacy/principals/:contactId/correct",
      {
        schema: {
          tags: ["privacy"],
          summary: "Correct a buyer's personal details (logged & audited)",
          params: contactParams,
          body: dataPrincipalCorrectBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.edit");
        await db.withMember(m, async (tx) => {
          const out = await correctPrincipalData(
            tx,
            m.orgId,
            req.params.contactId,
            m.userId,
            req.body,
            actorOf(m.auth),
          );
          if (!out) throw new AppError(ErrorCode.NOT_FOUND);
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/privacy/principals/:contactId/erase",
      {
        schema: {
          tags: ["privacy"],
          summary: "Erase a buyer's personal data (blocks where law requires keeping records)",
          params: contactParams,
          response: { 200: dataPrincipalEraseResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "privacy.deletion.request");
        return db.withMember(m, async (tx) => {
          const out = await erasePrincipalData(
            tx,
            m.orgId,
            req.params.contactId,
            m.userId,
            actorOf(m.auth),
          );
          if (!out) throw new AppError(ErrorCode.NOT_FOUND);
          return { requestId: out.request.id, status: out.status, blocks: out.blocks };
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
