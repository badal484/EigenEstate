import {
  indexHelpArticle,
  runSupportTurn,
  searchHelpArticles,
  type SupportEngine,
} from "@eigen/agent";
import { supportPresence } from "@eigen/db";
import {
  AppError,
  assistantBodySchema,
  assistantReplySchema,
  calendarDateFromDb,
  calendarDateToDb,
  ErrorCode,
  hasPermission,
  helpArticleBodySchema,
  helpArticleSchema,
  helpArticleSummarySchema,
  helpFeedbackBodySchema,
  helpSearchQuerySchema,
  incidentBodySchema,
  incidentSchema,
  type Permission,
  platformHelpArticleSchema,
  presenceSchema,
  proactiveAlertSchema,
} from "@eigen/shared";
import type { HelpArticle, HelpArticleTranslation } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireMember, requireUser } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { alertView, requireStaff, staffAudit } from "./common.ts";

const tags = ["support"];
const ok = z.object({ ok: z.literal(true) });

const excerpt = (md: string) =>
  md
    .replace(/[#*_`>[\]()]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

function pick(translations: HelpArticleTranslation[], locale: string) {
  return (
    translations.find((t) => t.locale === locale) ??
    translations.find((t) => t.locale === "en") ??
    translations[0]
  );
}

const platformArticleView = (
  a: HelpArticle,
  translations: HelpArticleTranslation[],
  votes: { helpful: number; notHelpful: number },
) => ({
  id: a.id,
  slug: a.slug,
  category: a.category as never,
  tags: a.tags,
  features: a.features,
  plans: a.plans,
  screens: a.screens,
  status: a.status,
  lastReviewedOn: a.lastReviewedOn ? calendarDateFromDb(a.lastReviewedOn) : null,
  translations: translations.map((t) => ({
    locale: t.locale as never,
    title: t.title,
    bodyMd: t.bodyMd,
    updatedAt: t.updatedAt.toISOString(),
  })),
  ...votes,
});

/**
 * The help centre, the Help assistant, live-chat presence, proactive alerts and the incident
 * banner (Prompt 10). Articles are platform content: members read published ones; staff with
 * platform.helpcentre.manage write them. The assistant only reads (its diagnostic tools run in
 * READ ONLY transactions in the person's own context) and its cost is paid by the platform.
 */
export const supportHelpRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const engine = (): SupportEngine => ({
      db,
      model: ctx.advisor.model,
      embeddings: ctx.advisor.services.embeddings,
      usdToInr: ctx.advisor.usdToInr,
    });

    app.get(
      "/help/articles",
      {
        schema: {
          tags,
          summary: "Search help articles (words and meaning), or the ones for a screen",
          querystring: helpSearchQuerySchema,
          response: { 200: z.object({ items: z.array(helpArticleSummarySchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req);
        return db.withMember(m, async (tx) => {
          const account = await tx.billingAccount.findUnique({
            where: { organizationId: m.orgId },
          });
          const plan = account
            ? await tx.billingPlan.findUnique({ where: { id: account.planId } })
            : null;
          const features = Object.entries((plan?.features ?? {}) as Record<string, boolean>)
            .filter(([, on]) => on)
            .map(([k]) => k);
          const items = await searchHelpArticles(
            tx,
            req.query.q ? ctx.advisor.services.embeddings : null,
            {
              q: req.query.q,
              screen: req.query.screen,
              locale: m.auth.user.locale,
              planCode: plan?.code ?? null,
              features,
              limit: 8,
            },
          );
          return { items: items.map((i) => ({ ...i, category: i.category as never })) };
        });
      },
    );

    app.get(
      "/help/articles/:slug",
      {
        schema: {
          tags,
          summary: "One help article in your language (else English)",
          params: z.object({ slug: z.string().max(80) }),
          response: { 200: helpArticleSchema },
        },
      },
      async (req) => {
        const auth = requireUser(req);
        return db.withUser(auth.user.id, async (tx) => {
          const a = await tx.helpArticle.findUnique({ where: { slug: req.params.slug } });
          if (!a || a.status !== "PUBLISHED") throw new AppError(ErrorCode.NOT_FOUND);
          const t = pick(
            await tx.helpArticleTranslation.findMany({ where: { articleId: a.id } }),
            auth.user.locale,
          );
          if (!t) throw new AppError(ErrorCode.NOT_FOUND);
          return {
            id: a.id,
            slug: a.slug,
            category: a.category as never,
            title: t.title,
            excerpt: excerpt(t.bodyMd),
            locale: t.locale,
            bodyMd: t.bodyMd,
            tags: a.tags,
            lastReviewedOn: a.lastReviewedOn ? calendarDateFromDb(a.lastReviewedOn) : null,
          };
        });
      },
    );

    app.post(
      "/help/articles/:id/feedback",
      {
        schema: {
          tags,
          summary: "Was this helpful?",
          params: z.object({ id: z.uuid() }),
          body: helpFeedbackBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req);
        await db.withMember(m, (tx) =>
          tx.helpFeedback.create({
            data: {
              articleId: req.params.id,
              userId: m.userId,
              organizationId: m.orgId,
              helpful: req.body.helpful,
              reason: req.body.reason ?? null,
              locale: m.auth.user.locale,
            },
          }),
        );
        return { ok: true as const };
      },
    );

    app.post(
      "/support/assistant",
      {
        schema: {
          tags,
          summary: "Ask the Help assistant (AI; read-only checks on your own company)",
          body: assistantBodySchema,
          response: { 200: assistantReplySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "support.tickets.view");
        const reply = await runSupportTurn(engine(), {
          orgId: m.orgId,
          userId: m.userId,
          sessionId: req.body.sessionId,
          message: req.body.message,
        });
        return { ...reply, aiLabel: true as const };
      },
    );

    app.get(
      "/support/presence",
      {
        schema: { tags, summary: "Is live chat open now?", response: { 200: presenceSchema } },
      },
      async (req) => {
        const m = requireMember(req);
        const p = await db.withMember(m, (tx) => supportPresence(tx));
        return { ...p, nextOpenAt: p.nextOpenAt?.toISOString() ?? null };
      },
    );

    app.get(
      "/support/alerts",
      {
        schema: {
          tags,
          summary: "Open problems we noticed for your company (only those your role can fix)",
          response: { 200: z.object({ items: z.array(proactiveAlertSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req);
        const alerts = await db.withMember(m, (tx) =>
          tx.proactiveAlert.findMany({
            where: { status: "OPEN" },
            orderBy: { lastSeenAt: "desc" },
          }),
        );
        return {
          items: alerts
            .filter((a) => hasPermission(m.role, a.permission as Permission))
            .map(alertView),
        };
      },
    );

    app.get(
      "/support/incident",
      {
        schema: {
          tags,
          summary: "The incident banner, if there is one",
          response: { 200: z.object({ incident: incidentSchema.nullable() }) },
        },
      },
      async (req) => {
        const auth = requireUser(req);
        const i = await db.withUser(auth.user.id, (tx) =>
          tx.platformIncident.findFirst({
            where: { active: true },
            orderBy: { createdAt: "desc" },
          }),
        );
        if (!i) return { incident: null };
        const msg = i.message as Record<string, string>;
        return {
          incident: {
            id: i.id,
            message: msg[auth.user.locale] ?? msg.en ?? "",
            severity: i.severity,
            createdAt: i.createdAt.toISOString(),
          },
        };
      },
    );

    // ---------------------------------------------------------------- staff: help centre
    app.get(
      "/platform/help/articles",
      {
        schema: {
          tags: ["platform"],
          summary: "All help articles with their feedback (staff)",
          response: { 200: z.object({ items: z.array(platformHelpArticleSchema) }) },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.helpcentre.manage");
        return db.withUser(auth.user.id, async (tx) => {
          const [articles, translations, votes] = await Promise.all([
            tx.helpArticle.findMany({ orderBy: [{ category: "asc" }, { slug: "asc" }] }),
            tx.helpArticleTranslation.findMany(),
            tx.helpFeedback.groupBy({ by: ["articleId", "helpful"], _count: { _all: true } }),
          ]);
          return {
            items: articles.map((a) =>
              platformArticleView(
                a,
                translations.filter((t) => t.articleId === a.id),
                {
                  helpful: votes.find((v) => v.articleId === a.id && v.helpful)?._count._all ?? 0,
                  notHelpful:
                    votes.find((v) => v.articleId === a.id && !v.helpful)?._count._all ?? 0,
                },
              ),
            ),
          };
        });
      },
    );

    app.put(
      "/platform/help/articles",
      {
        schema: {
          tags: ["platform"],
          summary: "Create or update a help article by slug (staff; English and Hindi expected)",
          body: helpArticleBodySchema,
          response: { 200: z.object({ id: z.uuid(), indexed: z.number().int() }) },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.helpcentre.manage");
        const b = req.body;
        const article = await db.withUser(auth.user.id, async (tx) => {
          const data = {
            category: b.category,
            tags: b.tags,
            features: b.features,
            plans: b.plans,
            screens: b.screens,
            status: b.status,
            lastReviewedOn: b.lastReviewedOn ? calendarDateToDb(b.lastReviewedOn as never) : null,
            updatedByUserId: auth.user.id,
          };
          const a = await tx.helpArticle.upsert({
            where: { slug: b.slug },
            create: { slug: b.slug, ...data },
            update: data,
          });
          for (const t of b.translations) {
            await tx.helpArticleTranslation.upsert({
              where: { articleId_locale: { articleId: a.id, locale: t.locale } },
              create: { articleId: a.id, locale: t.locale, title: t.title, bodyMd: t.bodyMd },
              update: { title: t.title, bodyMd: t.bodyMd },
            });
          }
          await staffAudit(tx, "platform.helpcentre.article_saved", null, {
            slug: b.slug,
            status: b.status,
          });
          return a;
        });
        const indexed = await db.withUser(auth.user.id, (tx) =>
          indexHelpArticle(tx, ctx.advisor.services.embeddings, article.id),
        );
        return { id: article.id, indexed };
      },
    );

    app.post(
      "/platform/incidents",
      {
        schema: {
          tags: ["platform"],
          summary: "Show an incident banner to every company (staff)",
          body: incidentBodySchema,
          response: { 200: z.object({ id: z.uuid() }) },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.lead");
        return db.withUser(auth.user.id, async (tx) => {
          await tx.platformIncident.updateMany({
            where: { active: true },
            data: { active: false, endedAt: new Date() },
          });
          const i = await tx.platformIncident.create({
            data: {
              message: req.body.message,
              severity: req.body.severity,
              createdByUserId: auth.user.id,
            },
          });
          await staffAudit(tx, "platform.incident.started", null, { incidentId: i.id });
          return { id: i.id };
        });
      },
    );

    app.delete(
      "/platform/incidents/active",
      {
        schema: {
          tags: ["platform"],
          summary: "End the incident banner (staff)",
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = await requireStaff(ctx, req, "platform.support.lead");
        await db.withUser(auth.user.id, async (tx) => {
          await tx.platformIncident.updateMany({
            where: { active: true },
            data: { active: false, endedAt: new Date() },
          });
          await staffAudit(tx, "platform.incident.ended", null, {});
        });
        return { ok: true as const };
      },
    );
  };
