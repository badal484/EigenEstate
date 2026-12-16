import { useQuery } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { formatDateTime, formatDayOf } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";
import { api, ApiError } from "../../lib/api.ts";
import { useAction, useDynamicT } from "../../lib/forms.ts";
import { cn } from "../../lib/cn.ts";
import { useFmt } from "../../crm/format.ts";
import { Badge, TextLink } from "../../crm/ui.tsx";
import { type CompanyStats, planNameOf, useCompanyStatus } from "./TodayPage.tsx";

interface Signup {
  userId: string;
  name: string;
  email: string;
  createdAt: string;
  emailVerified: boolean;
  companyCount: number;
}
interface FailedJob {
  eventId: string;
  organizationName: string | null;
  type: string;
  attempts: number;
  lastError: string | null;
  failedAt: string;
}

/** Recent sign-ups (staff). */
export function SignupsCard() {
  const { t } = useTranslation();
  const locale = currentLocale();
  const signups = useQuery({
    queryKey: ["platform-signups"],
    queryFn: () => api.get<Signup[]>("/platform/signups"),
  });
  return (
    <Card title={t("platform.signups.title")}>
      {signups.isPending ? (
        <Spinner />
      ) : signups.isError ? (
        <ErrorState error={signups.error} />
      ) : (
        <Table
          caption={t("platform.signups.title")}
          captionHidden
          rows={signups.data.slice(0, 6)}
          rowKey={(s) => s.userId}
          columns={[
            {
              key: "name",
              header: t("auth.fields.name"),
              cell: (s) => <span title={s.email}>{s.name}</span>,
            },
            {
              key: "when",
              header: t("platform.created"),
              cell: (s) => formatDateTime(s.createdAt, { locale }),
            },
            {
              key: "verified",
              header: t("platform.signups.verified"),
              cell: (s) => (s.emailVerified ? t("common.yes") : t("common.no")),
            },
            {
              key: "companies",
              header: t("platform.signups.companies"),
              cell: (s) => s.companyCount,
              numeric: true,
            },
          ]}
        />
      )}
    </Card>
  );
}

/** Background jobs that failed (staff). */
export function FailedJobsCard() {
  const { t } = useTranslation();
  const locale = currentLocale();
  const failed = useQuery({
    queryKey: ["platform-failed"],
    queryFn: () => api.get<FailedJob[]>("/platform/failed-jobs"),
  });
  return (
    <Card title={t("platform.failed.title")}>
      {failed.isPending ? (
        <Spinner />
      ) : failed.isError ? (
        <ErrorState error={failed.error} />
      ) : (
        <Table
          caption={t("platform.failed.title")}
          captionHidden
          rows={failed.data}
          rowKey={(f) => f.eventId}
          empty={t("platform.failed.empty")}
          columns={[
            { key: "type", header: t("platform.failed.type"), cell: (f) => f.type },
            {
              key: "company",
              header: t("platform.failed.company"),
              cell: (f) => f.organizationName ?? "—",
            },
            {
              key: "attempts",
              header: t("platform.failed.attempts"),
              cell: (f) => f.attempts,
              numeric: true,
            },
            {
              key: "when",
              header: t("platform.failed.when"),
              cell: (f) => formatDateTime(f.failedAt, { locale }),
            },
          ]}
        />
      )}
    </Card>
  );
}

interface Detail {
  id: string;
  name: string;
  type: string;
  city: string | null;
  state: string | null;
  status: string;
  createdAt: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  memberCount: number;
  ownerCount: number;
  pendingInvites: number;
  supportAccessUntil: string | null;
}
interface SupportView {
  accessUntil: string;
  members: Array<{ name: string; email: string; role: string; status: string }>;
  recentAudit: Array<{ action: string; actorName: string | null; createdAt: string }>;
}

