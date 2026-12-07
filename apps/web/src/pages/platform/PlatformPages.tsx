import { EmergencyStopCard } from "../../campaigns/EmergencyStopCard.tsx";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@eigen/shared";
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

interface Company {
  id: string;
  name: string;
  type: string;
  city: string | null;
  status: string;
  createdAt: string;
  memberCount: number;
}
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

export function PlatformHomePage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const locale = currentLocale();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const companies = useQuery({
    queryKey: ["platform-companies", query],
    queryFn: () =>
      api.get<{ items: Company[]; total: number }>(
        `/platform/companies?search=${encodeURIComponent(query)}`,
      ),
    placeholderData: keepPreviousData,
  });
  const signups = useQuery({
    queryKey: ["platform-signups"],
    queryFn: () => api.get<Signup[]>("/platform/signups"),
  });
  const failed = useQuery({
    queryKey: ["platform-failed"],
    queryFn: () => api.get<FailedJob[]>("/platform/failed-jobs"),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQuery(search);
  };
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={t("platform.title")} intro={t("platform.intro")} />
      <EmergencyStopCard />
      <Card title={t("platform.companies.title")}>
        <form onSubmit={submit} role="search" className="mb-4 flex items-end gap-2">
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
        {companies.isPending ? (
          <Spinner />
        ) : companies.isError ? (
          <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />
        ) : (
          <Table
            caption={t("platform.companies.count", { count: companies.data.total })}
            rows={companies.data.items}
            rowKey={(c) => c.id}
            empty={t("platform.companies.empty")}
            columns={[
              {
                key: "name",
                header: t("company.fields.name"),
                cell: (c) => (
                  <Link
                    to={`/platform/companies/${c.id}`}
                    className="font-medium text-brand-marigold underline "
                  >
                    {c.name}
                  </Link>
                ),
              },
              {
                key: "type",
                header: t("company.fields.type"),
                cell: (c) => dt(`company.types.${c.type}`),
              },
              { key: "city", header: t("company.fields.city"), cell: (c) => c.city ?? "—" },
              {
                key: "created",
                header: t("platform.created"),
                cell: (c) => formatDateTime(c.createdAt, { locale, timeStyle: undefined }),
              },
              {
                key: "members",
                header: t("platform.members"),
                cell: (c) => c.memberCount,
                numeric: true,
              },
              {
                key: "status",
                header: t("team.members.status"),
                cell: (c) => dt(`platform.statuses.${c.status}`),
              },
            ]}
          />
        )}
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t("platform.signups.title")}>
          {signups.isPending ? (
            <Spinner />
          ) : signups.isError ? (
            <ErrorState error={signups.error} />
          ) : (
            <Table
              caption={t("platform.signups.title")}
              captionHidden
              rows={signups.data}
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
      </div>
    </div>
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

export function PlatformCompanyPage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const locale = currentLocale();
  const { id = "" } = useParams();
  const detail = useQuery({
    queryKey: ["platform-company", id],
    queryFn: () => api.get<Detail>(`/platform/companies/${id}`),
  });
  const [reason, setReason] = useState("");
  const setStatus = useAction(async (suspend: boolean) => {
    await api.post(
      `/platform/companies/${id}/${suspend ? "suspend" : "reactivate"}`,
      suspend ? { reason } : {},
    );
    setReason("");
    await detail.refetch();
  });
  if (detail.isPending) return <Spinner />;
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
  const d = detail.data;
  const rows: Array<[string, string]> = [
    [t("company.fields.type"), dt(`company.types.${d.type}`)],
    [t("company.fields.city"), [d.city, d.state].filter(Boolean).join(", ") || "—"],
    [t("team.members.status"), dt(`platform.statuses.${d.status}`)],
    [t("platform.created"), formatDateTime(d.createdAt, { locale })],
    [t("platform.members"), String(d.memberCount)],
    [t("platform.owners"), String(d.ownerCount)],
    [t("platform.pendingInvites"), String(d.pendingInvites)],
    [
      t("platform.supportUntil"),
      d.supportAccessUntil
        ? formatDateTime(d.supportAccessUntil, { locale })
        : t("platform.noSupport"),
    ],
  ];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void setStatus.run(true);
  };
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link to="/platform" className="text-sm text-brand-marigold underline ">
        {t("platform.back")}
      </Link>
      <PageHeader title={d.name} />
      <Card title={t("platform.summary")}>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-border py-1 ">
              <dt className="text-ink-muted ">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>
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
      <SupportViewCard id={d.id} hasGrant={Boolean(d.supportAccessUntil)} />
    </div>
  );
}
