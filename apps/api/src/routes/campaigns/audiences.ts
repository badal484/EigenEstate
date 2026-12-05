import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { audienceOf, eligibilityPreview, emitEvent, type TenantTx } from "@eigen/db";
import type { Audience, Prisma } from "@prisma/client";
import {
  AppError,
  audienceBodySchema,
  audienceFilterSchema,
  audienceSchema,
  eligibilityBodySchema,
  eligibilitySchema,
  ErrorCode,
  hasPermission,
  idParamsSchema,
  normalizePhone,
  okSchema,
  parseCsvWithHeaders,
} from "@eigen/shared";
import { actorOf, requireMember, type MemberAuth } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found, userNames } from "../crm/common.ts";

export const tags = ["campaigns"];
const LIST_MAX_BYTES = 2_000_000;
const LIST_MAX_ROWS = 20_000;

export async function loadAudience(tx: TenantTx, id: string): Promise<Audience> {
  return found(await tx.audience.findFirst({ where: { id, archivedAt: null } }));
}

/** An audience can be changed by its builder, or by anyone who manages campaigns. */
export function assertCanChange(m: MemberAuth, a: Audience, canManageCampaigns: boolean) {
  if (a.createdByUserId !== m.userId && !canManageCampaigns) {
    throw new AppError(ErrorCode.FORBIDDEN);
  }
}

export async function audienceViews(tx: TenantTx, rows: Audience[]) {
  const names = await userNames(
    tx,
    rows.map((r) => r.createdByUserId),
  );
  const counts = await tx.audienceMember.groupBy({
    by: ["audienceId"],
    where: { audienceId: { in: rows.filter((r) => r.kind === "LIST").map((r) => r.id) } },
    _count: { _all: true },
  });
  const byId = new Map(counts.map((c) => [c.audienceId, c._count._all]));
  return rows.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    filter: audienceFilterSchema.catch({}).parse(a.filter),
    excludeAudienceIds: a.excludeAudienceIds,
    createdBy: names.has(a.createdByUserId)
      ? { id: a.createdByUserId, name: names.get(a.createdByUserId)! }
      : null,
    members: a.kind === "LIST" ? (byId.get(a.id) ?? 0) : null,
    importJobId: a.importJobId,
    createdAt: a.createdAt.toISOString(),
  }));
}

