import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Alert, Card, ErrorState, PageHeader, Spinner } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";

interface SystemHealth {
  status: "healthy" | "degraded";
  release: string;
  outbox: { pending: number; lagSeconds: number };
  database: { activeConnections: number; maxConnections: number; usedPct: number };
  webhooks: { failedLastHour: number };
  ai: { costPaiseLastHour: number };
  activeAlerts: Array<{ kind: string; severity: string; value: number; threshold: number }>;
  uptimeTargets: Array<{ name: string; url: string }>;
}

export function SystemHealthPage() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ["platform-system-health"],
    queryFn: () => api.get<SystemHealth>("/platform/system-health"),
    refetchInterval: 30_000,
  });

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader
        title={t("platform.systemHealth.title")}
        intro={t("platform.systemHealth.intro")}
      />
      {q.isPending ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <Alert tone={q.data.status === "healthy" ? "success" : "warning"}>
            {t(`platform.systemHealth.status.${q.data.status}`)} ·{" "}
            {t("platform.systemHealth.release")}: {q.data.release}
          </Alert>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card title={t("platform.systemHealth.outbox")}>
              <div className="text-2xl font-semibold">{q.data.outbox.pending}</div>
              <div className="text-sm text-ink-muted">
                {t("platform.systemHealth.lagSeconds", {
                  defaultValue: "{{value}}s",
                  value: q.data.outbox.lagSeconds,
                })}
              </div>
            </Card>
            <Card title={t("platform.systemHealth.database")}>
              <div className="text-2xl font-semibold">
                {q.data.database.activeConnections}/{q.data.database.maxConnections}
              </div>
              <div className="text-sm text-ink-muted">{q.data.database.usedPct}%</div>
            </Card>
            <Card title={t("platform.systemHealth.webhooks")}>
              <div className="text-2xl font-semibold">{q.data.webhooks.failedLastHour}</div>
            </Card>
            <Card title={t("platform.systemHealth.aiCost")}>
              <div className="text-2xl font-semibold">
                ₹{(q.data.ai.costPaiseLastHour / 100).toFixed(2)}
              </div>
            </Card>
          </div>
          <Card title={t("platform.systemHealth.uptime")}>
            <ul className="space-y-1 text-sm">
              {q.data.uptimeTargets.map((u) => (
                <li key={u.name} className="flex justify-between">
                  <span>{u.name}</span>
                  <span className="font-mono text-ink-muted">{u.url}</span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
