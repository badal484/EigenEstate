import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  campaignResults,
  emitEvent,
  emergencyStopOn,
  maskPhone,
  outboundSettings,
  pauseCampaign,
  sendNotification,
  type TenantTx,
} from "@eigen/db";
import { Prisma, type Campaign } from "@prisma/client";
import {
  AppError,
  campaignBodySchema,
  campaignResultsSchema,
  campaignSchema,
  emailFromText,
  ENROLLMENT_STATUSES,
  ErrorCode,
  idParamsSchema,
  isSupportedLocale,
  renderText,
  type TemplateVariable,
  toCsv,
  VOICE_GOAL_PURPOSE,
} from "@eigen/shared";
import { actorOf, requireMember, type MemberAuth } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found, userNames } from "../crm/common.ts";
import { sampleValues } from "../notify/templates.ts";
import { tags } from "./audiences.ts";

type Body = z.infer<typeof campaignBodySchema>;
type Problem = { path: string; message: string };

/** The fields a second person approves. Changing any of them needs a new approval. */
const APPROVED_FIELDS = [
  "name",
  "purpose",
  "serviceReason",
  "channels",
  "variants",
  "templateValues",
  "voiceGoal",
  "voiceContext",
  "audienceId",
  "startAt",
  "endAt",
  "allowedDays",
  "budgetMinor",
] as const;

export function approvalSnapshot(c: Campaign): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of APPROVED_FIELDS) {
    const v = c[k];
    out[k] =
      v instanceof Date ? v.toISOString() : typeof v === "bigint" ? v.toString() : (v ?? null);
  }
  return JSON.parse(JSON.stringify(out)) as Record<string, unknown>;
}

/** JSON with sorted keys: the database stores JSON objects in its own key order. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}
export const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** Checks the rules that need the database or several fields together. */
export async function campaignProblems(tx: TenantTx, b: Body): Promise<Problem[]> {
  const problems: Problem[] = [];
  const voice = b.channels.includes("VOICE");
  if (b.purpose === "SERVICE" && !b.serviceReason) {
    problems.push({ path: "serviceReason", message: "REQUIRED" });
  }
  if (new Set(b.channels).size !== b.channels.length) {
    problems.push({ path: "channels", message: "DUPLICATE" });
  }
  if (voice) {
    // Voice campaigns are voice only (ADR 0040): one goal, one call per contact.
    if (b.channels.length !== 1) problems.push({ path: "channels", message: "VOICE_ONLY" });
    if (!b.voiceGoal) problems.push({ path: "voiceGoal", message: "REQUIRED" });
    else if (VOICE_GOAL_PURPOSE[b.voiceGoal] === "MARKETING" && b.purpose !== "MARKETING") {
      problems.push({ path: "voiceGoal", message: "PURPOSE_MISMATCH" });
    }
    if (b.variants.length) problems.push({ path: "variants", message: "NOT_FOR_VOICE" });
  } else {
    if (b.voiceGoal) problems.push({ path: "voiceGoal", message: "VOICE_ONLY" });
    if (!b.variants.length) problems.push({ path: "variants", message: "REQUIRED" });
    if (b.variants.length && b.variants.reduce((a, v) => a + v.percent, 0) !== 100) {
      problems.push({ path: "variants", message: "PERCENT_SUM_100" });
    }
    if (new Set(b.variants.map((v) => v.key)).size !== b.variants.length) {
      problems.push({ path: "variants", message: "DUPLICATE" });
    }
    const keys = [...new Set(b.variants.map((v) => v.templateKey))];
    const templates = await tx.messageTemplate.findMany({
      where: { key: { in: keys }, archivedAt: null },
    });
    for (const key of keys) {
      const t = templates.find((x) => x.key === key);
      if (!t) problems.push({ path: "variants", message: `TEMPLATE_NOT_FOUND:${key}` });
      else if (t.purpose === "MARKETING" && b.purpose === "SERVICE") {
        problems.push({ path: "variants", message: `TEMPLATE_IS_MARKETING:${key}` });
      }
    }
  }
  if (b.endAt && Date.parse(b.endAt) <= Date.parse(b.startAt)) {
    problems.push({ path: "endAt", message: "BEFORE_START" });
  }
  if (Number.isNaN(Date.parse(b.startAt))) problems.push({ path: "startAt", message: "INVALID" });
  const audience = await tx.audience.findFirst({ where: { id: b.audienceId, archivedAt: null } });
  if (!audience) problems.push({ path: "audienceId", message: "NOT_FOUND" });
  return problems;
}