function SupportViewCard({ id, hasGrant }: { id: string; hasGrant: boolean }) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const locale = currentLocale();
  const [open, setOpen] = useState(false);
  const view = useQuery({
    queryKey: ["support-view", id],
    queryFn: () => api.get<SupportView>(`/platform/companies/${id}/support-view`),
    enabled: open && hasGrant,
    retry: false,
  });
  return (
    <Card title={t("platform.support.title")}>
      <p className="mb-3 text-sm text-ink-muted ">{t("platform.support.intro")}</p>
      {!open ? (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t("platform.support.open")}
        </Button>
      ) : !hasGrant ? (
        <Alert tone="info">{t("platform.support.noGrant")}</Alert>
      ) : view.isPending ? (
        <Spinner />
      ) : view.isError ? (
        view.error instanceof ApiError && view.error.code === "FORBIDDEN" ? (
          <Alert tone="info">{t("platform.support.noGrant")}</Alert>
        ) : (
          <ErrorState error={view.error} onRetry={() => void view.refetch()} />
        )
      ) : (
        <div className="flex flex-col gap-4">
          <Alert tone="warning">
            {t("platform.support.recorded", {
              until: formatDateTime(view.data.accessUntil, { locale }),
            })}
          </Alert>
          <Table
            caption={t("team.members.title")}
            rows={view.data.members}
            rowKey={(m) => m.email}
            columns={[
              { key: "name", header: t("team.members.name"), cell: (m) => m.name },
              { key: "email", header: t("auth.fields.email"), cell: (m) => m.email },
              { key: "role", header: t("team.members.role"), cell: (m) => dt(`roles.${m.role}`) },
            ]}
          />
          <Table
            caption={t("audit.entries")}
            rows={view.data.recentAudit}
            rowKey={(a) => a.createdAt + a.action}
            columns={[
              {
                key: "when",
                header: t("audit.when"),
                cell: (a) => formatDateTime(a.createdAt, { locale }),
              },
              { key: "who", header: t("audit.who"), cell: (a) => a.actorName ?? "—" },
              {
                key: "what",
                header: t("audit.what"),
                cell: (a) => dt(`audit.actions.${a.action}`, a.action),
              },
            ]}
          />
        </div>
      )}
    </Card>
  );
}

type CompanyTab = "overview" | "calls" | "money" | "account";
const COMPANY_TABS: CompanyTab[] = ["overview", "calls", "money", "account"];

function Fact({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-100 p-space-4">
      <div className="caption text-ink-muted">{label}</div>
      <div className="heading-2 mt-space-1 text-ink">{value}</div>
      <div className="caption text-ink-muted">{sub}</div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-space-3 border-b border-border py-space-2 body last:border-b-0">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-right font-medium text-ink">{children}</dd>
    </div>
  );
}

