import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Alert, Card, ErrorState, PageHeader, Spinner } from "../../components/ui/index.ts";
import { useFmt } from "../../crm/format.ts";
import { Badge, TextLink, type Tone } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";

type CheckStatus = "ok" | "warn" | "bad" | "unknown";
interface HealthCheck {
  key: string;
  status: CheckStatus;
  values: Record<string, string | number>;
}
interface SystemHealth {
  status: "healthy" | "attention" | "problem";
  release: string;
  checks: HealthCheck[];
  today: {
    calls: number;
    voiceCostPaise: number;
    lastCallAt: string | null;
    aiCostPaiseLastHour: number;
  };
  uptimeTargets: Array<{ name: string; url: string }>;
}

const TONE: Record<CheckStatus, Tone> = {
  ok: "green",
  warn: "amber",
  bad: "red",
  unknown: "slate",
};
const HEADLINE = { healthy: "success", attention: "warning", problem: "error" } as const;

/** The sentence for one check: by state when the check has one, else by its status. */
function sentenceKey(c: HealthCheck): string {
  const base = `platform.systemHealth.checks.${c.key}`;
  if (c.status === "unknown") return `${base}.unknown`;
  if (typeof c.values.state === "string") return `${base}.${c.values.state.replace(/ /g, "_")}`;
  return `${base}.${c.status === "ok" ? "ok" : "problem"}`;
}

export function SystemHealthPage() {
  const { t } = useTranslation();
  // Check names and sentences are built from the check key sent by the API.
  const tKey = t as unknown as (key: string, values?: Record<string, unknown>) => string;
  const fmt = useFmt();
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
          <Alert tone={HEADLINE[q.data.status]}>
            {t(`platform.systemHealth.status.${q.data.status}`)} ·{" "}
            {t("platform.systemHealth.version", { release: q.data.release })}
          </Alert>
          <Card>
            <ul
              className="flex flex-col divide-y divide-border"
              aria-label={t("platform.systemHealth.checksLabel")}
            >
              {q.data.checks.map((c) => (
                <li key={c.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                  <span className="w-40 shrink-0 font-medium">
                    {tKey(`platform.systemHealth.checks.${c.key}.name`)}
                  </span>
                  <Badge tone={TONE[c.status]}>
                    {t(`platform.systemHealth.state.${c.status}`)}
                  </Badge>
                  <span className="min-w-0 flex-1 text-sm text-ink-muted">
                    {tKey(sentenceKey(c), c.values)}
                    {c.key === "invoiceDetails" && c.status !== "ok" && (
                      <>
                        {" "}
                        <TextLink to="/platform/billing">
                          {t("platform.systemHealth.checks.invoiceDetails.fix")}
                        </TextLink>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title={t("platform.systemHealth.todayTitle")}>
            <dl className="grid gap-4 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-ink-muted">{t("platform.systemHealth.callsToday")}</dt>
                <dd className="text-2xl font-semibold">{fmt.number(q.data.today.calls)}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">{t("platform.systemHealth.callCostToday")}</dt>
                <dd className="text-2xl font-semibold">
                  {fmt.money(String(q.data.today.voiceCostPaise))}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">{t("platform.systemHealth.aiCostHour")}</dt>
                <dd className="text-2xl font-semibold">
                  {fmt.money(String(q.data.today.aiCostPaiseLastHour))}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">{t("platform.systemHealth.lastCall")}</dt>
                <dd className="font-semibold">
                  {q.data.today.lastCallAt
                    ? fmt.dateTime(q.data.today.lastCallAt)
                    : t("platform.systemHealth.noCalls")}
                </dd>
              </div>
            </dl>
          </Card>
          <Card title={t("platform.systemHealth.uptime")}>
            <p className="mb-2 text-sm text-ink-muted">{t("platform.systemHealth.uptimeHint")}</p>
            <ul className="space-y-1 text-sm">
              {q.data.uptimeTargets.map((u) => (
                <li key={u.name} className="flex justify-between gap-4">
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