function dataOf(b: Body) {
  return {
    name: b.name,
    purpose: b.purpose,
    serviceReason: b.purpose === "SERVICE" ? b.serviceReason : null,
    channels: b.channels,
    variants: b.variants as unknown as Prisma.InputJsonValue,
    templateValues: b.templateValues as Prisma.InputJsonValue,
    voiceGoal: b.voiceGoal,
    voiceContext: b.voiceGoal ? b.voiceContext : null,
    audienceId: b.audienceId,
    startAt: new Date(b.startAt),
    endAt: b.endAt ? new Date(b.endAt) : null,
    allowedDays: [...new Set(b.allowedDays)].sort(),
    perMinute: b.perMinute,
    budgetMinor: b.budgetMinor === null ? null : BigInt(b.budgetMinor),
  };
}

export async function campaignViews(tx: TenantTx, rows: Campaign[]) {
  const names = await userNames(
    tx,
    rows.flatMap((r) => [r.createdByUserId, r.approvedByUserId]),
  );
  const counts = await tx.campaignEnrollment.groupBy({
    by: ["campaignId", "status"],
    where: { campaignId: { in: rows.map((r) => r.id) } },
    _count: { _all: true },
  });
  const person = (id: string | null) => (id && names.has(id) ? { id, name: names.get(id)! } : null);
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    purpose: c.purpose as "MARKETING" | "SERVICE",
    serviceReason: c.serviceReason,
    channels: c.channels as Body["channels"],
    variants: c.variants as Body["variants"],
    templateValues: (c.templateValues ?? {}) as Record<string, string>,
    voiceGoal: c.voiceGoal as Body["voiceGoal"],
    voiceContext: c.voiceContext,
    audienceId: c.audienceId,
    startAt: c.startAt.toISOString(),
    endAt: c.endAt?.toISOString() ?? null,
    allowedDays: c.allowedDays,
    perMinute: c.perMinute,
    budgetMinor: c.budgetMinor?.toString() ?? null,
    status: c.status,
    pausedReason: c.pausedReason,
    spentMinor: c.spentMinor.toString(),
    createdBy: person(c.createdByUserId),
    approvedBy: person(c.approvedByUserId),
    approvedAt: c.approvedAt?.toISOString() ?? null,
    submittedAt: c.submittedAt?.toISOString() ?? null,
    launchedAt: c.launchedAt?.toISOString() ?? null,
    finishedAt: c.finishedAt?.toISOString() ?? null,
    counts: Object.fromEntries(
      counts.filter((x) => x.campaignId === c.id).map((x) => [x.status, x._count._all]),
    ),
    createdAt: c.createdAt.toISOString(),
  }));
}

const one = async (tx: TenantTx, c: Campaign) => (await campaignViews(tx, [c]))[0]!;

async function emit(
  tx: TenantTx,
  m: MemberAuth,
  type:
    | "campaign.created"
    | "campaign.updated"
    | "campaign.submitted"
    | "campaign.resumed"
    | "campaign.results_exported",
  campaignId: string,
) {
  await emitEvent(tx, {
    type,
    organizationId: m.orgId,
    payload: { campaignId },
    actor: actorOf(m.auth),
    entity: { type: "campaign", id: campaignId },
  });
}

