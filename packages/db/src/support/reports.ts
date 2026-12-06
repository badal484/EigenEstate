/**
 * Dashboards (Prompt 10). Each metric is one SQL count per India-time day. The nightly job stores
 * yesterday's numbers in dashboard_daily_stats (system context, split by owner, project and
 * partner firm so the table's record-scope policy can filter them); today's numbers are counted
 * live with the same SQL in the person's own context, so the source tables' record scope
 * applies. Either way a person only ever sees numbers from records they may see.
 */
import {
  type CalendarDate,
  calendarDateFromDb,
  calendarDateToDb,
  type ReportBoard,
  rateBp,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";

interface MetricDef {
  board: ReportBoard;
  /** "count" or "money" (paise). */
  format: "count" | "money";
  /** The filtered list a tile links to. */
  link: string | null;
  /** Rows: owner_user_id, project_id, channel_partner_firm_id, dimension, value; $1 = the day. */
  sql: string;
}

const IST = "AT TIME ZONE 'Asia/Kolkata'";
const onDay = (col: string) => `(${col} ${IST})::date = $1::date`;

export const DASHBOARD_METRICS = {
  leads_new: {
    board: "sales",
    format: "count",
    link: "/contacts",
    sql: `SELECT owner_user_id, NULL::uuid AS project_id, channel_partner_firm_id, source::text AS dimension, count(*) AS value
            FROM contacts WHERE ${onDay("created_at")} GROUP BY 1, 2, 3, 4`,
  },
  enquiries_new: {
    board: "sales",
    format: "count",
    link: "/enquiries",
    sql: `SELECT owner_user_id, NULL::uuid, channel_partner_firm_id, source::text, count(*)
            FROM enquiries WHERE ${onDay("created_at")} GROUP BY 1, 2, 3, 4`,
  },
  visits_scheduled: {
    board: "sales",
    format: "count",
    link: "/visits",
    sql: `SELECT owner_user_id, project_id, channel_partner_firm_id, '', count(*)
            FROM site_visits WHERE ${onDay("created_at")} GROUP BY 1, 2, 3`,
  },
  visits_done: {
    board: "sales",
    format: "count",
    link: "/visits?status=DONE",
    sql: `SELECT owner_user_id, project_id, channel_partner_firm_id, '', count(*)
            FROM site_visits WHERE status = 'DONE' AND ${onDay("scheduled_at")} GROUP BY 1, 2, 3`,
  },
  bookings_new: {
    board: "sales",
    format: "count",
    link: "/bookings",
    sql: `SELECT d.owner_user_id, NULL::uuid, b.channel_partner_firm_id, '', count(*)
            FROM bookings b JOIN deals d ON d.id = b.deal_id
           WHERE b.booking_date = $1::date AND b.status <> 'CANCELLED' GROUP BY 1, 2, 3`,
  },
  advisor_conversations: {
    board: "advisor",
    format: "count",
    link: "/inbox",
    sql: `SELECT NULL::uuid, NULL::uuid, NULL::uuid, channel::text, count(*)
            FROM advisor_sessions WHERE channel <> 'PLAYGROUND' AND ${onDay("created_at")} GROUP BY 4`,
  },
  advisor_handovers: {
    board: "advisor",
    format: "count",
    link: "/inbox?handedOver=1",
    sql: `SELECT NULL::uuid, NULL::uuid, NULL::uuid, channel::text, count(*)
            FROM advisor_sessions WHERE ${onDay("handed_over_at")} GROUP BY 4`,
  },
  calls: {
    board: "advisor",
    format: "count",
    link: "/calls",
    sql: `SELECT requested_by_user_id, NULL::uuid, NULL::uuid, status::text, count(*)
            FROM calls WHERE ${onDay("created_at")} GROUP BY 1, 4`,
  },
  call_minutes: {
    board: "advisor",
    format: "count",
    link: "/calls",
    sql: `SELECT requested_by_user_id, NULL::uuid, NULL::uuid, '', coalesce(sum(ceil(duration_seconds / 60.0)), 0)::bigint
            FROM calls WHERE duration_seconds IS NOT NULL AND ${onDay("created_at")} GROUP BY 1`,
  },
  campaign_contacts: {
    board: "campaigns",
    format: "count",
    link: "/campaigns",
    sql: `SELECT NULL::uuid, NULL::uuid, NULL::uuid, status::text, count(*)
            FROM campaign_enrollments WHERE ${onDay("updated_at")} GROUP BY 4`,
  },
  documents_received: {
    board: "documents",
    format: "count",
    link: "/documents",
    sql: `SELECT NULL::uuid, project_id, channel_partner_firm_id, source::text, count(*)
            FROM documents WHERE ${onDay("created_at")} GROUP BY 2, 3, 4`,
  },
  collections_due: {
    board: "collections",
    format: "money",
    link: "/deadlines",
    sql: `SELECT owner_user_id, NULL::uuid, NULL::uuid, '', coalesce(sum(amount_minor), 0)::bigint
            FROM deadlines WHERE due_date = $1::date AND status NOT IN ('CANCELLED', 'WAIVED') GROUP BY 1`,
  },
  collections_overdue: {
    board: "collections",
    format: "count",
    link: "/deadlines?status=OVERDUE",
    // A snapshot: what is overdue at the end of the day.
    sql: `SELECT owner_user_id, NULL::uuid, NULL::uuid, '', count(*)
            FROM deadlines WHERE status = 'OVERDUE' AND due_date <= $1::date GROUP BY 1`,
  },
  payments_received: {
    board: "collections",
    format: "money",
    link: "/bookings",
    sql: `SELECT d.owner_user_id, NULL::uuid, b.channel_partner_firm_id, '', coalesce(sum(p.amount_minor), 0)::bigint
            FROM booking_payments p JOIN bookings b ON b.id = p.booking_id JOIN deals d ON d.id = b.deal_id
           WHERE ${onDay("p.created_at")} GROUP BY 1, 2, 3`,
  },
  brokerage_expected: {
    board: "brokerage",
    format: "money",
    link: "/brokerage",
    sql: `SELECT d.owner_user_id, NULL::uuid, i.channel_partner_firm_id, i.status::text, coalesce(sum(i.expected_minor), 0)::bigint
            FROM brokerage_items i JOIN deals d ON d.id = i.deal_id
           WHERE i.status <> 'CANCELLED' AND (i.created_at ${IST})::date <= $1::date GROUP BY 1, 2, 3, 4`,
  },
  brokerage_received: {
    board: "brokerage",
    format: "money",
    link: "/brokerage?status=PAID",
    sql: `SELECT d.owner_user_id, NULL::uuid, i.channel_partner_firm_id, '', coalesce(sum(i.received_minor), 0)::bigint
            FROM brokerage_items i JOIN deals d ON d.id = i.deal_id
           WHERE ${onDay("i.updated_at")} AND i.received_minor > 0 GROUP BY 1, 2, 3`,
  },
  service_new: {
    board: "service",
    format: "count",
    link: "/service",
    sql: `SELECT assignee_user_id, NULL::uuid, NULL::uuid, category::text, count(*)
            FROM service_requests WHERE ${onDay("created_at")} GROUP BY 1, 4`,
  },
  service_resolved: {
    board: "service",
    format: "count",
    link: "/service?status=RESOLVED",
    sql: `SELECT assignee_user_id, NULL::uuid, NULL::uuid, category::text, count(*)
            FROM service_requests WHERE ${onDay("resolved_at")} GROUP BY 1, 4`,
  },
  service_breached: {
    board: "service",
    format: "count",
    link: "/service?breached=1",
    sql: `SELECT assignee_user_id, NULL::uuid, NULL::uuid, category::text, count(*)
            FROM service_requests WHERE ${onDay("breached_at")} GROUP BY 1, 4`,
  },
  complaints_flagged: {
    board: "service",
    format: "count",
    link: "/service?flagged=1",
    sql: `SELECT assignee_user_id, NULL::uuid, NULL::uuid, '', count(*)
            FROM service_requests WHERE ${onDay("flagged_at")} GROUP BY 1`,
  },
} as const satisfies Record<string, MetricDef>;
export type DashboardMetric = keyof typeof DASHBOARD_METRICS;

interface StatRow {
  owner_user_id: string | null;
  project_id: string | null;
  channel_partner_firm_id: string | null;
  dimension: string;
  value: bigint;
}

async function count(tx: TenantTx, metric: DashboardMetric, day: CalendarDate) {
  // Re-select with stable names (the list above stays readable).
  const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT * FROM (${DASHBOARD_METRICS[metric].sql}) AS m(owner_user_id, project_id, channel_partner_firm_id, dimension, value)`,
    day,
  );
  return rows.map((r): StatRow => ({
    owner_user_id: (r.owner_user_id as string | null) ?? null,
    project_id: (r.project_id as string | null) ?? null,
    channel_partner_firm_id: (r.channel_partner_firm_id as string | null) ?? null,
    dimension: String(r.dimension ?? ""),
    value: BigInt(r.value as bigint | number | string),
  }));
}

/**
 * Stores one day's numbers for a company (worker, system context). Running it again for the
 * same day replaces that day's rows, so it is safe to repeat.
 */
export async function buildDailyStats(tx: TenantTx, orgId: string, day: CalendarDate) {
  await tx.dashboardDailyStat.deleteMany({
    where: { organizationId: orgId, day: calendarDateToDb(day) },
  });
  let rows = 0;
  for (const metric of Object.keys(DASHBOARD_METRICS) as DashboardMetric[]) {
    const data = (await count(tx, metric, day))
      .filter((r) => r.value !== 0n)
      .map((r) => ({
        organizationId: orgId,
        day: calendarDateToDb(day),
        metric,
        ownerUserId: r.owner_user_id,
        projectId: r.project_id,
        channelPartnerFirmId: r.channel_partner_firm_id,
        dimension: r.dimension,
        value: r.value,
      }));
    if (data.length) await tx.dashboardDailyStat.createMany({ data });
    rows += data.length;
  }
  return rows;
}

export interface BoardTotals {
  totals: Record<string, bigint>;
  byDimension: Record<string, Record<string, bigint>>;
  byDay: Record<string, Record<CalendarDate, bigint>>;
}

/**
 * A board's numbers for [from, to] in the person's context: stored days before today plus live
 * counts for today. Optional project filter (metrics without a project are kept only when no
 * project is chosen).
 */
export async function boardTotals(
  tx: TenantTx,
  input: {
    board: ReportBoard;
    from: CalendarDate;
    to: CalendarDate;
    today: CalendarDate;
    projectId?: string;
  },
): Promise<BoardTotals> {
  const metrics = (Object.keys(DASHBOARD_METRICS) as DashboardMetric[]).filter(
    (m) => DASHBOARD_METRICS[m].board === input.board,
  );
  const out: BoardTotals = { totals: {}, byDimension: {}, byDay: {} };
  const add = (metric: string, day: CalendarDate, dimension: string, value: bigint) => {
    out.totals[metric] = (out.totals[metric] ?? 0n) + value;
    const dims = (out.byDimension[metric] ??= {});
    if (dimension) dims[dimension] = (dims[dimension] ?? 0n) + value;
    const days = (out.byDay[metric] ??= {});
    days[day] = (days[day] ?? 0n) + value;
  };
  const stored = await tx.dashboardDailyStat.findMany({
    where: {
      metric: { in: metrics },
      day: {
        gte: calendarDateToDb(input.from),
        lte: calendarDateToDb(input.to),
        lt: calendarDateToDb(input.today),
      },
      ...(input.projectId ? { projectId: input.projectId } : {}),
    },
  });
  for (const s of stored) add(s.metric, calendarDateFromDb(s.day), s.dimension, s.value);
  if (input.to >= input.today && input.from <= input.today) {
    for (const metric of metrics) {
      for (const r of await count(tx, metric, input.today)) {
        if (input.projectId && r.project_id !== input.projectId) continue;
        add(metric, input.today, r.dimension, r.value);
      }
    }
  }
  return out;
}

/** Snapshot metrics are not added up over days: the board shows the last day's value. */
export const SNAPSHOT_METRICS = new Set<DashboardMetric>([
  "collections_overdue",
  "brokerage_expected",
]);

/** Plain-text weekly summary lines (English and Hindi labels), from a person's own totals. */
export function weeklySummaryLines(totals: Record<string, bigint>, locale: string): string[] {
  const hi = locale === "hi";
  const n = (k: DashboardMetric) => String(totals[k] ?? 0n);
  const visitRate = rateBp(totals.visits_done ?? 0n, totals.visits_scheduled ?? 0n);
  return hi
    ? [
        `नए लीड: ${n("leads_new")}`,
        `नई पूछताछ: ${n("enquiries_new")}`,
        `साइट विज़िट: ${n("visits_done")} पूरी (${(visitRate / 100).toFixed(0)}%)`,
        `बुकिंग: ${n("bookings_new")}`,
        `AI बातचीत: ${n("advisor_conversations")}, व्यक्ति को सौंपी गई: ${n("advisor_handovers")}`,
        `सर्विस अनुरोध: ${n("service_new")} नए, ${n("service_resolved")} हल`,
      ]
    : [
        `New leads: ${n("leads_new")}`,
        `New enquiries: ${n("enquiries_new")}`,
        `Site visits: ${n("visits_done")} done (${(visitRate / 100).toFixed(0)}% of scheduled)`,
        `Bookings: ${n("bookings_new")}`,
        `AI conversations: ${n("advisor_conversations")}, handed to a person: ${n("advisor_handovers")}`,
        `Service requests: ${n("service_new")} new, ${n("service_resolved")} resolved`,
      ];
}
