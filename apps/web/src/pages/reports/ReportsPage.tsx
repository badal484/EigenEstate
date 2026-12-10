import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { z } from "zod";
import {
  type CalendarDate,
  formatCalendarDate,
  formatNumber,
  REPORT_BOARDS,
  type ReportBoard,
  type reportSchema,
} from "@eigen/shared";
import {
  Button,
  Card,
  Checkbox,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  useToast,
} from "../../components/ui/index.ts";
import { useFmt } from "../../crm/format.ts";
import { cn } from "../../lib/cn.ts";
import { Tabs } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { qs } from "../../support/api.ts";

type Report = z.infer<typeof reportSchema>;

/** Every calendar day from `from` to `to` (YYYY-MM-DD), so days with nothing still show. */
function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let d = Date.parse(`${from}T00:00:00Z`); d <= end && out.length < 400; d += 86_400_000) {
    out.push(new Date(d).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * One metric, one bar per day: dates under the bars, the busiest day labelled, the exact
 * number on hover, and a total. Days without data show as zero instead of disappearing.
 */
function DailyBars({
  label,
  from,
  to,
  points,
}: {
  label: string;
  from: string;
  to: string;
  points: Array<{ day: string; value: number }>;
}) {
  const { t } = useTranslation();
  const locale = currentLocale();
  const byDay = new Map(points.map((p) => [p.day, p.value]));
  const days = daysBetween(from, to).map((day) => ({ day, value: byDay.get(day) ?? 0 }));
  const max = Math.max(1, ...days.map((d) => d.value));
  const total = days.reduce((sum, d) => sum + d.value, 0);
  const peak = days.reduce((best, d) => (d.value > best.value ? d : best), days[0]!);
  const short = (day: string) => formatCalendarDate(day as CalendarDate, locale, "medium");
  const num = (n: number) => formatNumber(n, locale);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-ink-muted">
        {t("reports.dailyTotal", { total: num(total) })}
        {peak.value > 0 &&
          ` · ${t("reports.dailyPeak", { day: short(peak.day), value: num(peak.value) })}`}
      </p>
      <ul className="flex h-36 items-end gap-0.5 border-b border-border pt-6" aria-label={label}>
        {days.map((d, i) => (
          <li
            key={d.day}
            aria-label={`${short(d.day)}: ${num(d.value)}`}
            className="group relative flex h-full max-w-12 flex-1 items-end justify-center"
          >
            {d.value > 0 && (
              <span
                className="block w-full rounded-t bg-chart-1 group-hover:opacity-80"
                style={{ height: `${(d.value / max) * 100}%` }}
              />
            )}
            {d.day === peak.day && d.value > 0 && (
              <span className="absolute -top-5 text-xs font-semibold text-ink tabular-nums group-hover:hidden">
                {num(d.value)}
              </span>
            )}
            <span
              className={cn(
                "pointer-events-none absolute -top-5 z-10 hidden whitespace-nowrap rounded bg-surface-200 px-1.5 py-0.5 text-xs text-ink shadow group-hover:block",
                i > days.length / 2 ? "right-0" : "left-0",
              )}
            >
              {short(d.day)}: <span className="font-semibold tabular-nums">{num(d.value)}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between text-xs text-ink-muted" aria-hidden="true">
        <span>{short(from)}</span>
        {days.length > 2 && <span>{short(days[Math.floor(days.length / 2)]!.day)}</span>}
        <span>{short(to)}</span>
      </div>
    </div>
  );
}

function WeeklyToggle() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["weekly-report"],
    queryFn: () => api.get<{ enabled: boolean }>("/account/weekly-report"),
  });
  const set = useMutation({
    mutationFn: (enabled: boolean) =>
      api.put<{ enabled: boolean }>("/account/weekly-report", { enabled }),
    onSuccess: (r) => {
      toast.show(r.enabled ? t("reports.weeklyOn") : t("reports.weeklyOff"), "success");
      void qc.invalidateQueries({ queryKey: ["weekly-report"] });
    },
  });
  if (!q.data) return null;
  return (
    <Checkbox
      label={t("reports.weekly")}
      checked={q.data.enabled}
      onChange={(e) => set.mutate(e.target.checked)}
    />
  );
}

/** Seven boards; every number is from records the person may see and links to its list. */
export function ReportsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const locale = currentLocale();
  const [board, setBoard] = useState<ReportBoard>("sales");
  const [range, setRange] = useState({ from: "", to: "" });
  const [applied, setApplied] = useState(range);
  const q = useQuery({
    queryKey: ["reports", board, applied],
    queryFn: () => api.get<Report>(`/reports/${board}${qs(applied)}`),
  });
  const metric = (k: string) => t(`reports.metric.${k as "leads_new"}`);
  const value = (v: string, format: string) =>
    format === "money" ? fmt.money(v) : formatNumber(Number(v), locale);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("reports.title")} intro={t("reports.intro")} />
      <Card>
        <div className="flex flex-col gap-4">
          <Tabs<ReportBoard>
            label={t("reports.title")}
            value={board}
            onChange={setBoard}
            tabs={REPORT_BOARDS.map((b) => ({ key: b, label: t(`reports.board.${b}`) }))}
          />
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setApplied(range);
            }}
          >
            <Input
              label={t("reports.from")}
              type="date"
              value={range.from}
              onChange={(e) => setRange({ ...range, from: e.target.value })}
            />
            <Input
              label={t("reports.to")}
              type="date"
              value={range.to}
              onChange={(e) => setRange({ ...range, to: e.target.value })}
            />
            <Button type="submit" size="sm" loading={q.isFetching} brandLoader>
              {t("reports.apply")}
            </Button>
            {can("reports.export") && (
              <a
                className="text-sm font-medium text-brand-marigold underline "
                href={`/api/v1/reports/${board}/export.csv${qs(applied)}`}
              >
                {t("reports.export")}
              </a>
            )}
          </form>
          <WeeklyToggle />
        </div>
      </Card>
      {q.isPending ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <p className="text-sm text-ink-muted ">
            {t("reports.scope", { scope: t(`reports.scopeValue.${q.data.scope}`) })} · {q.data.from}{" "}
            – {q.data.to}
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {q.data.tiles.map((tile) => {
              const inner = (
                <>
                  <span className="text-sm text-ink-muted ">{metric(tile.key)}</span>
                  <span className="text-2xl font-semibold">{value(tile.value, tile.format)}</span>
                </>
              );
              return tile.link ? (
                <Link
                  key={tile.key}
                  to={tile.link}
                  className="flex flex-col gap-1 rounded-lg border border-border bg-surface-100 p-4 hover:border-brand-marigold "
                >
                  {inner}
                </Link>
              ) : (
                <div
                  key={tile.key}
                  className="flex flex-col gap-1 rounded-lg border border-border bg-surface-100 p-4 "
                >
                  {inner}
                </div>
              );
            })}
          </div>
          {q.data.series
            .filter((s) => s.points.length > 0)
            .map((s) => (
              <Card key={s.key} title={`${metric(s.key)} · ${t("reports.daily")}`}>
                <DailyBars
                  label={metric(s.key)}
                  from={q.data.from}
                  to={q.data.to}
                  points={s.points}
                />
              </Card>
            ))}
          {q.data.tables.map((tb) => (
            <Card key={tb.key} title={`${metric(tb.key)} · ${t("reports.split")}`}>
              <table className="w-full text-sm">
                <tbody>
                  {tb.rows.map((r) => (
                    <tr key={String(r[0])} className="border-t border-border ">
                      <td className="py-1">{String(r[0])}</td>
                      <td className="py-1 text-right">{formatNumber(Number(r[1]), locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
          {q.data.tiles.every((x) => x.value === "0") && (
            <p className="text-sm text-ink-muted">{t("reports.noData")}</p>
          )}
        </>
      )}
    </div>
  );
}
