import { CURRENT_PROMPT_VERSION, istMonth, istMonthStart, loadPrompts } from "@eigen/agent";
import { emitEvent, type TenantTx } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  advisorDashboardSchema,
  advisorSettingsBodySchema,
  advisorSettingsSchema,
  AppError,
  ErrorCode,
  isSupportedLocale,
  okSchema,
  visitSlotsBodySchema,
  visitSlotsSchema,
} from "@eigen/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertActiveMember, found } from "../crm/common.ts";
import { modelInfo, tags } from "./common.ts";

type SettingsRow = Prisma.AdvisorSettingsGetPayload<object>;

async function settingsRow(tx: TenantTx, orgId: string): Promise<SettingsRow> {
  const existing = await tx.advisorSettings.findUnique({ where: { organizationId: orgId } });
  if (existing) return existing;
  await tx.advisorSettings.createMany({ data: [{ organizationId: orgId }], skipDuplicates: true });
  return tx.advisorSettings.findUniqueOrThrow({ where: { organizationId: orgId } });
}

/** The widget snippet: one script tag; the bundle is served by the web app. */
export function widgetSnippet(input: { appBaseUrl: string; apiUrl: string; siteKey: string }) {
  return `<script src="${input.appBaseUrl}/widget/eigen-chat.js" data-site-key="${input.siteKey}" data-api="${input.apiUrl}" async></script>`;
}