/** Moves every waiting enrollment of a stopped campaign to SKIPPED, with its history row. */
async function cancelWaiting(tx: TenantTx, campaignId: string): Promise<number> {
  let n = 0;
  for (const from of ["PENDING", "SCHEDULED"] as const) {
    const rows = await tx.$queryRaw<Array<{ count: bigint }>>`
      WITH moved AS (
        UPDATE campaign_enrollments
           SET status = 'SKIPPED', reason = 'CAMPAIGN_STOPPED', finished_at = now(),
               next_attempt_at = NULL
         WHERE campaign_id = ${campaignId}::uuid AND status = ${from}::"CampaignEnrollmentStatus"
        RETURNING id, organization_id, campaign_id, contact_id
      ), logged AS (
        INSERT INTO campaign_enrollment_events
          (organization_id, enrollment_id, campaign_id, contact_id, from_status, to_status, reason)
        SELECT organization_id, id, campaign_id, contact_id, ${from}::"CampaignEnrollmentStatus",
               'SKIPPED', 'CAMPAIGN_STOPPED'
          FROM moved
        RETURNING 1
      )
      SELECT count(*) AS count FROM logged`;
    n += Number(rows[0]?.count ?? 0);
  }
  return n;
}

export const campaignRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    const load = async (tx: TenantTx, id: string) =>
      found(await tx.campaign.findUnique({ where: { id } }));

    app.get(
      "/campaigns",
      {
        schema: {
          tags,
          summary: "Campaigns, newest first",
          response: { 200: z.array(campaignSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) =>
          campaignViews(
            tx,
            await tx.campaign.findMany({ orderBy: { createdAt: "desc" }, take: 200 }),
          ),
        );
      },
    );

    app.get(
      "/campaigns/:id",
      {
        schema: {
          tags,
          summary: "One campaign",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) => one(tx, await load(tx, req.params.id)));
      },
    );

    app.post(
      "/campaigns",
      {
        schema: {
          tags,
          summary: "Build a campaign (saved as a draft)",
          body: campaignBodySchema,
          response: { 201: campaignSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "campaigns.manage");
        const view = await db.withMember(m, async (tx) => {
          const problems = await campaignProblems(tx, req.body);
          if (problems.length)
            throw new AppError(ErrorCode.CAMPAIGN_INVALID, { details: problems });
          const c = await tx.campaign.create({
            data: { organizationId: m.orgId, createdByUserId: m.userId, ...dataOf(req.body) },
          });
          await emit(tx, m, "campaign.created", c.id);
          return one(tx, c);
        });
        return reply.status(201).send(view);
      },
    );

    app.put(
      "/campaigns/:id",
      {
        schema: {
          tags,
          summary: "Change a draft (a campaign waiting for approval goes back to draft)",
          params: idParamsSchema,
          body: campaignBodySchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (!["DRAFT", "PENDING_APPROVAL"].includes(c.status)) {
            throw new AppError(ErrorCode.CAMPAIGN_NOT_EDITABLE);
          }
          const problems = await campaignProblems(tx, req.body);
          if (problems.length)
            throw new AppError(ErrorCode.CAMPAIGN_INVALID, { details: problems });
          const done = await tx.campaign.updateMany({
            where: { id: c.id, status: c.status },
            data: {
              ...dataOf(req.body),
              status: "DRAFT",
              submittedAt: null,
              approvedByUserId: null,
              approvedAt: null,
              approvalSnapshot: Prisma.DbNull,
            },
          });
          if (!done.count) throw new AppError(ErrorCode.VERSION_CONFLICT);
          await emit(tx, m, "campaign.updated", c.id);
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/submit",
      {
        schema: {
          tags,
          summary: "Ask for approval (a second person with campaigns.approve)",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (c.status !== "DRAFT") throw new AppError(ErrorCode.CAMPAIGN_STATE);
          const problems = await campaignProblems(tx, bodyOf(c));
          if (problems.length)
            throw new AppError(ErrorCode.CAMPAIGN_INVALID, { details: problems });
          await tx.campaign.update({
            where: { id: c.id },
            data: { status: "PENDING_APPROVAL", submittedAt: new Date() },
          });
          await emit(tx, m, "campaign.submitted", c.id);
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/approve",
      {
        schema: {
          tags,
          summary:
            "Approve a submitted campaign. For SERVICE campaigns this confirms the service reason.",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.approve");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (c.status !== "PENDING_APPROVAL") throw new AppError(ErrorCode.CAMPAIGN_STATE);
          const now = new Date();
          await tx.campaign.update({
            where: { id: c.id },
            data: {
              approvedByUserId: m.userId,
              approvedAt: now,
              approvalSnapshot: approvalSnapshot(c) as Prisma.InputJsonValue,
            },
          });
          await emitEvent(tx, {
            type: "campaign.approved",
            organizationId: m.orgId,
            payload: { campaignId: c.id, approvedByUserId: m.userId },
            actor: actorOf(m.auth),
            entity: { type: "campaign", id: c.id },
          });
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/send-back",
      {
        schema: {
          tags,
          summary: "Send a campaign back to its builder as a draft (not approved)",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.approve");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (c.status !== "PENDING_APPROVAL") throw new AppError(ErrorCode.CAMPAIGN_STATE);
          await tx.campaign.update({
            where: { id: c.id },
            data: {
              status: "DRAFT",
              submittedAt: null,
              approvedByUserId: null,
              approvedAt: null,
              approvalSnapshot: Prisma.DbNull,
            },
          });
          await emit(tx, m, "campaign.updated", c.id);
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/launch",
      {
        schema: {
          tags,
          summary:
            "Launch a campaign from draft or pending approval: it starts at its start time, inside the calling window",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (c.status !== "DRAFT" && c.status !== "PENDING_APPROVAL") {
            throw new AppError(ErrorCode.CAMPAIGN_STATE);
          }
          const problems = await campaignProblems(tx, bodyOf(c));
          if (problems.length) {
            throw new AppError(ErrorCode.CAMPAIGN_INVALID, { details: problems });
          }
          if (c.approvedByUserId && !sameJson(c.approvalSnapshot, approvalSnapshot(c))) {
            throw new AppError(ErrorCode.APPROVAL_REQUIRED);
          }
          const settings = await outboundSettings(tx, m.orgId);
          if (settings.stopAll || (await emergencyStopOn(tx))) {
            throw new AppError(ErrorCode.OUTBOUND_STOPPED);
          }
          const done = await tx.campaign.updateMany({
            where: { id: c.id, status: { in: ["DRAFT", "PENDING_APPROVAL"] } },
            data: { status: "SCHEDULED", launchedAt: new Date() },
          });
          if (!done.count) throw new AppError(ErrorCode.VERSION_CONFLICT);
          await emit(tx, m, "campaign.updated", c.id);
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/test",
      {
        schema: {
          tags,
          summary:
            "Test send to me: each variant's message, by email, with example values (voice: use the voice test page)",
          params: idParamsSchema,
          response: { 200: z.object({ sent: z.number().int() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (c.channels.includes("VOICE")) throw new AppError(ErrorCode.CAMPAIGN_STATE);
          const org = await tx.organization.findUniqueOrThrow({ where: { id: m.orgId } });
          const userLocale = m.auth.user.locale;
          const ids: string[] = [];
          for (const v of c.variants as Body["variants"]) {
            const t = await tx.messageTemplate.findFirst({ where: { key: v.templateKey } });
            if (!t) continue;
            const versions = await tx.templateVersion.findMany({
              where: { templateId: t.id, status: "APPROVED" },
              orderBy: { version: "desc" },
            });
            const pick =
              versions.find((x) => x.locale === userLocale) ??
              versions.find((x) => x.locale === "en") ??
              versions[0];
            if (!pick) continue;
            const variables = (pick.variables as unknown as TemplateVariable[]) ?? [];
            const locale = isSupportedLocale(pick.locale) ? pick.locale : "en";
            const values = sampleValues(variables, {
              ...((c.templateValues ?? {}) as Record<string, string>),
              company: org.name,
              name: m.auth.user.name,
            });
            let text: string;
            try {
              text = renderText(pick.body, values, variables, locale);
            } catch {
              throw new AppError(ErrorCode.TEMPLATE_INVALID);
            }
            const subject = `[TEST ${c.name} · ${v.key} · ${pick.channel}] ${
              pick.subject ? renderText(pick.subject, values, variables, locale) : t.name
            }`;
            const built = emailFromText({ subject, text, locale, companyName: org.name });
            const sent = await sendNotification(tx, {
              organizationId: m.orgId,
              recipient: { type: "USER", userId: m.userId },
              purpose: "SERVICE",
              content: { locale, ...built },
              contentKey: `campaign-test:${t.key}`,
              idempotencyKey: `campaign-test:${c.id}:${v.key}:${m.userId}:${Date.now()}`,
              createdByUserId: m.userId,
            });
            ids.push(sent.message.id);
          }
          if (ids.length) {
            await emitEvent(tx, {
              type: "campaign.test_sent",
              organizationId: m.orgId,
              payload: { campaignId: c.id, messageIds: ids },
              actor: actorOf(m.auth),
              entity: { type: "campaign", id: c.id },
            });
          }
          return { sent: ids.length };
        });
      },
    );

    app.post(
      "/campaigns/:id/pause",
      {
        schema: {
          tags,
          summary: "Pause",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (!(await pauseCampaign(tx, c, "MANUAL", actorOf(m.auth)))) {
            throw new AppError(ErrorCode.CAMPAIGN_STATE);
          }
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/resume",
      {
        schema: {
          tags,
          summary: "Resume a paused campaign (after an automatic pause, fix the cause first)",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (c.status !== "PAUSED") throw new AppError(ErrorCode.CAMPAIGN_STATE);
          const settings = await outboundSettings(tx, m.orgId);
          if (settings.stopAll || (await emergencyStopOn(tx))) {
            throw new AppError(ErrorCode.OUTBOUND_STOPPED);
          }
          await tx.campaign.update({
            where: { id: c.id },
            data: { status: c.launchStats ? "RUNNING" : "SCHEDULED", pausedReason: null },
          });
          await emit(tx, m, "campaign.resumed", c.id);
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/stop",
      {
        schema: {
          tags,
          summary: "Stop for good: nobody else is contacted (calls already ringing finish)",
          params: idParamsSchema,
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          const done = await tx.campaign.updateMany({
            where: {
              id: c.id,
              status: { in: ["DRAFT", "PENDING_APPROVAL", "SCHEDULED", "RUNNING", "PAUSED"] },
            },
            data: { status: "STOPPED", finishedAt: new Date() },
          });
          if (!done.count) throw new AppError(ErrorCode.CAMPAIGN_STATE);
          const cancelled = await cancelWaiting(tx, c.id);
          await emitEvent(tx, {
            type: "campaign.stopped",
            organizationId: m.orgId,
            payload: { campaignId: c.id, cancelled },
            actor: actorOf(m.auth),
            entity: { type: "campaign", id: c.id },
          });
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.post(
      "/campaigns/:id/speed",
      {
        schema: {
          tags,
          summary: "Change the speed (contacts per minute), also while running",
          params: idParamsSchema,
          body: z.object({ perMinute: z.number().int().min(1).max(600) }),
          response: { 200: campaignSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.manage");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          if (["STOPPED", "COMPLETED"].includes(c.status)) {
            throw new AppError(ErrorCode.CAMPAIGN_STATE);
          }
          await tx.campaign.update({
            where: { id: c.id },
            data: { perMinute: req.body.perMinute },
          });
          await emitEvent(tx, {
            type: "campaign.speed_changed",
            organizationId: m.orgId,
            payload: { campaignId: c.id, perMinute: req.body.perMinute },
            actor: actorOf(m.auth),
            entity: { type: "campaign", id: c.id },
          });
          return one(tx, await load(tx, c.id));
        });
      },
    );

    app.get(
      "/campaigns/:id/results",
      {
        schema: {
          tags,
          summary:
            "Results: counts, cost, per language and per variant, last-touch attribution (rule included)",
          params: idParamsSchema,
          response: { 200: campaignResultsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          const r = await campaignResults(tx, m.orgId, c.id);
          const stats = (c.launchStats ?? null) as {
            audienceSize?: number;
            enrolled?: number;
          } | null;
          return {
            ...r,
            spentMinor: c.spentMinor.toString(),
            budgetMinor: c.budgetMinor?.toString() ?? null,
            audienceSize: stats?.audienceSize ?? null,
            enrolled: stats?.enrolled ?? null,
          };
        });
      },
    );

    app.get(
      "/campaigns/:id/enrollments",
      {
        schema: {
          tags,
          summary: "Contacts in the campaign and what happened to each (50 per page)",
          params: idParamsSchema,
          querystring: z.object({
            status: z.enum(ENROLLMENT_STATUSES).optional(),
            cursor: z.uuid().optional(),
          }),
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.uuid(),
                  contactId: z.uuid(),
                  name: z.string(),
                  status: z.enum(ENROLLMENT_STATUSES),
                  reason: z.string().nullable(),
                  channel: z.string().nullable(),
                  variant: z.string().nullable(),
                  locale: z.string().nullable(),
                  attempts: z.number().int(),
                  nextAttemptAt: z.string().nullable(),
                  finishedAt: z.string().nullable(),
                }),
              ),
              nextCursor: z.uuid().nullable(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          const rows = await tx.campaignEnrollment.findMany({
            where: {
              campaignId: c.id,
              ...(req.query.status ? { status: req.query.status } : {}),
              ...(req.query.cursor ? { id: { gt: req.query.cursor } } : {}),
            },
            orderBy: { id: "asc" },
            take: 51,
          });
          const page = rows.slice(0, 50);
          const contacts = await tx.contact.findMany({
            where: { id: { in: page.map((r) => r.contactId) } },
            select: { id: true, name: true },
          });
          const names = new Map(contacts.map((x) => [x.id, x.name]));
          return {
            items: page.map((r) => ({
              id: r.id,
              contactId: r.contactId,
              name: names.get(r.contactId) ?? "—",
              status: r.status,
              reason: r.reason,
              channel: r.channel,
              variant: r.variant,
              locale: r.locale,
              attempts: r.attempts,
              nextAttemptAt: r.nextAttemptAt?.toISOString() ?? null,
              finishedAt: r.finishedAt?.toISOString() ?? null,
            })),
            nextCursor: rows.length > 50 ? page[page.length - 1]!.id : null,
          };
        });
      },
    );

    app.get(
      "/campaigns/:id/export.csv",
      {
        schema: {
          tags,
          summary: "Results as CSV (phone numbers partly hidden; the download is recorded)",
          params: idParamsSchema,
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "campaigns.export");
        const csv = await db.withMember(m, async (tx) => {
          const c = await load(tx, req.params.id);
          const rows = await tx.campaignEnrollment.findMany({
            where: { campaignId: c.id },
            orderBy: { createdAt: "asc" },
            take: 100_000,
          });
          const ids = rows.map((r) => r.contactId);
          const [contacts, phones] = await Promise.all([
            tx.contact.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
            tx.contactPhone.findMany({
              where: { contactId: { in: ids }, isPrimary: true },
              select: { contactId: true, e164: true },
            }),
          ]);
          const names = new Map(contacts.map((x) => [x.id, x.name]));
          const phoneOf = new Map(phones.map((p) => [p.contactId, p.e164]));
          await emit(tx, m, "campaign.results_exported", c.id);
          return toCsv(
            [
              "contact",
              "phone",
              "status",
              "reason",
              "channel",
              "variant",
              "language",
              "attempts",
              "cost_paise",
              "finished_at",
            ],
            rows.map((r) => [
              names.get(r.contactId) ?? "",
              maskPhone(phoneOf.get(r.contactId)),
              r.status,
              r.reason ?? "",
              r.channel ?? "",
              r.variant ?? "",
              r.locale ?? "",
              r.attempts,
              r.costMinor.toString(),
              r.finishedAt?.toISOString() ?? "",
            ]),
          );
        });
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header(
            "content-disposition",
            `attachment; filename="campaign-${req.params.id.slice(0, 8)}.csv"`,
          )
          .send(csv);
      },
    );
  };

function bodyOf(c: Campaign): Body {
  return campaignBodySchema.parse({
    name: c.name,
    purpose: c.purpose,
    serviceReason: c.serviceReason,
    channels: c.channels,
    variants: c.variants,
    templateValues: c.templateValues,
    voiceGoal: c.voiceGoal,
    voiceContext: c.voiceContext,
    audienceId: c.audienceId,
    startAt: c.startAt.toISOString(),
    endAt: c.endAt?.toISOString() ?? null,
    allowedDays: c.allowedDays,
    perMinute: c.perMinute,
    budgetMinor: c.budgetMinor?.toString() ?? null,
  });
}

/** Tells the people who can approve (other than the builder) that a campaign is waiting. */
