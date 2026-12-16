import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { formatDayOf } from "@eigen/shared";
import { EmergencyStopCard } from "../../campaigns/EmergencyStopCard.tsx";
import {
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useFmt } from "../../crm/format.ts";
import { Badge, type Tone } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useDynamicT } from "../../lib/forms.ts";
import { cn } from "../../lib/cn.ts";
import { FailedJobsCard, SignupsCard } from "./PlatformPages.tsx";

type CheckStatus = "ok" | "warn" | "bad" | "unknown";
interface HealthCheck {
  key: string;
  status: CheckStatus;
}
interface NeedsYouItem {
  kind: string;
  severity: "urgent" | "today" | "info";
  organizationId?: string;
  companyName?: string;
  count?: number;
  amountPaise?: string;
}
/** One company's numbers (counts and money only). */
export interface CompanyStats {
  organizationId: string;
  name: string;
  type: string;
  city: string | null;
  status: string;
  createdAt: string;
  billingStatus: string | null;
  trialEndsAt: string | null;
  planName: Record<string, string> | null;
  walletPaise: string;
  unpaidPaise: string;
  callsToday: number;
  calls7d: number;
  calls30d: number;
  reached30d: number;
  machine30d: number;
  noAnswer30d: number;
  failed30d: number;
  callbacks30d: number;
  visits30d: number;
  phoneCostPaise30d: string;
  aiCostPaise30d: string;
  contacts: number;
  members: number;
  lastActiveAt: string | null;
  lastCallAt: string | null;
  numbersActive: number;
  numbersDeclared: number;
  whatsappConnected: boolean;
  emailConnected: boolean;
}
interface Today {
  health: { status: "healthy" | "attention" | "problem"; checks: HealthCheck[] };
  numbers: {
    callsToday: number;
    reachedToday: number;
    machineToday: number;
    noAnswerToday: number;
    failedToday: number;
    callbacksToday: number;
    visitsToday: number;
    liveNow: number;
    callCostPaiseToday: string;
    aiCostPaiseToday: string;
    moneyInPaiseMonth: string;
    invoicesMonth: number;
  };
  needsYou: NeedsYouItem[];
  companies: CompanyStats[];
}

const CHECK_TONE: Record<CheckStatus, Tone> = {
  ok: "green",
  warn: "amber",
  bad: "red",
  unknown: "slate",
};
const SEVERITY_TONE = { urgent: "red", today: "amber", info: "blue" } as const;
const BILLING_TONE: Record<string, Tone> = {
  ACTIVE: "green",
  TRIALING: "green",
  AWAITING_PAYMENT: "blue",
  PAST_DUE: "amber",
  RESTRICTED: "red",
  SUSPENDED: "red",
};

/** "Free until 31 Dec 2030", "Active", "Waiting to pay"…, and its colour. */
export function useCompanyStatus() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  return (c: Pick<CompanyStats, "status" | "billingStatus" | "trialEndsAt">) => {
    if (c.status !== "ACTIVE") {
      return { label: dt(`platform.statuses.${c.status}`, c.status), tone: "red" as Tone };
    }
    const b = c.billingStatus ?? "";
    const label =
      b === "TRIALING" && c.trialEndsAt
        ? t("platformBilling.freeUntil", {
            date: formatDayOf(c.trialEndsAt, { locale: currentLocale() }),
          })
        : dt(`billing.status.${b}`, b);
    return { label, tone: BILLING_TONE[b] ?? ("slate" as Tone) };
  };
}

export function planNameOf(c: Pick<CompanyStats, "planName">): string {
  return c.planName ? (c.planName[currentLocale()] ?? c.planName.en ?? "—") : "—";
}

type Filter = "all" | "active" | "waiting" | "late" | "paused";
const FILTERS: Filter[] = ["all", "active", "waiting", "late", "paused"];
const inFilter = (c: CompanyStats, f: Filter) =>
  f === "all" ||
  (f === "paused"
    ? c.status !== "ACTIVE" || c.billingStatus === "SUSPENDED"
    : c.status === "ACTIVE" &&
      (f === "active"
        ? c.billingStatus === "ACTIVE" || c.billingStatus === "TRIALING"
        : f === "waiting"
          ? c.billingStatus === "AWAITING_PAYMENT"
          : c.billingStatus === "PAST_DUE" || c.billingStatus === "RESTRICTED"));

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-100 p-space-4">
      <div className="caption text-ink-muted">{label}</div>
      <div className="heading-2 mt-space-1 text-ink">{value}</div>
      <div className="caption text-ink-muted">{sub}</div>
    </div>
  );
}