export const advisorManageRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const view = (s: SettingsRow) => ({
      advisorName: s.advisorName,
      tone: s.tone,
      greeting: (s.greeting ?? {}) as Record<string, string>,
      languages: s.languages.filter(isSupportedLocale),
      workingDays: s.workingDays,
      workStartMinute: s.workStartMinute,
      workEndMinute: s.workEndMinute,
      humanReplyMinutes: s.humanReplyMinutes,
      whatsappMode: s.whatsappMode,
      webChatMode: s.webChatMode,
      voiceMode: s.voiceMode,
      handoverValueMinor: s.handoverValueMinor?.toString() ?? null,
      monthlyBudgetMinor: s.monthlyBudgetMinor.toString(),
      maxTurnsPerHour: s.maxTurnsPerHour,
      maxCostPerConversationMinor: s.maxCostPerConversationMinor.toString(),
      topicsToAvoid: s.topicsToAvoid,
      serviceCities: s.serviceCities,
      privacyUrl: s.privacyUrl,
      widgetColor: s.widgetColor,
      widgetLogoUrl: s.widgetLogoUrl,
      widgetSiteKeyId: s.widgetSiteKeyId,
      ...modelInfo(ctx.advisor),
      promptVersion: loadPrompts(CURRENT_PROMPT_VERSION).id,
    });

    app.get(
      "/advisor/settings",
      {
        schema: { tags, summary: "AI advisor settings", response: { 200: advisorSettingsSchema } },
      },
      async (req) => {
        const m = requireMember(req, "advisor.dashboard.view");
        return db.withMember(m, async (tx) => view(await settingsRow(tx, m.orgId)));
      },
    );

    app.put(
      "/advisor/settings",
      {
        schema: {
          tags,
          summary: "Change the AI advisor settings (safe fields only; safety rules are fixed)",
          body: advisorSettingsBodySchema,
          response: { 200: advisorSettingsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.manage");
        const b = req.body;
        return db.withMember(m, async (tx) => {
          const before = await settingsRow(tx, m.orgId);
          if (b.widgetSiteKeyId)
            found(await tx.leadCaptureKey.findUnique({ where: { id: b.widgetSiteKeyId } }));
          const start = b.workStartMinute ?? before.workStartMinute;
          const end = b.workEndMinute ?? before.workEndMinute;
          if (start >= end)
            throw new AppError(ErrorCode.VALIDATION_FAILED, {
              details: [{ path: "workEndMinute" }],
            });
          const updated = await tx.advisorSettings.update({
            where: { organizationId: m.orgId },
            data: {
              ...b,
              greeting: b.greeting as Prisma.InputJsonValue | undefined,
              handoverValueMinor:
                b.handoverValueMinor === undefined
                  ? undefined
                  : b.handoverValueMinor === null
                    ? null
                    : BigInt(b.handoverValueMinor),
              monthlyBudgetMinor:
                b.monthlyBudgetMinor === undefined ? undefined : BigInt(b.monthlyBudgetMinor),
              maxCostPerConversationMinor:
                b.maxCostPerConversationMinor === undefined
                  ? undefined
                  : BigInt(b.maxCostPerConversationMinor),
            },
          });
          await emitEvent(tx, {
            type: "advisor.settings_updated",
            organizationId: m.orgId,
            payload: {},
            actor: actorOf(m.auth),
          });
          return view(updated);
        });
      },
    );

    // ---------------------------------------------------------------- visit slots

    app.get(
      "/advisor/visit-slots",
      {
        schema: {
          tags,
          summary: "Site visit slot settings of every project",
          response: { 200: z.object({ items: z.array(visitSlotsSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.dashboard.view");
        return db.withMember(m, async (tx) => {
          const projects = await tx.project.findMany({ orderBy: { name: "asc" }, take: 500 });
          const slots = await tx.projectVisitSlots.findMany();
          const byProject = new Map(slots.map((s) => [s.projectId, s]));
          return {
            items: projects.map((p) => {
              const s = byProject.get(p.id);
              return {
                projectId: p.id,
                projectName: p.name,
                configured: Boolean(s),
                days: s?.days ?? [1, 2, 3, 4, 5, 6, 0],
                startMinute: s?.startMinute ?? 600,
                endMinute: s?.endMinute ?? 1080,
                slotMinutes: s?.slotMinutes ?? 60,
                maxPerSlot: s?.maxPerSlot ?? 2,
                hostUserIds: s?.hostUserIds ?? [],
                isActive: s?.isActive ?? false,
              };
            }),
          };
        });
      },
    );

    app.put(
      "/advisor/visit-slots/:projectId",
      {
        schema: {
          tags,
          summary: "Set when site visits to a project can be booked",
          params: z.object({ projectId: z.uuid() }),
          body: visitSlotsBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.manage");
        const { projectId } = req.params;
        await db.withMember(m, async (tx) => {
          found(await tx.project.findUnique({ where: { id: projectId } }));
          for (const id of req.body.hostUserIds) await assertActiveMember(tx, id);
          await tx.projectVisitSlots.upsert({
            where: { projectId },
            create: { organizationId: m.orgId, projectId, ...req.body },
            update: req.body,
          });
          await emitEvent(tx, {
            type: "visit_slots.updated",
            organizationId: m.orgId,
            payload: { projectId },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    // ---------------------------------------------------------------- widget

    app.get(
      "/advisor/widget/snippet",
      {
        schema: {
          tags,
          summary: "Copy-paste script tag for the web chat widget",
          response: {
            200: z.object({
              html: z.string(),
              siteKey: z.string().nullable(),
              bundleUrl: z.string(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.manage");
        return db.withMember(m, async (tx) => {
          const s = await settingsRow(tx, m.orgId);
          const key = s.widgetSiteKeyId
            ? await tx.leadCaptureKey.findUnique({ where: { id: s.widgetSiteKeyId } })
            : null;
          const bundleUrl = `${ctx.env.APP_BASE_URL}/widget/eigen-chat.js`;
          if (!key || key.revokedAt) return { html: "", siteKey: null, bundleUrl };
          return {
            html: widgetSnippet({
              appBaseUrl: ctx.env.APP_BASE_URL,
              apiUrl: ctx.env.API_PUBLIC_URL,
              siteKey: key.siteKey,
            }),
            siteKey: key.siteKey,
            bundleUrl,
          };
        });
      },
    );

    // ---------------------------------------------------------------- dashboard

    app.get(
      "/advisor/dashboard",
      {
        schema: {
          tags,
          summary: "AI advisor costs and results this month (India time)",
          response: { 200: advisorDashboardSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "advisor.dashboard.view");
        const now = new Date();
        const since = istMonthStart(now);
        return db.withMember(m, async (tx) => {
          const settings = await settingsRow(tx, m.orgId);
          const turns = await tx.advisorTurn.findMany({
            where: { createdAt: { gte: since }, status: "DONE" },
            select: {
              costMinor: true,
              grounding: true,
              handoverReason: true,
              injectionDetected: true,
              toolCalls: true,
              sessionId: true,
              durationMs: true,
              session: { select: { channel: true } },
            },
          });
          const sessions = await tx.advisorSession.findMany({
            where: { createdAt: { gte: since }, channel: { not: "PLAYGROUND" } },
            select: { id: true, channel: true },
          });
          // The budget counts every turn (the playground costs real money too); the results
          // below count real customer conversations only.
          const spent = turns.reduce((s, t) => s + t.costMinor, 0n);
          const real = turns.filter((t) => t.session.channel !== "PLAYGROUND");
          const reasons = new Map<string, number>();
          const tools = new Map<string, { calls: number; failures: number }>();
          let visits = 0;
          for (const t of real) {
            if (t.handoverReason)
              reasons.set(t.handoverReason, (reasons.get(t.handoverReason) ?? 0) + 1);
            for (const c of (t.toolCalls as Array<{ name: string; ok: boolean }>) ?? []) {
              const e = tools.get(c.name) ?? { calls: 0, failures: 0 };
              e.calls += 1;
              if (!c.ok) e.failures += 1;
              if (c.ok && c.name === "schedule_site_visit") visits += 1;
              tools.set(c.name, e);
            }
          }
          const byChannel = new Map<string, number>();
          for (const s of sessions) byChannel.set(s.channel, (byChannel.get(s.channel) ?? 0) + 1);
          const conversations = new Set(real.map((t) => t.sessionId)).size;
          const handedOverSessions = new Set(
            real.filter((t) => t.handoverReason).map((t) => t.sessionId),
          ).size;
          const avgReplyMs = real.length
            ? Math.round(real.reduce((a, t) => a + t.durationMs, 0) / real.length)
            : 0;
          const feedback = await tx.advisorMessage.groupBy({
            by: ["feedback"],
            where: { createdAt: { gte: since }, feedback: { not: null } },
            _count: true,
          });
          const pendingDrafts = await tx.advisorMessage.count({ where: { status: "DRAFT" } });
          return {
            month: istMonth(now),
            spentMinor: spent.toString(),
            budgetMinor: settings.monthlyBudgetMinor.toString(),
            turns: real.length,
            conversations,
            resolvedByAiPercent: conversations
              ? Math.round(((conversations - handedOverSessions) / conversations) * 100)
              : 0,
            handoverPercent: conversations
              ? Math.round((handedOverSessions / conversations) * 100)
              : 0,
            avgReplyMs,
            handovers: [...reasons.values()].reduce((a, b) => a + b, 0),
            handoverReasons: [...reasons.entries()]
              .map(([reason, count]) => ({ reason, count }))
              .sort((a, b) => b.count - a.count),
            grounding: {
              passed: real.filter((t) => t.grounding === "PASSED").length,
              retried: real.filter((t) => t.grounding === "PASSED_ON_RETRY").length,
              failed: real.filter((t) => t.grounding === "FAILED").length,
            },
            injectionAttempts: real.filter((t) => t.injectionDetected).length,
            avgCostPerConversationMinor: conversations
              ? (spent / BigInt(conversations)).toString()
              : "0",
            byChannel: [...byChannel.entries()].map(([channel, n]) => ({
              channel,
              conversations: n,
            })),
            feedback: {
              up: feedback.find((f) => f.feedback === "UP")?._count ?? 0,
              down: feedback.find((f) => f.feedback === "DOWN")?._count ?? 0,
            },
            pendingDrafts,
            visitsBooked: visits,
            tools: [...tools.entries()]
              .map(([name, t]) => ({ name, ...t }))
              .sort((a, b) => b.calls - a.calls),
          };
        });
      },
    );
  };