function SuspendCard({ d, onDone }: { d: Detail; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const setStatus = useAction(async (suspend: boolean) => {
    await api.post(
      `/platform/companies/${d.id}/${suspend ? "suspend" : "reactivate"}`,
      suspend ? { reason } : {},
    );
    setReason("");
    await onDone();
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void setStatus.run(true);
  };
  return (
    <Card title={t("platform.status.title")}>
      {setStatus.error && (
        <Alert tone="error" className="mb-3">
          {setStatus.error}
        </Alert>
      )}
      {d.status === "ACTIVE" ? (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input
            label={t("platform.status.reason")}
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div>
            <Button type="submit" variant="danger" loading={setStatus.busy}>
              {t("platform.status.suspend")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <Alert tone="warning">
            {t("platform.status.suspendedBecause", { reason: d.suspendedReason ?? "—" })}
          </Alert>
          <div>
            <Button loading={setStatus.busy} onClick={() => void setStatus.run(false)}>
              {t("platform.status.reactivate")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** One company for staff: its numbers and setup at a glance; its records only with a grant. */
export function PlatformCompanyPage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const fmt = useFmt();
  const locale = currentLocale();
  const statusOf = useCompanyStatus();
  const { id = "" } = useParams();
  const [tab, setTab] = useState<CompanyTab>("overview");
  const detail = useQuery({
    queryKey: ["platform-company", id],
    queryFn: () => api.get<Detail>(`/platform/companies/${id}`),
  });
  const stats = useQuery({
    queryKey: ["platform-company-stats", id],
    queryFn: () => api.get<CompanyStats>(`/platform/companies/${id}/stats`),
  });
  if (detail.isPending || stats.isPending) return <Spinner />;
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
  if (stats.isError) return <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />;
  const d = detail.data;
  const s = stats.data;
  const status = statusOf(s);
  const started = s.billingStatus === "ACTIVE" || s.billingStatus === "TRIALING";
  const yesNo = (ok: boolean, no = t("platformCompany.notYet")) => (
    <span className={ok ? "text-success" : "text-warning"}>
      {ok ? t("platformCompany.done") : no}
    </span>
  );
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-space-6">
      <Link to="/platform" className="body text-ink-muted underline underline-offset-2">
        {t("platform.back")}
      </Link>
      <div className="flex flex-col gap-space-2">
        <div className="flex flex-wrap items-center gap-space-3">
          <PageHeader title={d.name} />
          <Badge tone={status.tone}>{status.label}</Badge>
          <Badge tone="slate">{planNameOf(s)}</Badge>
        </div>
        <p className="body text-ink-muted">
          {t("platformCompany.meta", {
            type: dt(`company.types.${d.type}`),
            city: [d.city, d.state].filter(Boolean).join(", ") || "—",
            date: formatDayOf(d.createdAt, { locale }),
          })}
        </p>
      </div>

      <section className="grid grid-cols-2 gap-space-3 lg:grid-cols-4">
        <Fact
          label={t("platformCompany.facts.wallet")}
          value={fmt.money(s.walletPaise)}
          sub={t("platformCompany.facts.walletSub", { amount: fmt.money(s.unpaidPaise) })}
        />
        <Fact
          label={t("platformCompany.facts.calls")}
          value={fmt.number(s.calls30d)}
          sub={t("platformCompany.facts.callsSub", { count: s.callsToday })}
        />
        <Fact
          label={t("platformCompany.facts.contacts")}
          value={fmt.number(s.contacts)}
          sub={t("platform.pendingInvites") + ": " + String(d.pendingInvites)}
        />
        <Fact
          label={t("platformCompany.facts.team")}
          value={t("platformCompany.facts.teamCount", { count: s.members })}
          sub={t("platformCompany.facts.teamSub", {
            when: s.lastActiveAt ? fmt.dateTime(s.lastActiveAt) : t("platformToday.never"),
          })}
        />
      </section>

      <div
        role="tablist"
        aria-label={t("platformCompany.tabsLabel")}
        className="flex flex-wrap gap-space-1 border-b border-border"
      >
        {COMPANY_TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              "h-control-md px-space-4 body focus-visible:outline-2 focus-visible:outline-focus-ring",
              tab === k ? "border-b-2 border-ink font-semibold text-ink" : "text-ink-muted",
            )}
          >
            {t(`platformCompany.tabs.${k}`)}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="flex flex-col gap-space-6">
          <div className="grid gap-space-6 lg:grid-cols-2">
            <Card title={t("platformCompany.setupTitle")}>
              <dl>
                <Row label={t("platformCompany.setup.plan")}>{yesNo(started)}</Row>
                <Row label={t("platformCompany.setup.number")}>{yesNo(s.numbersActive > 0)}</Row>
                <Row label={t("platformCompany.setup.a2p")}>{yesNo(s.numbersDeclared > 0)}</Row>
                <Row label={t("platformCompany.setup.whatsapp")}>{yesNo(s.whatsappConnected)}</Row>
                <Row label={t("platformCompany.setup.email")}>
                  {s.emailConnected ? (
                    yesNo(true)
                  ) : (
                    <span className="text-ink-muted">{t("platformCompany.usesEigen")}</span>
                  )}
                </Row>
              </dl>
            </Card>
            <SupportViewCard id={d.id} hasGrant={Boolean(d.supportAccessUntil)} />
          </div>
        </div>
      )}

      {tab === "calls" && (
        <Card title={t("platformCompany.callsTitle")}>
          <p className="mb-space-3 body text-ink-muted">{t("platformCompany.callsNote")}</p>
          <dl className="max-w-xl">
            <Row label={t("platformToday.reached")}>{fmt.number(s.reached30d)}</Row>
            <Row label={t("platformToday.machine")}>{fmt.number(s.machine30d)}</Row>
            <Row label={t("platformToday.noAnswer")}>{fmt.number(s.noAnswer30d)}</Row>
            <Row label={t("platformToday.failed")}>{fmt.number(s.failed30d)}</Row>
            <Row label={t("platformCompany.callbacks")}>{fmt.number(s.callbacks30d)}</Row>
            <Row label={t("platformCompany.visits")}>{fmt.number(s.visits30d)}</Row>
            <Row label={t("platformCompany.lastCall")}>
              {s.lastCallAt ? fmt.dateTime(s.lastCallAt) : t("platformToday.never")}
            </Row>
          </dl>
        </Card>
      )}

      {tab === "money" && (
        <Card title={t("platformCompany.tabs.money")}>
          <dl className="max-w-xl">
            <Row label={t("platformCompany.money.plan")}>{planNameOf(s)}</Row>
            <Row label={t("platformCompany.money.status")}>{status.label}</Row>
            <Row label={t("platformCompany.money.wallet")}>{fmt.money(s.walletPaise)}</Row>
            <Row label={t("platformCompany.money.unpaid")}>{fmt.money(s.unpaidPaise)}</Row>
            <Row label={t("platformCompany.money.phoneCost")}>{fmt.money(s.phoneCostPaise30d)}</Row>
            <Row label={t("platformCompany.money.aiCost")}>{fmt.money(s.aiCostPaise30d)}</Row>
          </dl>
          <div className="mt-space-4">
            <TextLink to="/platform/billing">{t("platformCompany.money.manage")}</TextLink>
          </div>
        </Card>
      )}

      {tab === "account" && (
        <div className="grid gap-space-6 lg:grid-cols-2">
          <Card title={t("platform.summary")}>
            <dl>
              <Row label={t("platform.members")}>{String(d.memberCount)}</Row>
              <Row label={t("platform.owners")}>{String(d.ownerCount)}</Row>
              <Row label={t("platform.pendingInvites")}>{String(d.pendingInvites)}</Row>
              <Row label={t("platform.supportUntil")}>
                {d.supportAccessUntil
                  ? formatDateTime(d.supportAccessUntil, { locale })
                  : t("platform.noSupport")}
              </Row>
            </dl>
          </Card>
          <SuspendCard d={d} onDone={() => detail.refetch()} />
        </div>
      )}
    </div>
  );
}
