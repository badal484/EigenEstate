import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { z } from "zod";
import { formatNumber, REPORT_BOARDS, type ReportBoard, type reportSchema } from "@eigen/shared";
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
import { Tabs } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { qs } from "../../support/api.ts";

type Report = z.infer<typeof reportSchema>;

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
            <Button type="submit" size="sm">
              {t("reports.apply")}
            </Button>
            {can("reports.export") && (
              <a
                className="text-sm font-medium text-brand-700 underline dark:text-brand-400"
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
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t("reports.scope", { scope: t(`reports.scopeValue.${q.data.scope}`) })} · {q.data.from}{" "}
            – {q.data.to}
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {q.data.tiles.map((tile) => {
              const inner = (
                <>
                  <span className="text-sm text-slate-600 dark:text-slate-400">
                    {metric(tile.key)}
                  </span>
                  <span className="text-2xl font-semibold">{value(tile.value, tile.format)}</span>
                </>
              );
              return tile.link ? (
                <Link
                  key={tile.key}
                  to={tile.link}
                  className="flex flex-col gap-1 rounded-lg border border-slate-200 bg-white p-4 hover:border-brand-600 dark:border-slate-800 dark:bg-slate-900"
                >
                  {inner}
                </Link>
              ) : (
                <div
                  key={tile.key}
                  className="flex flex-col gap-1 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  {inner}
                </div>
              );
            })}
          </div>
          {q.data.series
            .filter((s) => s.points.length > 0)
            .map((s) => {
              const max = Math.max(1, ...s.points.map((p) => p.value));
              return (
                <Card key={s.key} title={`${metric(s.key)} · ${t("reports.daily")}`}>
                  <ul className="flex h-32 items-end gap-1" aria-label={metric(s.key)}>
                    {s.points.map((p) => (
                      <li
                        key={p.day}
                        title={`${p.day}: ${p.value}`}
                        className="min-w-1 flex-1 rounded-t bg-brand-600/80"
                        style={{ height: `${Math.max(2, (p.value / max) * 100)}%` }}
                      />
                    ))}
                  </ul>
                </Card>
              );
            })}
          {q.data.tables.map((tb) => (
            <Card key={tb.key} title={`${metric(tb.key)} · ${t("reports.split")}`}>
              <table className="w-full text-sm">
                <tbody>
                  {tb.rows.map((r) => (
                    <tr
                      key={String(r[0])}
                      className="border-t border-slate-100 dark:border-slate-800"
                    >
                      <td className="py-1">{String(r[0])}</td>
                      <td className="py-1 text-right">{formatNumber(Number(r[1]), locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
          {q.data.tiles.every((x) => x.value === "0") && (
            <p className="text-sm text-slate-500">{t("reports.noData")}</p>
          )}
        </>
      )}
    </div>
  );
}
