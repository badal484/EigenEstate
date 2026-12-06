import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
import { useTranslation } from "react-i18next";
import { type CrmHomeDto, formatDateTime, type OrganizationResponse } from "@eigen/shared";
import { Button, Card, ErrorState, PageHeader, Spinner, useToast } from "../components/ui/index.ts";
import { currentLocale } from "../i18n/index.ts";
import { api, getHealth } from "../lib/api.ts";
import { useErrorText } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";
import { useStageName } from "../crm/format.ts";

function StatusDot({ tone }: { tone: "ok" | "error" | "pending" }) {
  const color = tone === "ok" ? "bg-green-600" : tone === "error" ? "bg-red-600" : "bg-amber-500";
  return <span aria-hidden="true" className={`inline-block size-2.5 rounded-full ${color}`} />;
}

/** Where each ready checklist item is done. */
const CHECKLIST_LINKS: Partial<Record<string, string>> = {
  add_project: "/projects",
  connect_whatsapp: "/settings/channels",
  setup_ai_advisor: "/settings/advisor",
  setup_voice_advisor: "/settings/voice",
  upload_documents: "/documents",
  choose_plan: "/billing/plans",
};

/** Simple counts for the CRM (only what the person may see). */
function CrmCounts() {
  const { t } = useTranslation();
  const { can } = useSession();
  const stageName = useStageName();
  const home = useQuery({
    queryKey: ["crm", "home"],
    queryFn: () => api.get<CrmHomeDto>("/crm/home"),
  });
  if (!can("crm.contacts.view") && !can("properties.view")) return null;
  if (home.isPending) return <Spinner />;
  if (home.isError) return <ErrorState error={home.error} onRetry={() => void home.refetch()} />;
  const h = home.data;
  const tiles: Array<[string, number, string]> = [
    [t("home.crm.newEnquiriesToday"), h.newEnquiriesToday, "/contacts"],
    [t("home.crm.visitsThisWeek"), h.visitsThisWeek, "/visits"],
    [t("home.crm.myOverdueTasks"), h.myOverdueTasks, "/tasks"],
    [t("home.crm.tasksToday"), h.tasksDueToday, "/tasks"],
    [t("home.crm.openDeals"), h.openDeals, "/deals"],
    [t("home.crm.availableUnits"), h.availableUnits, "/projects"],
    [t("home.crm.activeHolds"), h.activeHolds, "/bookings"],
    [t("home.crm.bookingsThisMonth"), h.bookingsThisMonth, "/bookings"],
  ];
  const open = h.dealsByStage.filter((s) => s.type === "OPEN");
  const max = Math.max(1, ...open.map((s) => s.count));
  return (
    <Card title={t("home.crm.heading")}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="crm-counts">
        {tiles.map(([label, n, to]) => (
          <Link
            key={label}
            to={to}
            className="rounded-md border border-slate-200 p-3 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-600 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <p className="text-2xl font-semibold tabular-nums">{n}</p>
            <p className="text-sm text-slate-600 dark:text-slate-400">{label}</p>
          </Link>
        ))}
      </div>
      {open.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-sm font-semibold">{t("home.crm.dealsByStage")}</h3>
          <ul className="flex flex-col gap-1">
            {open.map((s) => (
              <li
                key={s.stageId}
                className="grid grid-cols-[10rem_1fr_2rem] items-center gap-2 text-sm"
              >
                <span className="truncate">{stageName(s)}</span>
                <span aria-hidden="true" className="h-2 rounded bg-slate-100 dark:bg-slate-800">
                  <span
                    className="block h-2 rounded bg-brand-600"
                    style={{ width: `${(s.count / max) * 100}%` }}
                  />
                </span>
                <span className="text-right tabular-nums">{s.count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** "Get started" items. Each becomes available when its module is built. */
function Checklist() {
  const { t } = useTranslation();
  const { can } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const org = useQuery({
    queryKey: ["organization"],
    queryFn: () => api.get<OrganizationResponse>("/organization"),
  });
  if (org.isPending) return <Spinner />;
  if (org.isError) return <ErrorState error={org.error} onRetry={() => void org.refetch()} />;
  const items = org.data.checklist;
  const visible = items.filter((i) => i.status !== "DISMISSED");
  const hidden = items.filter((i) => i.status === "DISMISSED");
  const setDismissed = async (key: string, dismissed: boolean) => {
    try {
      const updated = await api.patch<OrganizationResponse>("/organization/checklist", {
        key,
        dismissed,
      });
      client.setQueryData(["organization"], updated);
    } catch (e) {
      toast.show(errorText(e), "error");
    }
  };
  return (
    <Card title={t("home.checklist.heading")}>
      <ul className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
        {visible.map((item) => (
          <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div>
              <p className="font-medium">{t(`home.checklist.items.${item.key}.title`)}</p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {t(`home.checklist.items.${item.key}.body`)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {item.status === "DONE" ? (
                <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800 dark:bg-green-900/40 dark:text-green-200">
                  {t("home.checklist.done")}
                </span>
              ) : item.status === "TODO" && CHECKLIST_LINKS[item.key] ? (
                <Link
                  to={CHECKLIST_LINKS[item.key]!}
                  className="rounded-md bg-brand-700 px-3 py-1 text-sm font-medium text-white hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-brand-600"
                >
                  {t("home.checklist.start")}
                </Link>
              ) : (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {t("nav.comingSoon")}
                </span>
              )}
              {can("onboarding.manage") && (
                <Button size="sm" variant="ghost" onClick={() => void setDismissed(item.key, true)}>
                  {t("home.checklist.hide")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {visible.length === 0 && (
        <p className="text-sm text-slate-600">{t("home.checklist.allHidden")}</p>
      )}
      {hidden.length > 0 && can("onboarding.manage") && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-2"
          onClick={() => hidden.forEach((i) => void setDismissed(i.key, false))}
        >
          {t("home.checklist.showHidden", { count: hidden.length })}
        </Button>
      )}
    </Card>
  );
}

export function SystemStatus() {
  const { t } = useTranslation();
  const toast = useToast();
  const locale = currentLocale();
  const health = useQuery({ queryKey: ["health"], queryFn: getHealth, retry: false });
  const recheck = async () => {
    const result = await health.refetch();
    if (result.isSuccess) toast.show(t("home.status.refreshed"), "success");
  };
  return (
    <Card
      title={t("home.status.heading")}
      actions={
        <Button variant="secondary" size="sm" onClick={recheck} loading={health.isFetching}>
          {t("home.status.retry")}
        </Button>
      }
    >
      <div role="status" aria-live="polite" className="flex flex-col gap-1">
        {health.isPending ? (
          <p className="flex items-center gap-2">
            <StatusDot tone="pending" />
            {t("home.status.checking")}
          </p>
        ) : health.isError ? (
          <>
            <p className="flex items-center gap-2 font-medium text-red-700 dark:text-red-400">
              <StatusDot tone="error" />
              {t("home.status.error")}
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t("home.status.errorHint")}
            </p>
          </>
        ) : (
          <>
            <p
              className="flex items-center gap-2 font-medium text-green-700 dark:text-green-400"
              data-testid="health-ok"
            >
              <StatusDot tone="ok" />
              {t("home.status.ok")}
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t("home.status.version", { version: health.data.version })}
              {" · "}
              {t("home.status.checkedAt", { time: formatDateTime(health.data.time, { locale }) })}
            </p>
          </>
        )}
      </div>
    </Card>
  );
}

export function HomePage() {
  const { t } = useTranslation();
  const { session } = useSession();
  const org = session?.activeOrganization;
  if (!session) return null;
  if (!org) return <Navigate to="/onboarding" replace />;
  if (
    org.status === "ACTIVE" &&
    org.onboardingStep !== "DONE" &&
    org.permissions.includes("onboarding.manage")
  ) {
    return <Navigate to="/onboarding" replace />;
  }
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader
        title={t("home.title", { name: session.user.name })}
        intro={t("home.intro", { company: org.name })}
      />
      <CrmCounts />
      <Checklist />
      <SystemStatus />
    </div>
  );
}