export const audienceRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/audiences",
      {
        schema: { tags, summary: "Saved audiences", response: { 200: z.array(audienceSchema) } },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) =>
          audienceViews(
            tx,
            await tx.audience.findMany({
              where: { archivedAt: null },
              orderBy: { createdAt: "desc" },
              take: 200,
            }),
          ),
        );
      },
    );

    app.post(
      "/audiences",
      {
        schema: {
          tags,
          summary: "Save an audience: a live filter, or a list (upload a CSV next)",
          body: audienceBodySchema,
          response: { 201: audienceSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "audiences.manage");
        const b = req.body;
        const view = await db.withMember(m, async (tx) => {
          await assertExclusions(tx, b.excludeAudienceIds, null);
          const a = await tx.audience.create({
            data: {
              organizationId: m.orgId,
              name: b.name,
              kind: b.kind,
              filter: (b.kind === "FILTER" ? b.filter : {}) as Prisma.InputJsonValue,
              excludeAudienceIds: b.excludeAudienceIds,
              createdByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "audience.created",
            organizationId: m.orgId,
            payload: { audienceId: a.id },
            actor: actorOf(m.auth),
            entity: { type: "audience", id: a.id },
          });
          return (await audienceViews(tx, [a]))[0]!;
        });
        return reply.status(201).send(view);
      },
    );

    app.patch(
      "/audiences/:id",
      {
        schema: {
          tags,
          summary: "Change an audience (name, filter, exclusions)",
          params: idParamsSchema,
          body: audienceBodySchema.omit({ kind: true }),
          response: { 200: audienceSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "audiences.manage");
        const b = req.body;
        return db.withMember(m, async (tx) => {
          const a = await loadAudience(tx, req.params.id);
          assertCanChange(m, a, canManage(m));
          await assertExclusions(tx, b.excludeAudienceIds, a.id);
          const updated = await tx.audience.update({
            where: { id: a.id },
            data: {
              name: b.name,
              filter: (a.kind === "FILTER" ? b.filter : {}) as Prisma.InputJsonValue,
              excludeAudienceIds: b.excludeAudienceIds,
            },
          });
          await emitEvent(tx, {
            type: "audience.updated",
            organizationId: m.orgId,
            payload: { audienceId: a.id },
            actor: actorOf(m.auth),
            entity: { type: "audience", id: a.id },
          });
          return (await audienceViews(tx, [updated]))[0]!;
        });
      },
    );

    app.delete(
      "/audiences/:id",
      {
        schema: {
          tags,
          summary: "Archive an audience (not while a campaign that uses it is waiting or running)",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "audiences.manage");
        await db.withMember(m, async (tx) => {
          const a = await loadAudience(tx, req.params.id);
          assertCanChange(m, a, canManage(m));
          const busy = await tx.campaign.count({
            where: {
              audienceId: a.id,
              status: { in: ["PENDING_APPROVAL", "SCHEDULED", "RUNNING", "PAUSED"] },
            },
          });
          if (busy) throw new AppError(ErrorCode.CONFLICT);
          await tx.audience.update({ where: { id: a.id }, data: { archivedAt: new Date() } });
          await emitEvent(tx, {
            type: "audience.updated",
            organizationId: m.orgId,
            payload: { audienceId: a.id },
            actor: actorOf(m.auth),
            entity: { type: "audience", id: a.id },
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/audiences/:id/list",
      {
        schema: {
          tags,
          summary:
            "Upload a CSV list (a 'phone' or 'email' column). Rows are matched to contacts you can see; others are reported, never created.",
          params: idParamsSchema,
          response: {
            200: z.object({
              rows: z.number().int(),
              matched: z.number().int(),
              added: z.number().int(),
              unmatched: z.number().int(),
              invalid: z.number().int(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "audiences.manage");
        const file = await req.file({ limits: { fileSize: LIST_MAX_BYTES, files: 1 } });
        if (!file) throw new AppError(ErrorCode.VALIDATION_FAILED);
        const buf = await file.toBuffer();
        if (file.file.truncated) throw new AppError(ErrorCode.PAYLOAD_TOO_LARGE);
        const { headers, rows } = parseCsvWithHeaders(buf.toString("utf8"));
        const lower = headers.map((h) => h.trim().toLowerCase());
        const phoneCol = lower.findIndex((h) => ["phone", "mobile", "phone number"].includes(h));
        const emailCol = lower.findIndex((h) => ["email", "e-mail", "email address"].includes(h));
        if ((phoneCol < 0 && emailCol < 0) || !rows.length || rows.length > LIST_MAX_ROWS) {
          throw new AppError(ErrorCode.IMPORT_INVALID, {
            details: {
              problem: rows.length > LIST_MAX_ROWS ? "TOO_MANY_ROWS" : "NO_PHONE_OR_EMAIL",
            },
          });
        }
        const phones = new Set<string>();
        const emails = new Set<string>();
        let invalid = 0;
        for (const r of rows) {
          const phone = phoneCol >= 0 ? (r[phoneCol] ?? "").trim() : "";
          const email = emailCol >= 0 ? (r[emailCol] ?? "").trim().toLowerCase() : "";
          const normal = phone ? normalizePhone(phone) : null;
          if (normal) phones.add(normal);
          else if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) emails.add(email);
          else invalid++;
        }
        return db.withMember(m, async (tx) => {
          const a = await loadAudience(tx, req.params.id);
          if (a.kind !== "LIST") throw new AppError(ErrorCode.CONFLICT);
          assertCanChange(m, a, canManage(m));
          // Matched as the uploader: contacts outside their record scope are not found.
          const [byPhone, byEmail] = await Promise.all([
            tx.contactPhone.findMany({
              where: { e164: { in: [...phones] }, contact: { mergedIntoId: null } },
              select: { contactId: true },
            }),
            tx.contactEmail.findMany({
              where: { email: { in: [...emails] }, contact: { mergedIntoId: null } },
              select: { contactId: true },
            }),
          ]);
          const ids = [...new Set([...byPhone, ...byEmail].map((x) => x.contactId))];
          let added = 0;
          for (let i = 0; i < ids.length; i += 1000) {
            const r = await tx.audienceMember.createMany({
              data: ids.slice(i, i + 1000).map((contactId) => ({
                organizationId: m.orgId,
                audienceId: a.id,
                contactId,
              })),
              skipDuplicates: true,
            });
            added += r.count;
          }
          await emitEvent(tx, {
            type: "audience.updated",
            organizationId: m.orgId,
            payload: { audienceId: a.id },
            actor: actorOf(m.auth),
            entity: { type: "audience", id: a.id },
          });
          const matched = byPhone.length + byEmail.length;
          return {
            rows: rows.length,
            matched: ids.length,
            added,
            unmatched: Math.max(0, phones.size + emails.size - matched),
            invalid,
          };
        });
      },
    );

    app.post(
      "/audiences/:id/eligibility",
      {
        schema: {
          tags,
          summary:
            "Who can be reached, per channel: blocked counts by reason and a sample of 20 (judged at the first allowed sending time)",
          params: idParamsSchema,
          body: eligibilityBodySchema,
          response: { 200: eligibilitySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        const b = req.body;
        const { audience, excludes } = await db.withMember(m, async (tx) => {
          const audience = await loadAudience(tx, req.params.id);
          const ids = [...new Set([...audience.excludeAudienceIds, ...b.excludeAudienceIds])];
          const excludes = await tx.audience.findMany({ where: { id: { in: ids } } });
          return { audience, excludes };
        });
        const result = await eligibilityPreview(db, m.orgId, {
          audience: audienceOf(audience),
          excludeAudiences: excludes.map(audienceOf),
          channels: b.channels,
          purpose: b.purpose,
          campaignId: b.campaignId ?? null,
          startAt: b.startAt ? new Date(b.startAt) : new Date(),
          allowedDays: b.allowedDays,
        });
        return {
          ...result,
          channels: result.channels.map((c) => ({
            ...c,
            channel: c.channel as (typeof b.channels)[number],
          })),
        };
      },
    );
  };

export const canManage = (m: MemberAuth) => hasPermission(m.role, "campaigns.manage");

async function assertExclusions(tx: TenantTx, ids: string[], self: string | null) {
  if (self && ids.includes(self)) throw new AppError(ErrorCode.VALIDATION_FAILED);
  if (!ids.length) return;
  const n = await tx.audience.count({ where: { id: { in: ids }, archivedAt: null } });
  if (n !== new Set(ids).size) throw new AppError(ErrorCode.NOT_FOUND);
}
