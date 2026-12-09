import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  assignmentRuleBodySchema,
  assignmentRuleSchema,
  consentOnAddBodySchema,
  consentOnAddSchema,
  crmSettingsSchema,
  ErrorCode,
  idParamsSchema,
  memberCrmScopeBodySchema,
  okSchema,
  pipelineBodySchema,
  pipelineStageSchema,
  teamBodySchema,
  teamSchema,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertActiveMember, found } from "./common.ts";

const tags = ["crm-settings"];
const SETTINGS_FIELDS = Object.keys(crmSettingsSchema.shape) as Array<
  keyof z.infer<typeof crmSettingsSchema>
>;

/** CRM settings, teams, a member's CRM scope, pipeline stages and assignment rules. */
export const crmSettingsRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/crm/settings",
      { schema: { tags, summary: "CRM settings", response: { 200: crmSettingsSchema } } },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const s = await db.withMember(m, (tx) => tx.crmSettings.findFirst());
        const row = found(s);
        return Object.fromEntries(SETTINGS_FIELDS.map((k) => [k, row[k]])) as z.infer<
          typeof crmSettingsSchema
        >;
      },
    );

    app.put(
      "/crm/settings",
      {
        schema: {
          tags,
          summary: "Change CRM settings (contact rules, hold hours, protection window...)",
          body: crmSettingsSchema,
          response: { 200: crmSettingsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.settings.manage");
        const b = req.body;
        if (b.quietEndsMinute >= b.quietStartsMinute)
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        await db.withMember(m, async (tx) => {
          await tx.crmSettings.updateMany({ data: b });
          await emitEvent(tx, {
            type: "crm_settings.updated",
            organizationId: m.orgId,
            payload: { changedFields: SETTINGS_FIELDS },
            actor: actorOf(m.auth),
          });
        });
        return b;
      },
    );

    // ------------------------------------------- leads we add are consented (ADR 0072)

    const consentOnAddView = (s: {
      consentOnAdd: boolean;
      consentOnAddByUserId: string | null;
      consentOnAddAt: Date | null;
    }) => ({
      enabled: s.consentOnAdd,
      confirmedByUserId: s.consentOnAdd ? s.consentOnAddByUserId : null,
      confirmedAt: s.consentOnAdd ? (s.consentOnAddAt?.toISOString() ?? null) : null,
    });

    app.get(
      "/crm/settings/consent-on-add",
      {
        schema: {
          tags,
          summary: '"Leads we add are consented": on or off, who confirmed it and when',
          response: { 200: consentOnAddSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const s = found(await db.withMember(m, (tx) => tx.crmSettings.findFirst()));
        return consentOnAddView(s);
      },
    );

    app.put(
      "/crm/settings/consent-on-add",
      {
        schema: {
          tags,
          summary:
            'Turn "Leads we add are consented" on (owner only, with confirm: true) or off. ' +
            "Applies to contacts added from now on; never to existing ones.",
          body: consentOnAddBodySchema,
          response: { 200: consentOnAddSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.consent.on_add");
        const b = req.body;
        const actor = actorOf(m.auth);
        return db.withMember(m, async (tx) => {
          await tx.crmSettings.updateMany({
            data: b.enabled
              ? {
                  consentOnAdd: true,
                  consentOnAddByUserId: actor.userId ?? null,
                  consentOnAddAt: new Date(),
                }
              : { consentOnAdd: false },
          });
          await emitEvent(tx, {
            type: "crm_settings.updated",
            organizationId: m.orgId,
            payload: { changedFields: ["consentOnAdd"] },
            actor,
          });
          return consentOnAddView(found(await tx.crmSettings.findFirst()));
        });
      },
    );

    // ---------------------------------------------------------------- teams

    app.get(
      "/crm/teams",
      { schema: { tags, summary: "Teams", response: { 200: z.array(teamSchema) } } },
      async (req) => {
        const m = requireMember(req, "team.view");
        const teams = await db.withMember(m, (tx) =>
          tx.team.findMany({ include: { members: true }, orderBy: { name: "asc" } }),
        );
        return teams.map((t) => ({
          id: t.id,
          name: t.name,
          memberUserIds: t.members.map((x) => x.userId),
        }));
      },
    );

    const saveTeam = async (
      m: ReturnType<typeof requireMember>,
      body: z.infer<typeof teamBodySchema>,
      id?: string,
    ) =>
      db.withMember(m, async (tx) => {
        for (const u of body.memberUserIds) await assertActiveMember(tx, u);
        const team = id
          ? await tx.team.update({
              where: { id: found(await tx.team.findUnique({ where: { id } })).id },
              data: { name: body.name },
            })
          : await tx.team.create({ data: { organizationId: m.orgId, name: body.name } });
        await tx.teamMember.deleteMany({
          where: { teamId: team.id, userId: { notIn: body.memberUserIds } },
        });
        const existing = new Set(
          (await tx.teamMember.findMany({ where: { teamId: team.id } })).map((x) => x.userId),
        );
        const add = [...new Set(body.memberUserIds)].filter((u) => !existing.has(u));
        if (add.length) {
          await tx.teamMember.createMany({
            data: add.map((userId) => ({ organizationId: m.orgId, teamId: team.id, userId })),
          });
        }
        await emitEvent(
          tx,
          id
            ? {
                type: "team.updated",
                organizationId: m.orgId,
                payload: { teamId: team.id, memberUserIds: [...new Set(body.memberUserIds)] },
                actor: actorOf(m.auth),
              }
            : {
                type: "team.created",
                organizationId: m.orgId,
                payload: { teamId: team.id },
                actor: actorOf(m.auth),
              },
        );
        return { id: team.id, name: team.name, memberUserIds: [...new Set(body.memberUserIds)] };
      });

    app.post(
      "/crm/teams",
      {
        schema: {
          tags,
          summary: "Create a team",
          body: teamBodySchema,
          response: { 201: teamSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "teams.manage");
        return reply.status(201).send(await saveTeam(m, req.body));
      },
    );

    app.put(
      "/crm/teams/:id",
      {
        schema: {
          tags,
          summary: "Rename a team or change its members",
          params: idParamsSchema,
          body: teamBodySchema,
          response: { 200: teamSchema },
        },
      },
      async (req) => saveTeam(requireMember(req, "teams.manage"), req.body, req.params.id),
    );

    app.delete(
      "/crm/teams/:id",
      {
        schema: {
          tags,
          summary: "Delete a team",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "teams.manage");
        await db.withMember(m, async (tx) => {
          const team = found(await tx.team.findUnique({ where: { id: req.params.id } }));
          await emitEvent(tx, {
            type: "team.deleted",
            organizationId: m.orgId,
            payload: { teamId: team.id },
            actor: actorOf(m.auth),
          });
          await tx.team.delete({ where: { id: team.id } });
        });
        return { ok: true as const };
      },
    );

    app.patch(
      "/crm/members/:id/scope",
      {
        schema: {
          tags,
          summary: "A manager's record scope (whole company or their teams) or a partner's firm",
          params: idParamsSchema,
          body: memberCrmScopeBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "teams.manage");
        await db.withMember(m, async (tx) => {
          const target = found(await tx.membership.findUnique({ where: { id: req.params.id } }));
          const data: Prisma.MembershipUpdateInput = {};
          if (req.body.managerScope) data.managerScope = req.body.managerScope;
          if (req.body.channelPartnerFirmId !== undefined) {
            if (req.body.channelPartnerFirmId) {
              found(
                await tx.channelPartnerFirm.findUnique({
                  where: { id: req.body.channelPartnerFirmId },
                }),
              );
            }
            (data as { channelPartnerFirmId?: string | null }).channelPartnerFirmId =
              req.body.channelPartnerFirmId;
          }
          await tx.membership.update({ where: { id: target.id }, data });
          await emitEvent(tx, {
            type: "member.scope_changed",
            organizationId: m.orgId,
            payload: {
              membershipId: target.id,
              managerScope: req.body.managerScope ?? target.managerScope,
              channelPartnerFirmId:
                req.body.channelPartnerFirmId === undefined
                  ? target.channelPartnerFirmId
                  : req.body.channelPartnerFirmId,
            },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    // ---------------------------------------------------------------- pipeline

    app.get(
      "/crm/pipeline",
      {
        schema: {
          tags,
          summary: "Pipeline stages in order",
          response: { 200: z.array(pipelineStageSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        const stages = await db.withMember(m, (tx) =>
          tx.pipelineStage.findMany({ orderBy: { position: "asc" } }),
        );
        return stages.map((s) => ({
          id: s.id,
          key: s.key,
          name: (s.name ?? {}) as Record<string, string>,
          type: s.type,
          position: s.position,
          probability: s.probability,
          isActive: s.isActive,
        }));
      },
    );

    app.put(
      "/crm/pipeline",
      {
        schema: {
          tags,
          summary: "Replace the pipeline (order = position). Stages with deals can only be hidden.",
          body: pipelineBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.settings.manage");
        const stages = req.body.stages;
        if (!stages.some((s) => s.type === "OPEN" && s.isActive)) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: { problem: "NO_OPEN_STAGE" },
          });
        }
        if (stages.some((s) => !s.key && !Object.values(s.name).some((n) => n?.trim()))) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, { details: { problem: "NAME_MISSING" } });
        }
        await db.withMember(m, async (tx) => {
          const existing = await tx.pipelineStage.findMany();
          const keepIds = new Set(stages.map((s) => s.id).filter(Boolean));
          for (const old of existing) {
            if (keepIds.has(old.id)) continue;
            const used = await tx.deal.count({ where: { stageId: old.id } });
            // Deals may be invisible to this person (scope); count through the owner check below.
            if (used > 0) throw new AppError(ErrorCode.CONFLICT, { details: { stageId: old.id } });
            await tx.pipelineStage.delete({ where: { id: old.id } }).catch(() => {
              throw new AppError(ErrorCode.CONFLICT, { details: { stageId: old.id } });
            });
          }
          // Two passes so the unique (company, key) and positions never clash midway.
          for (const s of existing) {
            if (keepIds.has(s.id)) {
              await tx.pipelineStage.update({
                where: { id: s.id },
                data: { position: 1000 + s.position },
              });
            }
          }
          for (const [i, s] of stages.entries()) {
            const data = {
              name: s.name as Prisma.InputJsonValue,
              type: s.type,
              position: i,
              probability: s.probability,
              isActive: s.isActive,
            };
            if (s.id) {
              found(existing.find((e) => e.id === s.id));
              await tx.pipelineStage.update({ where: { id: s.id }, data });
            } else {
              await tx.pipelineStage.create({
                data: { ...data, organizationId: m.orgId, key: null },
              });
            }
          }
          await emitEvent(tx, {
            type: "pipeline.updated",
            organizationId: m.orgId,
            payload: {
              stageIds: (await tx.pipelineStage.findMany({ orderBy: { position: "asc" } })).map(
                (x) => x.id,
              ),
            },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    // ---------------------------------------------------------------- assignment rules

    app.get(
      "/crm/assignment-rules",
      {
        schema: {
          tags,
          summary: "Round-robin assignment rules (first matching rule wins)",
          response: { 200: z.array(assignmentRuleSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.assign");
        return db.withMember(m, (tx) =>
          tx.assignmentRule.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
        );
      },
    );

    const saveRule = (
      m: ReturnType<typeof requireMember>,
      body: z.infer<typeof assignmentRuleBodySchema>,
      id?: string,
    ) =>
      db.withMember(m, async (tx) => {
        for (const u of body.userIds) await assertActiveMember(tx, u);
        if (body.projectId) found(await tx.project.findUnique({ where: { id: body.projectId } }));
        const data = { ...body, userIds: [...new Set(body.userIds)] };
        const rule = id
          ? await tx.assignmentRule.update({
              where: { id: found(await tx.assignmentRule.findUnique({ where: { id } })).id },
              data,
            })
          : await tx.assignmentRule.create({ data: { ...data, organizationId: m.orgId } });
        await emitEvent(tx, {
          type: "assignment_rule.saved",
          organizationId: m.orgId,
          payload: { ruleId: rule.id },
          actor: actorOf(m.auth),
        });
        return rule;
      });

    app.post(
      "/crm/assignment-rules",
      {
        schema: {
          tags,
          summary: "Add an assignment rule",
          body: assignmentRuleBodySchema,
          response: { 201: assignmentRuleSchema },
        },
      },
      async (req, reply) =>
        reply.status(201).send(await saveRule(requireMember(req, "crm.settings.manage"), req.body)),
    );

    app.put(
      "/crm/assignment-rules/:id",
      {
        schema: {
          tags,
          summary: "Change an assignment rule",
          params: idParamsSchema,
          body: assignmentRuleBodySchema,
          response: { 200: assignmentRuleSchema },
        },
      },
      async (req) => saveRule(requireMember(req, "crm.settings.manage"), req.body, req.params.id),
    );

    app.delete(
      "/crm/assignment-rules/:id",
      {
        schema: {
          tags,
          summary: "Delete an assignment rule",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.settings.manage");
        await db.withMember(m, async (tx) => {
          const rule = found(await tx.assignmentRule.findUnique({ where: { id: req.params.id } }));
          await emitEvent(tx, {
            type: "assignment_rule.deleted",
            organizationId: m.orgId,
            payload: { ruleId: rule.id },
            actor: actorOf(m.auth),
          });
          await tx.assignmentRule.delete({ where: { id: rule.id } });
        });
        return { ok: true as const };
      },
    );
  };
