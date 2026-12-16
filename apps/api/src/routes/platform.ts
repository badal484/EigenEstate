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
  LOCALE_CODES,
  platformCompanyDetailSchema,
  platformCompanyListSchema,
  suspendBodySchema,
  voicesForLocale,
} from "@eigen/shared";
import { speechSample } from "@eigen/agent";
import { requirePlatformAdmin } from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findRepoRoot, metrics } from "@eigen/shared/node";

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

    const localesDir = () => join(findRepoRoot() ?? process.cwd(), "apps/web/src/locales");
    const reviewFile = () =>
      join(findRepoRoot() ?? process.cwd(), "apps/web/src/i18n/review-status.json");
    const flattenTree = (tree: Record<string, unknown>, prefix = ""): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(tree)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (typeof v === "string") out[key] = v;
        else if (v && typeof v === "object")
          Object.assign(out, flattenTree(v as Record<string, unknown>, key));
      }
      return out;
    };
    const setNested = (obj: Record<string, unknown>, key: string, val: string) => {
      const parts = key.split(".");
      let cur = obj;
      for (let i = 0; i < parts.length - 1; i++) {
        cur = (cur[parts[i]!] ??= {}) as Record<string, unknown>;
      }
      cur[parts[parts.length - 1]!] = val;
    };

    app.get(
      "/platform/translations",
      { schema: { tags: ["platform"], summary: "Translation review progress per language" } },
      async (req) => {
        requirePlatformAdmin(req);
        const en = flattenTree(JSON.parse(readFileSync(join(localesDir(), "en.json"), "utf8")));
        const total = Object.keys(en).length;
        const statusMap: Record<string, Record<string, string>> = existsSync(reviewFile())
          ? JSON.parse(readFileSync(reviewFile(), "utf8"))
          : {};
        return LOCALE_CODES.filter((c) => c !== "en").map((locale) => {
          const statuses = statusMap[locale] ?? {};
          const approved = Object.values(statuses).filter((s) => s === "approved").length;
          return { locale, total, approved, needsReview: total - approved };
        });
      },
    );

    app.get(
      "/platform/translations/:locale",
      {
        schema: {
          tags: ["platform"],
          summary: "Side-by-side English and target translations for native review",
          params: z.object({ locale: z.enum(LOCALE_CODES) }),
        },
      },
      async (req) => {
        requirePlatformAdmin(req);
        const loc = req.params.locale;
        const en = flattenTree(JSON.parse(readFileSync(join(localesDir(), "en.json"), "utf8")));
        const target = flattenTree(
          JSON.parse(readFileSync(join(localesDir(), `${loc}.json`), "utf8")),
        );
        const statusMap: Record<string, Record<string, string>> = existsSync(reviewFile())
          ? JSON.parse(readFileSync(reviewFile(), "utf8"))
          : {};
        const statuses = statusMap[loc] ?? {};
        return Object.entries(en).map(([key, enText]) => ({
          key,
          en: enText,
          text: target[key] ?? enText,
          status: statuses[key] ?? "needs_review",
        }));
      },
    );

    app.put(
      "/platform/translations/:locale",
      {
        schema: {
          tags: ["platform"],
          summary: "Edit and approve a translated string",
          params: z.object({ locale: z.enum(LOCALE_CODES) }),
          body: z.object({
            key: z.string().min(1),
            text: z.string(),
            approve: z.boolean().default(true),
          }),
        },
      },
      async (req) => {
        requirePlatformAdmin(req);
        const loc = req.params.locale;
        const file = join(localesDir(), `${loc}.json`);
        const tree = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
        setNested(tree, req.body.key, req.body.text);
        writeFileSync(file, `${JSON.stringify(tree, null, 2)}\n`);

        const statusMap: Record<string, Record<string, string>> = existsSync(reviewFile())
          ? JSON.parse(readFileSync(reviewFile(), "utf8"))
          : {};
        statusMap[loc] ??= {};
        statusMap[loc]![req.body.key] = req.body.approve ? "approved" : "needs_review";
        writeFileSync(reviewFile(), `${JSON.stringify(statusMap, null, 2)}\n`);
        return { ok: true as const };
      },
    );

    const LAB_SENTENCES: Record<string, string[]> = {
      en: [
        "Hi, Asha here from Asha Realty! Quick note, I'm an AI assistant. How can I help?",
        "Riverside Greens in Baner starts around seventy-three lakh.",
        "One crore twenty lakh for a spacious three BHK in Wakad.",
        "Would Saturday twelfth January at eleven in the morning work for a site visit?",
        "Let me send the floor plan and cost sheet on WhatsApp.",
        "Got it, around eighty lakh and ready to move.",
        "Sure, give me just a second to check availability.",
        "It's RERA-registered — I can WhatsApp the registration number.",
        "Want me to connect you to someone from our team right now?",
        "Thanks for calling Asha Realty. Have a great day!",
      ],
      hi: [
        "नमस्ते, मैं आशा बोल रही हूँ आशा रियल्टी से! बस बता दूँ, मैं AI assistant हूँ।",
        "बानेर में टू बीएचके का प्राइस लगभग तिहत्तर लाख से शुरू होता है।",
        "वाकड में तीन बीएचके एक करोड़ बीस लाख के आसपास पड़ेगा।",
        "बारह जनवरी को सुबह ग्यारह बजे साइट विजिट पक्की कर दें?",
        "मैं आपको अभी व्हाट्सऐप पर फ्लोर प्लान और कॉस्ट शीट भेज देती हूँ।",
        "अच्छा जी, समझ गई — अस्सी लाख का बजट और रेडी टू मूव चाहिए।",
        "एक मिनट दीजिए, मैं अभी चेक करके बताती हूँ।",
        "जी हाँ, ये प्रोजेक्ट रेरा रजिस्टर्ड है।",
        "क्या मैं आपको हमारी टीम से बात करा दूँ?",
        "कॉल करने के लिए धन्यवाद, आपका दिन शुभ हो!",
      ],
    };
    const sentencesFor = (locale: string) => LAB_SENTENCES[locale] ?? LAB_SENTENCES.en!;
    const encodeBlind = (voiceId: string) => Buffer.from(voiceId, "utf8").toString("base64url");
    const decodeBlind = (token: string) => Buffer.from(token, "base64url").toString("utf8");

    app.get(
      "/platform/voice-lab/samples",
      {
        schema: {
          tags,
          summary: "List blinded candidate voice samples for a language (platform staff only)",
          querystring: z.object({ locale: z.enum(LOCALE_CODES).default("hi") }),
        },
      },
      async (req) => {
        requirePlatformAdmin(req);
        const candidates = voicesForLocale(req.query.locale).slice(0, 8);
        return {
          locale: req.query.locale,
          sentences: sentencesFor(req.query.locale).map((text, idx) => ({
            key: `s${idx + 1}`,
            text,
          })),
          candidates: candidates.map((voiceId, idx) => ({
            blindToken: encodeBlind(voiceId),
            label: `Candidate ${String.fromCharCode(65 + idx)}`,
          })),
        };
      },
    );

    app.get(
      "/platform/voice-lab/sample-audio",
      {
        schema: {
          tags,
          summary: "Stream blinded voice sample audio (platform staff only)",
          querystring: z.object({
            locale: z.enum(LOCALE_CODES),
            blindToken: z.string().min(1),
            sentenceKey: z.string().default("s1"),
          }),
        },
      },
      async (req, reply) => {
        requirePlatformAdmin(req);
        const voice = decodeBlind(req.query.blindToken);
        const idx = Math.max(0, Number(req.query.sentenceKey.replace(/^s/, "")) - 1);
        const list = sentencesFor(req.query.locale);
        const text = list[idx] ?? list[0]!;
        const { wav, provider } = await speechSample({
          text,
          locale: req.query.locale,
          voice,
          sarvamApiKey: ctx.env.SARVAM_API_KEY ?? "",
          plivo: {
            authId: ctx.env.PLIVO_AUTH_ID ?? "",
            authToken: ctx.env.PLIVO_AUTH_TOKEN ?? "",
          },
        });
        return reply
          .header("content-type", "audio/wav")
          .header("x-speech-provider", provider)
          .send(wav);
      },
    );

    app.post(
      "/platform/voice-lab/ratings",
      {
        schema: {
          tags,
          summary: "Submit blind listening test rating (platform staff only)",
          body: z.object({
            locale: z.enum(LOCALE_CODES),
            blindToken: z.string().min(1),
            sampleKey: z.string().min(1),
            pace: z.number().min(0.75).max(1.3).default(1.0),
            pitch: z.number().min(-0.5).max(0.5).default(0.0),
            naturalness: z.number().int().min(1).max(5),
            clarity: z.number().int().min(1).max(5),
            warmth: z.number().int().min(1).max(5),
            trust: z.number().int().min(1).max(5),
            isFavorite: z.boolean().default(false),
            notes: z.string().max(500).optional(),
          }),
        },
      },
      async (req) => {
        const admin = requirePlatformAdmin(req);
        const voiceId = decodeBlind(req.body.blindToken);
        const row = await ctx.db.prisma.voiceListeningRating.create({
          data: {
            raterUserId: admin.user.id,
            locale: req.body.locale,
            voiceId,
            sampleKey: req.body.sampleKey,
            pace: req.body.pace,
            pitch: req.body.pitch,
            naturalness: req.body.naturalness,
            clarity: req.body.clarity,
            warmth: req.body.warmth,
            trust: req.body.trust,
            isFavorite: req.body.isFavorite,
            notes: req.body.notes ?? null,
          },
        });
        return { id: row.id, ok: true as const };
      },
    );

    app.get(
      "/platform/voice-lab/results",
      {
        schema: {
          tags,
          summary:
            "Aggregated blind listening test scores per voice and language (platform staff only)",
          querystring: z.object({ locale: z.enum(LOCALE_CODES).optional() }),
        },
      },
      async (req) => {
        requirePlatformAdmin(req);
        const rows = await ctx.db.prisma.voiceListeningRating.findMany({
          where: req.query.locale ? { locale: req.query.locale } : undefined,
        });
        const grouped = new Map<
          string,
          { locale: string; voiceId: string; count: number; sum: number; favs: number }
        >();
        for (const r of rows) {
          const key = `${r.locale}:${r.voiceId}`;
          const cur = grouped.get(key) ?? {
            locale: r.locale,
            voiceId: r.voiceId,
            count: 0,
            sum: 0,
            favs: 0,
          };
          cur.count += 1;
          cur.sum += (r.naturalness + r.clarity + r.warmth + r.trust) / 4;
          if (r.isFavorite) cur.favs += 1;
          grouped.set(key, cur);
        }
        const ranked = [...grouped.values()]
          .map((g) => ({
            locale: g.locale,
            voiceId: g.voiceId,
            ratings: g.count,
            meanScore: Number((g.sum / g.count).toFixed(2)),
            favorites: g.favs,
          }))
          .sort((a, b) => b.meanScore - a.meanScore);
        return { results: ranked };
      },
    );
  };