function Bar({
  label,
  value,
  total,
  color,
}: {
  label: string;
  value: number;
  total: number;
  color: string;
}) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between gap-space-2 body">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      <div className="mt-space-1 h-space-2 rounded-pill bg-surface-200">
        <div className={cn("h-space-2 rounded-pill", color)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function NeedsYouCard({ items }: { items: NeedsYouItem[] }) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const fmt = useFmt();
  // The line's words are chosen by the kind the API sends.
  const tKey = t as unknown as (key: string, values?: Record<string, unknown>) => string;
  const line = (i: NeedsYouItem) => {
    const values = {
      count: i.count ?? 0,
      company: i.companyName ?? "",
      amount: fmt.money(i.amountPaise),
    };
    if (i.kind.startsWith("health.")) {
      const key = i.kind.slice("health.".length);
      return {
        text: t("platformToday.needs.health", {
          check: dt(`platform.systemHealth.checks.${key}.name`, key),
        }),
        to: "/platform/system-health",
        action: t("platformToday.open"),
      };
    }
    const to =
      i.kind === "invoiceDetails"
        ? "/platform/billing"
        : i.kind === "ticketsWaiting"
          ? "/platform/support"
          : `/platform/companies/${i.organizationId ?? ""}`;
    const action =
      i.kind === "invoiceDetails"
        ? t("platformToday.fix")
        : i.kind === "ticketsWaiting"
          ? t("platformToday.answer")
          : t("platformToday.open");
    return { text: tKey(`platformToday.needs.${i.kind}`, values), to, action };
  };
  return (
    <Card title={t("platformToday.needsTitle")}>
      <p className="mb-space-3 body text-ink-muted">{t("platformToday.needsIntro")}</p>
      {items.length === 0 ? (
        <p className="body text-ink-muted">{t("platformToday.needsEmpty")}</p>
      ) : (
        <ol className="flex flex-col">
          {items.map((i, n) => {
            const l = line(i);
            return (
              <li
                key={`${i.kind}-${i.organizationId ?? n}`}
                className="flex flex-wrap items-center gap-space-3 border-b border-border py-space-3 last:border-b-0"
              >
                <Badge tone={SEVERITY_TONE[i.severity]}>
                  {t(`platformToday.severity.${i.severity}`)}
                </Badge>
                <span className="min-w-0 flex-1 body">{l.text}</span>
                <Link
                  to={l.to}
                  className="body font-medium text-ink underline-offset-2 hover:text-brand-marigold hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {l.action}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

function CompaniesCard({ companies }: { companies: CompanyStats[] }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const statusOf = useCompanyStatus();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const q = query.trim().toLowerCase();
  const rows = companies.filter(
    (c) =>
      inFilter(c, filter) &&
      (!q || c.name.toLowerCase().includes(q) || (c.city ?? "").toLowerCase().includes(q)),
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQuery(search);
  };
  return (
    <Card title={t("platformToday.companiesTitle")}>
      <form onSubmit={submit} role="search" className="mb-space-3 flex items-end gap-space-2">
        <div className="flex-1">
          <Input
            label={t("platform.companies.search")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary">
          {t("platform.companies.searchButton")}
        </Button>
      </form>
      <div className="mb-space-3 flex flex-wrap gap-space-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={cn(
              "rounded-pill px-space-3 py-space-1 caption focus-visible:outline-2 focus-visible:outline-focus-ring",
              filter === f ? "bg-primary text-on-primary" : "bg-surface-200 text-ink",
            )}
          >
            {t(`platformToday.filter.${f}`)} {companies.filter((c) => inFilter(c, f)).length}
          </button>
        ))}
      </div>
      <Table<CompanyStats>
        caption={t("platform.companies.count", { count: rows.length })}
        captionHidden
        rows={rows}
        rowKey={(c) => c.organizationId}
        empty={t("platform.companies.empty")}
        columns={[
          {
            key: "name",
            header: t("platformToday.col.company"),
            cell: (c) => (
              <Link
                to={`/platform/companies/${c.organizationId}`}
                className="font-medium text-ink underline underline-offset-2 hover:text-brand-marigold"
              >
                {c.name}
              </Link>
            ),
          },
          {
            key: "status",
            header: t("platformToday.col.status"),
            cell: (c) => {
              const s = statusOf(c);
              return <Badge tone={s.tone}>{s.label}</Badge>;
            },
          },
          { key: "plan", header: t("platformToday.col.plan"), cell: (c) => planNameOf(c) },
          {
            key: "calls",
            header: t("platformToday.col.calls7d"),
            numeric: true,
            cell: (c) => fmt.number(c.calls7d),
          },
          {
            key: "wallet",
            header: t("platformToday.col.wallet"),
            numeric: true,
            cell: (c) => fmt.money(c.walletPaise),
          },
          {
            key: "active",
            header: t("platformToday.col.lastActive"),
            cell: (c) => (c.lastActiveAt ? fmt.dateTime(c.lastActiveAt) : t("platformToday.never")),
          },
        ]}
      />
    </Card>
  );
}

/** The staff home: is everything fine, what needs me, today's numbers, the companies. */
export function TodayPage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ["platform-today"],
    queryFn: () => api.get<Today>("/platform/today"),
    refetchInterval: 60_000,
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const { health, numbers: n, needsYou, companies } = q.data;
  const notOk = health.checks.filter((c) => c.status !== "ok").length;
  const callTotal = n.reachedToday + n.machineToday + n.noAnswerToday + n.failedToday;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-space-6">
      <PageHeader
        title={t("platformToday.title")}
        intro={t("platformToday.date", {
          date: formatDayOf(new Date(), { locale: currentLocale() }),
        })}
      />

      <section
        aria-label={t("platformToday.healthLabel")}
        className={cn(
          "flex flex-wrap items-center gap-space-2 rounded-lg px-space-4 py-space-3",
          health.status === "healthy"
            ? "bg-success-soft"
            : health.status === "attention"
              ? "bg-warning-soft"
              : "bg-danger-soft",
        )}
      >
        <strong className="mr-space-2 body text-ink">
          {notOk === 0
            ? t("platformToday.healthAllGood")
            : t("platformToday.healthNeedsLook", { count: notOk, total: health.checks.length })}
        </strong>
        {health.checks.map((c) => (
          <Badge key={c.key} tone={CHECK_TONE[c.status]}>
            {dt(`platform.systemHealth.checks.${c.key}.name`, c.key)}
          </Badge>
        ))}
        <Link
          to="/platform/system-health"
          className="ml-auto body font-medium text-ink underline underline-offset-2 hover:text-brand-marigold"
        >
          {t("platformToday.healthLink")}
        </Link>
      </section>

      <section
        aria-label={t("platformToday.numbersLabel")}
        className="grid grid-cols-2 gap-space-3 md:grid-cols-3 lg:grid-cols-5"
      >
        <Tile
          label={t("platformToday.callsToday")}
          value={fmt.number(n.callsToday)}
          sub={t("platformToday.reachedSub", { count: n.reachedToday })}
        />
        <Tile
          label={t("platformToday.callCost")}
          value={fmt.money(n.callCostPaiseToday)}
          sub={t("platformToday.callCostSub")}
        />
        <Tile
          label={t("platformToday.aiCost")}
          value={fmt.money(n.aiCostPaiseToday)}
          sub={t("platformToday.aiCostSub")}
        />
        <Tile
          label={t("platformToday.moneyIn")}
          value={fmt.money(n.moneyInPaiseMonth)}
          sub={t("platformToday.moneyInSub", { count: n.invoicesMonth })}
        />
        <Tile
          label={t("platformToday.liveNow")}
          value={fmt.number(n.liveNow)}
          sub={n.liveNow === 0 ? t("platformToday.liveNowSafe") : t("platformToday.liveNowBusy")}
        />
      </section>

      <div className="grid gap-space-6 lg:grid-cols-2">
        <NeedsYouCard items={needsYou} />
        <Card title={t("platformToday.callsTitle")}>
          <div className="flex flex-col gap-space-3">
            <Bar
              label={t("platformToday.reached")}
              value={n.reachedToday}
              total={callTotal}
              color="bg-chart-1"
            />
            <Bar
              label={t("platformToday.machine")}
              value={n.machineToday}
              total={callTotal}
              color="bg-chart-2"
            />
            <Bar
              label={t("platformToday.noAnswer")}
              value={n.noAnswerToday}
              total={callTotal}
              color="bg-chart-3"
            />
            <Bar
              label={t("platformToday.failed")}
              value={n.failedToday}
              total={callTotal}
              color="bg-chart-4"
            />
            <p className="body text-ink-muted">
              {t("platformToday.callbacksVisits", {
                callbacks: n.callbacksToday,
                visits: n.visitsToday,
              })}
            </p>
          </div>
        </Card>
      </div>

      <CompaniesCard companies={companies} />

      <EmergencyStopCard />
      <div className="grid gap-space-6 lg:grid-cols-2">
        <SignupsCard />
        <FailedJobsCard />
      </div>
    </div>
  );
}
