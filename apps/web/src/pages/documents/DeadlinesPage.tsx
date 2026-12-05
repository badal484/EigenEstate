import { useState } from "react";
import { useTranslation } from "react-i18next";
import { todayIn, type DeadlineView } from "@eigen/shared";
import { Card, ErrorState, PageHeader, Spinner } from "../../components/ui/index.ts";
import { Tabs } from "../../crm/ui.tsx";
import { CheckList, DeadlineTable, useChecks, useDeadlines } from "../../documents/deadlines.tsx";

type View = "OVERDUE" | "WEEK" | "LATER" | "DONE" | "CHECKS";

/** Company deadlines: overdue, this week, later and finished; and checks for a person. */
export function DeadlinesPage() {
  const { t } = useTranslation();
  const [view, setView] = useState<View>("OVERDUE");
  const open = useDeadlines({ status: "OPEN" });
  const done = useDeadlines({ status: "DONE" });
  const checks = useChecks();
  const today = todayIn("Asia/Kolkata");
  const weekEnd = new Date(`${today}T00:00:00Z`);
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);
  const week = weekEnd.toISOString().slice(0, 10);
  const pick = (rows: DeadlineView[]) =>
    view === "OVERDUE"
      ? rows.filter((d) => d.status === "OVERDUE")
      : view === "WEEK"
        ? rows.filter((d) => d.status !== "OVERDUE" && d.dueDate && d.dueDate <= week)
        : rows.filter((d) => d.status !== "OVERDUE" && (!d.dueDate || d.dueDate > week));
  const source = view === "DONE" ? done : open;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("documents.deadlines.title")} intro={t("documents.deadlines.intro")} />
      <Card>
        <div className="flex flex-col gap-4">
          <Tabs<View>
            label={t("documents.deadlines.views")}
            value={view}
            onChange={setView}
            tabs={(["OVERDUE", "WEEK", "LATER", "DONE", "CHECKS"] as const).map((k) => ({
              key: k,
              label: t(`documents.deadlines.view.${k}`),
            }))}
          />
          {view === "CHECKS" ? (
            checks.isPending ? (
              <Spinner />
            ) : checks.isError ? (
              <ErrorState error={checks.error} onRetry={() => void checks.refetch()} />
            ) : (
              <CheckList rows={checks.data.items} />
            )
          ) : source.isPending ? (
            <Spinner />
          ) : source.isError ? (
            <ErrorState error={source.error} onRetry={() => void source.refetch()} />
          ) : (
            <DeadlineTable rows={view === "DONE" ? source.data.items : pick(source.data.items)} />
          )}
        </div>
      </Card>
    </div>
  );
}
