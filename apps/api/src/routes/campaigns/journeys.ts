import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  companyNowFor,
  createJourneyVersion,
  emitEvent,
  exitEnrollment,
  journeyResults,
  journeyStepsSchema,
  moveEnrollmentsToCurrent,
  stopJourney,
  type TenantTx,
} from "@eigen/db";
import type { Journey, Prisma } from "@prisma/client";
import {
  AppError,
  ErrorCode,
  idParamsSchema,
  type JourneyExit,
  type JourneyStep,
  journeyBodySchema,
  journeyPersonSchema,
  journeyResultsSchema,
  journeySchema,
  type JourneyTrigger,
  VOICE_GOAL_PURPOSE,
  allSteps,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import { tags } from "./audiences.ts";

type Body = z.infer<typeof journeyBodySchema>;

/** Rules that need several fields together or the database. */
async function journeyProblems(tx: TenantTx, b: Body) {
  const problems: Array<{ path: string; message: string }> = [];
  const steps = allSteps(b.steps);
  const ids = steps.map((s) => s.id);
  if (new Set(ids).size !== ids.length)
    problems.push({ path: "steps", message: "DUPLICATE_STEP_ID" });
  const keys = [
    ...new Set(steps.flatMap((s) => (s.type === "SEND_TEMPLATE" ? [s.templateKey] : []))),
  ];
  const templates = await tx.messageTemplate.findMany({
    where: { key: { in: keys }, archivedAt: null },
  });
  for (const key of keys) {
    const t = templates.find((x) => x.key === key);
    if (!t) problems.push({ path: "steps", message: `TEMPLATE_NOT_FOUND:${key}` });
    else if (t.purpose === "MARKETING" && b.purpose === "SERVICE") {
      problems.push({ path: "steps", message: `TEMPLATE_IS_MARKETING:${key}` });
    }
  }
  for (const s of steps) {
    if (
      s.type === "AI_CALL" &&
      VOICE_GOAL_PURPOSE[s.goal] === "MARKETING" &&
      b.purpose !== "MARKETING"
    ) {
      problems.push({ path: "steps", message: `GOAL_IS_MARKETING:${s.id}` });
    }
  }
  if (
    ["NO_REPLY", "DEAL_STUCK", "PAYMENT_DUE", "DEADLINE_DUE"].includes(b.trigger) &&
    b.triggerConfig.days === undefined
  ) {
    problems.push({ path: "triggerConfig.days", message: "REQUIRED" });
  }
  return problems;
}

async function views(tx: TenantTx, rows: Journey[]) {
  const versions = await tx.journeyVersion.findMany({
    where: { journeyId: { in: rows.map((r) => r.id) } },
    orderBy: { version: "desc" },
  });
  const active = await tx.journeyEnrollment.groupBy({
    by: ["versionId"],
    where: { journeyId: { in: rows.map((r) => r.id) }, status: "ACTIVE" },
    _count: { _all: true },
  });
  const activeBy = new Map(active.map((a) => [a.versionId, a._count._all]));
  return rows.map((j) => {
    const mine = versions.filter((v) => v.journeyId === j.id);
    const current = mine.find((v) => v.id === j.currentVersionId) ?? null;
    return {
      id: j.id,
      name: j.name,
      trigger: j.trigger as JourneyTrigger,
      triggerConfig: (j.triggerConfig ?? {}) as Record<string, unknown>,
      purpose: j.purpose as "MARKETING" | "SERVICE",
      status: j.status,
      priority: j.priority,
      starterKey: j.starterKey,
      pausedReason: j.pausedReason,
      version: current
        ? {
            id: current.id,
            version: current.version,
            steps: journeyStepsSchema.parse(current.steps) as JourneyStep[],
            exitRules: current.exitRules as JourneyExit[],
          }
        : null,
      versions: mine.map((v) => ({
        id: v.id,
        version: v.version,
        createdAt: v.createdAt.toISOString(),
        active: activeBy.get(v.id) ?? 0,
      })),
      active: mine.reduce((a, v) => a + (activeBy.get(v.id) ?? 0), 0),
      createdAt: j.createdAt.toISOString(),
    };
  });
}

const one = async (tx: TenantTx, j: Journey) => (await views(tx, [j]))[0]!;

export const journeyRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const load = async (tx: TenantTx, id: string) =>
      found(await tx.journey.findUnique({ where: { id } }));

    app.get(
      "/journeys",
      {
        schema: { tags, summary: "Follow-up journeys", response: { 200: z.array(journeySchema) } },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) =>
          views(
            tx,
            await tx.journey.findMany({ orderBy: [{ priority: "desc" }, { createdAt: "asc" }] }),
          ),
        );
      },
    );

    app.get(
      "/journeys/:id",
      {
        schema: {
          tags,
          summary: "One journey",
          params: idParamsSchema,
          response: { 200: journeySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) => one(tx, await load(tx, req.params.id)));
      },
    );

    app.post(
      "/journeys",
      {
        schema: {
          tags,
          summary: "Build a journey (starts OFF)",
          body: journeyBodySchema,
          response: { 201: journeySchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "journeys.manage");
        const b = req.body;
        const view = await db.withMember(m, async (tx) => {
          const problems = await journeyProblems(tx, b);
          if (problems.length)
            throw new AppError(ErrorCode.CAMPAIGN_INVALID, { details: problems });
          const j = await tx.journey.create({
            data: {
              organizationId: m.orgId,
              name: b.name,
              trigger: b.trigger,
              triggerConfig: b.triggerConfig as Prisma.InputJsonValue,
              purpose: b.purpose,
              priority: b.priority,
              status: "OFF",
              createdByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "journey.created",
            organizationId: m.orgId,
            payload: { journeyId: j.id },
            actor: actorOf(m.auth),
            entity: { type: "journey", id: j.id },
          });
          await createJourneyVersion(tx, j, b.steps, b.exitRules, m.userId, actorOf(m.auth));
          return one(tx, await load(tx, j.id));
        });
        return reply.status(201).send(view);
      },
    );

    app.put(
      "/journeys/:id",
      {
        schema: {
          tags,
          summary:
            "Edit a journey. Changed steps or exits make a NEW version; people already inside stay on theirs.",
          params: idParamsSchema,
          body: journeyBodySchema,
          response: { 200: journeySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "journeys.manage");
        const b = req.body;
        return db.withMember(m, async (tx) => {
          const j = await load(tx, req.params.id);
          const problems = await journeyProblems(tx, b);
          if (problems.length)
            throw new AppError(ErrorCode.CAMPAIGN_INVALID, { details: problems });
          await tx.journey.update({
            where: { id: j.id },
            data: {
              name: b.name,
              trigger: b.trigger,
              triggerConfig: b.triggerConfig as Prisma.InputJsonValue,
              purpose: b.purpose,
              priority: b.priority,
            },
          });
          const current = j.currentVersionId
            ? await tx.journeyVersion.findUnique({ where: { id: j.currentVersionId } })
            : null;
          const changed =
            !current ||
            JSON.stringify(current.steps) !== JSON.stringify(journeyStepsSchema.parse(b.steps)) ||
            JSON.stringify(current.exitRules) !== JSON.stringify(b.exitRules);
          if (changed) {
            await createJourneyVersion(tx, j, b.steps, b.exitRules, m.userId, actorOf(m.auth));
          }
          return one(tx, await load(tx, j.id));
        });
      },
    );

    app.post(
      "/journeys/:id/status",
      {
        schema: {
          tags,
          summary: "Turn a journey on or off (off: everyone inside leaves it)",
          params: idParamsSchema,
          body: z.object({ status: z.enum(["ON", "OFF"]) }),
          response: { 200: journeySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "journeys.manage");
        return db.withMember(m, async (tx) => {
          const j = await load(tx, req.params.id);
          if (j.status === req.body.status) return one(tx, j);
          if (req.body.status === "ON" && !j.currentVersionId) {
            throw new AppError(ErrorCode.CAMPAIGN_INVALID);
          }
          await tx.journey.update({
            where: { id: j.id },
            data: { status: req.body.status, pausedReason: null },
          });
          if (req.body.status === "OFF") await stopJourney(tx, j.id, await companyNowFor(tx));
          await emitEvent(tx, {
            type: "journey.status_changed",
            organizationId: m.orgId,
            payload: { journeyId: j.id, status: req.body.status, reason: null },
            actor: actorOf(m.auth),
            entity: { type: "journey", id: j.id },
          });
          return one(tx, await load(tx, j.id));
        });
      },
    );

    app.post(
      "/journeys/:id/move-to-current",
      {
        schema: {
          tags,
          summary:
            "Move everyone inside to the current version (they continue at the same step, or at the start if it is gone)",
          params: idParamsSchema,
          response: { 200: z.object({ moved: z.number().int() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "journeys.migrate");
        return db.withMember(m, async (tx) => {
          const j = await load(tx, req.params.id);
          return { moved: await moveEnrollmentsToCurrent(tx, j.id, actorOf(m.auth)) };
        });
      },
    );

    app.get(
      "/journeys/:id/results",
      {
        schema: {
          tags,
          summary: "Per-step results, exits and last-touch attribution",
          params: idParamsSchema,
          response: { 200: journeyResultsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) => {
          const j = await load(tx, req.params.id);
          return journeyResults(tx, m.orgId, j.id);
        });
      },
    );

    app.get(
      "/journeys/:id/people",
      {
        schema: {
          tags,
          summary: "People inside the journey (and the last who left), newest first, in your scope",
          params: idParamsSchema,
          response: { 200: z.array(journeyPersonSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "campaigns.view");
        return db.withMember(m, async (tx) => {
          const j = await load(tx, req.params.id);
          const rows = await tx.journeyEnrollment.findMany({
            where: { journeyId: j.id },
            orderBy: [{ status: "asc" }, { enteredAt: "desc" }],
            take: 100,
          });
          const [people, versions] = await Promise.all([
            tx.contact.findMany({
              where: { id: { in: rows.map((r) => r.contactId) } },
              select: { id: true, name: true },
            }),
            tx.journeyVersion.findMany({
              where: { journeyId: j.id },
              select: { id: true, version: true },
            }),
          ]);
          const names = new Map(people.map((p) => [p.id, p.name]));
          const numbers = new Map(versions.map((v) => [v.id, v.version]));
          return rows.map((r) => ({
            id: r.id,
            contactId: r.contactId,
            contactName: names.get(r.contactId) ?? "",
            status: r.status,
            stepId: r.stepId,
            version: numbers.get(r.versionId) ?? 1,
            nextRunAt: r.nextRunAt?.toISOString() ?? null,
            exitReason: r.exitReason,
            enteredAt: r.enteredAt.toISOString(),
          }));
        });
      },
    );

    app.post(
      "/journeys/:id/people/:enrollmentId/remove",
      {
        schema: {
          tags,
          summary: "Take a person out of the journey by hand (recorded as REMOVED_BY_HAND)",
          params: z.object({ id: z.uuid(), enrollmentId: z.uuid() }),
          response: { 200: z.object({ removed: z.boolean() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "journeys.manage");
        return db.withMember(m, async (tx) => {
          const j = await load(tx, req.params.id);
          const e = found(
            await tx.journeyEnrollment.findFirst({
              where: { id: req.params.enrollmentId, journeyId: j.id },
            }),
          );
          const removed = await exitEnrollment(tx, e, "REMOVED_BY_HAND", await companyNowFor(tx));
          if (removed) {
            await emitEvent(tx, {
              type: "journey.person_removed",
              organizationId: m.orgId,
              payload: { journeyId: j.id, enrollmentId: e.id },
              actor: actorOf(m.auth),
              entity: { type: "journey", id: j.id },
            });
          }
          return { removed };
        });
      },
    );
  };
