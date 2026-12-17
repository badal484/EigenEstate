import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  type CrmHomeDto,
  type DeadlineView,
  type DocumentSummary,
  formatDateTime,
  type OrganizationResponse,
} from "@eigen/shared";
import { Badge, Card as UiCard, StatCard } from "@eigen/ui";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileCheck2,
  Plus,
  Upload,
  UserPlus,
} from "lucide-react";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  PageHeader,
  Spinner,
  useToast,
} from "../components/ui/index.ts";
import { currentLocale } from "../i18n/index.ts";
import { api, getHealth } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { useErrorText } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";
import { useEnumT, useStageName } from "../crm/format.ts";

function StatusDot({ tone }: { tone: "ok" | "error" | "pending" }) {
  const color = tone === "ok" ? "bg-success" : tone === "error" ? "bg-danger" : "bg-warning";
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

function QuickActions() {
  const { t } = useTranslation();
  const { can } = useSession();
  const actions: Array<{ to: string; label: string; icon: typeof Plus; allowed: boolean }> = [
    {
      to: "/contacts",
      label: t("home.quick.contact"),
      icon: UserPlus,
      allowed: can("crm.contacts.edit"),
    },
    { to: "/deals", label: t("home.quick.deal"), icon: Plus, allowed: can("crm.deals.edit") },
    {
      to: "/visits",
      label: t("home.quick.visit"),
      icon: CalendarClock,
      allowed: can("crm.contacts.edit"),
    },
    {
      to: "/documents",
      label: t("home.quick.document"),
      icon: Upload,
      allowed: can("documents.upload"),
    },
  ].filter((a) => a.allowed);
  if (!actions.length) return null;
  return (
    <UiCard density="dense">
      <div className="flex flex-wrap items-center justify-between gap-space-3">
        <span className="overline text-ink-muted">{t("home.quick.heading")}</span>
        <div className="flex flex-wrap items-center gap-space-2">
          {actions.map((a) => {
            const Icon = a.icon;
            return (
              <Link
                key={a.label}
                to={a.to}
                className="inline-flex min-h-control-md md:min-h-control-sm items-center gap-1.5 rounded-pill border border-border-control bg-surface-100 px-3 caption font-semibold text-ink hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <Icon className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
                <span>{a.label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </UiCard>
  );
}

function DashboardOverview() {
  const { t } = useTranslation();
  const { can } = useSession();
  const stageName = useStageName();
  const enumT = useEnumT();
  const locale = currentLocale();
  const canCrm = can("crm.contacts.view") || can("properties.view");
  const canDocs = can("documents.view");
  const [nextWeekCutoff] = useState(() =>
    new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
  );

  const home = useQuery({
    queryKey: ["crm", "home"],
    queryFn: () => api.get<CrmHomeDto>("/crm/home"),
    enabled: canCrm,
  });
  const docsReview = useQuery({
    queryKey: ["home", "docs-review"],
    queryFn: () => api.get<{ items: DocumentSummary[] }>("/documents?queue=REVIEW"),
    enabled: canDocs,
  });
  const deadlines = useQuery({
    queryKey: ["home", "deadlines"],
    queryFn: () => api.get<{ items: DeadlineView[] }>("/deadlines?status=OPEN"),
    enabled: canDocs,
  });
  const alerts = useQuery({
    queryKey: ["home", "alerts"],
    queryFn: () => api.get<{ items: Array<{ id: string }> }>("/support/alerts"),
  });

  if (!canCrm) return null;
  if (home.isPending) return <Spinner />;
  if (home.isError) return <ErrorState error={home.error} onRetry={() => void home.refetch()} />;

  const h = home.data;
  const tiles: Array<{ key: string; label: string; value: number; to: string }> = [
    {
      key: "newEnquiriesToday",
      label: t("home.crm.newEnquiriesToday"),
      value: h.newEnquiriesToday,
      to: "/contacts",
    },
    {
      key: "visitsThisWeek",
      label: t("home.crm.visitsThisWeek"),
      value: h.visitsThisWeek,
      to: "/visits",
    },
    {
      key: "myOverdueTasks",
      label: t("home.crm.myOverdueTasks"),
      value: h.myOverdueTasks,
      to: "/tasks",
    },
    { key: "tasksDueToday", label: t("home.crm.tasksToday"), value: h.tasksDueToday, to: "/tasks" },
    { key: "openDeals", label: t("home.crm.openDeals"), value: h.openDeals, to: "/deals" },
    {
      key: "availableUnits",
      label: t("home.crm.availableUnits"),
      value: h.availableUnits,
      to: "/projects",
    },
    { key: "activeHolds", label: t("home.crm.activeHolds"), value: h.activeHolds, to: "/bookings" },
    {
      key: "bookingsThisMonth",
      label: t("home.crm.bookingsThisMonth"),
      value: h.bookingsThisMonth,
      to: "/bookings",
    },
  ];

  const openStages = h.dealsByStage.filter((s) => s.type === "OPEN");
  const totalOpen = openStages.reduce((sum, s) => sum + s.count, 0);
  const largestStageCount = Math.max(0, ...openStages.map((s) => s.count));
  // Only one bar is highlighted: on a tie, the earliest stage in the pipeline.
  const topStageId =
    largestStageCount > 0
      ? openStages.find((s) => s.count === largestStageCount)?.stageId
      : undefined;

  const reviewCount = docsReview.data?.items.length ?? 0;
  const soonDeadlines = (deadlines.data?.items ?? []).filter(
    (d) => d.dueDate && d.dueDate <= nextWeekCutoff,
  ).length;
  const alertCount = alerts.data?.items.length ?? 0;

  const attentionItems: Array<{
    key: string;
    label: string;
    to: string;
    tone: "warning" | "danger" | "brand";
    icon: typeof AlertTriangle;
  }> = [];
  if (h.myOverdueTasks > 0) {
    attentionItems.push({
      key: "overdue",
      label: t("home.attention.overdueTasks", { count: h.myOverdueTasks }),
      to: "/tasks",
      tone: "danger",
      icon: Clock,
    });
  }
  if (h.holdsExpiringSoon > 0) {
    attentionItems.push({
      key: "holds",
      label: t("home.attention.holdsExpiring", { count: h.holdsExpiringSoon }),
      to: "/bookings",
      tone: "warning",
      icon: CalendarClock,
    });
  }
  if (h.unassignedEnquiries > 0) {
    attentionItems.push({
      key: "unassigned",
      label: t("home.attention.unassigned", { count: h.unassignedEnquiries }),
      to: "/contacts",
      tone: "brand",
      icon: UserPlus,
    });
  }
  if (reviewCount > 0) {
    attentionItems.push({
      key: "docs",
      label: t("home.attention.docsReview", { count: reviewCount }),
      to: "/documents",
      tone: "brand",
      icon: FileCheck2,
    });
  }
  if (soonDeadlines > 0) {
    attentionItems.push({
      key: "deadlines",
      label: t("home.attention.deadlinesSoon", { count: soonDeadlines }),
      to: "/deadlines",
      tone: "warning",
      icon: CalendarClock,
    });
  }
  if (alertCount > 0) {
    attentionItems.push({
      key: "alerts",
      label: t("home.attention.alerts", { count: alertCount }),
      to: "/support",
      tone: "danger",
      icon: AlertTriangle,
    });
  }

  return (
    <div className="flex flex-col gap-space-6">
      <div className="grid grid-cols-2 gap-space-3 md:grid-cols-4" data-testid="crm-counts">
        {tiles.map((tile) => (
          <Link
            key={tile.key}
            to={tile.to}
            data-testid={`stat-${tile.key}`}
            className="block rounded-lg transition-colors hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <StatCard
              label={tile.label}
              value={tile.value}
              className={cn(
                "h-full transition-colors hover:border-border-control",
                tile.value === 0 && "[&>div:nth-child(2)]:text-ink-muted",
              )}
              action={
                <ArrowRight
                  className="h-4 w-4 text-ink-muted shrink-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              }
            />
          </Link>
        ))}
      </div>

      {openStages.length > 0 && (
        <Card title={t("home.crm.dealsByStage")}>
          {totalOpen === 0 ? (
            <p className="body text-ink-muted">{t("home.crm.noOpenDeals")}</p>
          ) : (
            <ul className="flex flex-col gap-space-2" data-testid="deal-stages">
              {openStages.map((s) => {
                const pct = Math.round((s.count / totalOpen) * 100);
                const isLargest = s.stageId === topStageId;
                return (
                  <li
                    key={s.stageId}
                    className="grid grid-cols-[minmax(7rem,11rem)_1fr_5rem] items-center gap-space-3 body"
                  >
                    <span className="truncate text-ink">{stageName(s)}</span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-full overflow-hidden rounded-pill bg-surface-200"
                    >
                      <span
                        data-top={isLargest ? "true" : undefined}
                        className={cn(
                          "block h-full rounded-pill transition-all",
                          isLargest ? "bg-chart-1" : "bg-ink-muted/40",
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                    <span className="text-right caption text-ink-muted tabular-nums">
                      <span className="font-semibold text-ink">{s.count}</span>
                      {" · "}
                      {t("home.crm.percent", { value: pct })}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      <div className="grid grid-cols-1 gap-space-4 lg:grid-cols-2">
        <div data-testid="needs-attention">
          <Card title={t("home.attention.heading")}>
            {attentionItems.length === 0 ? (
              <p className="flex items-center gap-2 body text-ink-muted">
                <CheckCircle2
                  className="h-4 w-4 text-success shrink-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>{t("home.attention.none")}</span>
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {attentionItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.key}>
                      <Link
                        to={item.to}
                        aria-label={item.label}
                        className="flex min-h-control-md items-center justify-between gap-space-2 py-space-2 hover:bg-surface-200 rounded-md px-space-2 -mx-space-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                      >
                        <span className="flex items-center gap-space-2 body text-ink">
                          <Icon
                            className="h-4 w-4 text-ink-muted shrink-0"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                          <span>{item.label}</span>
                        </span>
                        <Badge tone={item.tone} dot={false}>
                          {t("home.viewAll")}
                        </Badge>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <Card
          title={t("home.activity.heading")}
          actions={
            <Link to="/deals" className="caption font-semibold text-brand-marigold hover:underline">
              {t("home.viewAll")}
            </Link>
          }
        >
          {h.recentActivity.length === 0 ? (
            <p className="body text-ink-muted">{t("home.activity.none")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {h.recentActivity.map((a) => {
                const to = a.dealId
                  ? `/deals/${a.dealId}`
                  : a.contactId
                    ? `/contacts/${a.contactId}`
                    : "/contacts";
                return (
                  <li key={a.id}>
                    <Link
                      to={to}
                      className="flex items-center justify-between gap-space-3 py-space-2 hover:bg-surface-200 rounded-md px-space-2 -mx-space-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      <div className="min-w-0">
                        <p className="truncate body text-ink">{enumT("activity", a.type)}</p>
                        {a.contactName && (
                          <p className="truncate caption text-ink-muted">{a.contactName}</p>
                        )}
                      </div>
                      <span className="shrink-0 caption text-ink-muted tabular-nums">
                        {formatDateTime(a.occurredAt, { locale })}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

/** Compact "Get started" checklist. */
function Checklist() {
  const { t } = useTranslation();
  const { can } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [expanded, setExpanded] = useState(false);
  const org = useQuery({
    queryKey: ["organization"],
    queryFn: () => api.get<OrganizationResponse>("/organization"),
  });
  if (org.isPending) return <Spinner />;
  if (org.isError) return <ErrorState error={org.error} onRetry={() => void org.refetch()} />;
  const items = org.data.checklist;
  const doneCount = items.filter((i) => i.status === "DONE").length;
  const visible = items.filter((i) => i.status !== "DISMISSED");
  const shown = expanded ? visible : visible.slice(0, 1);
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
    <Card
      title={t("home.checklist.heading")}
      actions={
        <Badge tone={doneCount === items.length ? "success" : "neutral"} dot={false}>
          {t("home.checklist.progress", { done: doneCount, total: items.length })}
        </Badge>
      }
    >
      <ul className="flex flex-col divide-y divide-border">
        {shown.map((item) => (
          <li
            key={item.key}
            className="flex flex-wrap items-center justify-between gap-2 py-space-2"
          >
            <div className="min-w-0 flex-1">
              <p className="body font-medium text-ink">
                {t(`home.checklist.items.${item.key}.title`)}
              </p>
              <p className="truncate caption text-ink-muted">
                {t(`home.checklist.items.${item.key}.body`)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {item.status === "DONE" ? (
                <Badge tone="success">{t("home.checklist.done")}</Badge>
              ) : item.status === "TODO" && CHECKLIST_LINKS[item.key] ? (
                <Link
                  to={CHECKLIST_LINKS[item.key]!}
                  className="inline-flex min-h-control-md md:min-h-control-sm items-center rounded-pill bg-primary px-3 caption font-semibold text-on-primary hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {t("home.checklist.start")}
                </Link>
              ) : (
                <Badge tone="neutral" dot={false}>
                  {t("nav.comingSoon")}
                </Badge>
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
        <p className="body text-ink-muted">{t("home.checklist.allHidden")}</p>
      )}
      <div className="mt-space-2 flex flex-wrap items-center gap-space-2">
        {visible.length > 3 && (
          <Button size="sm" variant="ghost" onClick={() => setExpanded((e) => !e)}>
            {expanded ? t("home.checklist.showLess") : t("home.checklist.showAll")}
          </Button>
        )}
        {hidden.length > 0 && can("onboarding.manage") && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => hidden.forEach((i) => void setDismissed(i.key, false))}
          >
            {t("home.checklist.showHidden", { count: hidden.length })}
          </Button>
        )}
      </div>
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
            <p className="flex items-center gap-2 font-medium text-danger">
              <StatusDot tone="error" />
              {t("home.status.error")}
            </p>
            <p className="text-sm text-ink-muted">{t("home.status.errorHint")}</p>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 font-medium text-success" data-testid="health-ok">
              <StatusDot tone="ok" />
              {t("home.status.ok")}
            </p>
            <p className="text-sm text-ink-muted">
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
  if (!org) {
    // Staff with no company of their own start in the staff pages, not company setup.
    return <Navigate to={session?.user.isPlatformAdmin ? "/platform" : "/onboarding"} replace />;
  }
  // No plan paid for yet (ADR 0075): the person who can pay goes to the plans; others are told why.
  if (org.status === "ACTIVE" && org.awaitingPayment) {
    if (org.permissions.includes("billing.manage")) return <Navigate to="/billing/plans" replace />;
    return (
      <Alert tone="warning">
        {t("billing.banner.awaitingPaymentMember", { company: org.name })}
      </Alert>
    );
  }
  if (
    org.status === "ACTIVE" &&
    org.onboardingStep !== "DONE" &&
    org.permissions.includes("onboarding.manage")
  ) {
    return <Navigate to="/onboarding" replace />;
  }
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-space-6">
      <PageHeader
        title={t("home.title", { name: session.user.name })}
        intro={t("home.intro", { company: org.name })}
      />
      <QuickActions />
      <DashboardOverview />
      <Checklist />
      <SystemStatus />
    </div>
  );
}
