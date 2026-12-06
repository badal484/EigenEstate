import {
  boardTotals,
  DASHBOARD_METRICS,
  type DashboardMetric,
  emitEvent,
  SNAPSHOT_METRICS,
  type TenantTx,
} from "@eigen/db";
import {
  addDays,
  AppError,
  type CalendarDate,
  ErrorCode,
  maskPhoneForExport,
  REPORT_BOARDS,
  type ReportBoard,
  reportQuerySchema,
  reportSchema,
  todayIn,
  toCsv,
  weeklyReportSettingSchema,
} from "@eigen/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, type MemberAuth, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";

const tags = ["reports"];
const boardParams = z.object({ board: z.enum(REPORT_BOARDS) });

function range(q: { from?: string; to?: string }) {
  const today = todayIn();
  const to = (q.to ?? today) as CalendarDate;
  const from = (q.from ?? addDays(to, -29)) as CalendarDate;
  if (from > to) throw new AppError(ErrorCode.BAD_REQUEST);
  return { from, to, today };
}

async function scopeOf(tx: TenantTx) {
  const rows = await tx.$queryRaw<Array<{ scope: string }>>`SELECT app_crm_scope() AS scope`;
  const s = rows[0]?.scope;
  return (["ALL", "TEAM", "OWN", "PARTNER"].includes(s ?? "") ? s : "OWN") as
    "ALL" | "TEAM" | "OWN" | "PARTNER";
}

async function buildReport(
  tx: TenantTx,
  board: ReportBoard,
  q: { from?: string; to?: string; projectId?: string },
) {
  const { from, to, today } = range(q);
  const totals = await boardTotals(tx, { board, from, to, today, projectId: q.projectId });
  const metrics = (Object.keys(DASHBOARD_METRICS) as DashboardMetric[]).filter(
    (m) => DASHBOARD_METRICS[m].board === board,
  );
  const filter = `from=${from}&to=${to}`;
  const tiles = metrics.map((metric) => {
    const days = totals.byDay[metric] ?? {};
    const last = Object.keys(days).sort().pop();
    const value = SNAPSHOT_METRICS.has(metric)
      ? last
        ? days[last as CalendarDate]!
        : 0n
      : (totals.totals[metric] ?? 0n);
    const def = DASHBOARD_METRICS[metric];
    return {
      key: metric,
      value: value.toString(),
      format: def.format,
      link: def.link ? `${def.link}${def.link.includes("?") ? "&" : "?"}${filter}` : null,
    };
  });
  const series = metrics.map((metric) => ({
    key: metric,
    points: Object.entries(totals.byDay[metric] ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, value]) => ({ day, value: Number(value) })),
  }));
  const tables = metrics
    .filter((m) => Object.keys(totals.byDimension[m] ?? {}).length > 0)
    .map((metric) => ({
      key: metric,
      columns: ["dimension", "value"],
      rows: Object.entries(totals.byDimension[metric]!)
        .sort(([, a], [, b]) => (b > a ? 1 : b < a ? -1 : 0))
        .map(([dim, v]) => [dim, Number(v)] as [string, number]),
    }));
  return { board, from, to, scope: await scopeOf(tx), tiles, series, tables };
}

/**
 * Dashboards (Prompt 10): seven boards, each in the person's own context (record scope applies
 * to the stored summaries and to today's live counts), every number linking to its filtered
 * list. CSV export needs reports.export, is audited (export.created) and partly hides phones.
 */
export const reportRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/reports/:board",
      {
        schema: {
          tags,
          summary:
            "A dashboard (sales, advisor, campaigns, documents, collections, brokerage, service)",
          params: boardParams,
          querystring: reportQuerySchema,
          response: { 200: reportSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "reports.view");
        return db.withMember(m, (tx) => buildReport(tx, req.params.board, req.query));
      },
    );

    app.get(
      "/reports/:board/export.csv",
      {
        schema: {
          tags,
          summary: "Download a dashboard as CSV (audited; phone numbers partly hidden)",
          params: boardParams,
          querystring: reportQuerySchema,
        },
      },
      async (req, reply) => {
        const m: MemberAuth = requireMember(req, "reports.export");
        const csv = await db.withMember(m, async (tx) => {
          const report = await buildReport(tx, req.params.board, req.query);
          const headers = ["metric", "day", "value"];
          const rows: unknown[][] = report.series.flatMap((s) =>
            s.points.map((p) => [s.key, p.day, p.value]),
          );
          let extra = "";
          if (req.params.board === "service") {
            const list = await tx.serviceRequest.findMany({
              where: { createdAt: { gte: new Date(`${report.from}T00:00:00+05:30`) } },
              orderBy: { createdAt: "asc" },
              take: 5000,
            });
            const contacts = await tx.contact.findMany({
              where: { id: { in: [...new Set(list.map((r) => r.contactId))] } },
              select: { id: true, name: true, phones: { select: { e164: true }, take: 1 } },
            });
            const byId = new Map(contacts.map((c) => [c.id, c]));
            extra =
              "\n" +
              toCsv(
                ["reference", "category", "status", "buyer", "phone", "created_at", "breached"],
                list.map((r) => [
                  r.reference,
                  r.category,
                  r.status,
                  byId.get(r.contactId)?.name ?? "",
                  maskPhoneForExport(byId.get(r.contactId)?.phones[0]?.e164),
                  r.createdAt.toISOString(),
                  r.breachedAt ? "yes" : "no",
                ]),
              );
          }
          await emitEvent(tx, {
            type: "export.created",
            organizationId: m.orgId,
            payload: { entity: `report:${req.params.board}`, rows: rows.length, fullPhones: false },
            actor: actorOf(m.auth),
          });
          return toCsv(headers, rows) + extra;
        });
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header(
            "content-disposition",
            `attachment; filename="report-${req.params.board}-${todayIn()}.csv"`,
          )
          .send(`\uFEFF${csv}`);
      },
    );

    app.get(
      "/account/weekly-report",
      {
        schema: {
          tags,
          summary: "Do I get the Monday email?",
          response: { 200: weeklyReportSettingSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        const row = await db.withMember(m, (tx) =>
          tx.membership.findUniqueOrThrow({ where: { id: m.membershipId } }),
        );
        return { enabled: row.weeklyReport };
      },
    );

    app.put(
      "/account/weekly-report",
      {
        schema: {
          tags,
          summary: "Turn the Monday email on or off",
          body: weeklyReportSettingSchema,
          response: { 200: weeklyReportSettingSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        await db.withMember(
          m,
          (tx) => tx.$executeRaw`SELECT set_weekly_report(${req.body.enabled})`,
        );
        return { enabled: req.body.enabled };
      },
    );
  };
