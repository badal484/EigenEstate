import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@eigen/shared";
import {
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useDynamicT } from "../../lib/forms.ts";

interface Entry {
  id: string;
  action: string;
  actorType: "USER" | "PLATFORM_ADMIN" | "SYSTEM" | "AI_ADVISOR";
  actorName: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}
interface Page {
  items: Entry[];
  total: number;
  page: number;
  pageSize: number;
}
interface Member {
  userId: string;
  name: string;
}

const ACTION_GROUPS = ["organization.", "member.", "ownership.", "support_access.", "privacy."];
const PAGE_SIZE = 25;

export function AuditLogPage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const locale = currentLocale();
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () => api.get<Member[]>("/team/members"),
    retry: false,
  });
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (actor) params.set("actorUserId", actor);
  if (action) params.set("action", action);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const log = useQuery({
    queryKey: ["audit", params.toString()],
    queryFn: () => api.get<Page>(`/audit-events?${params.toString()}`),
    placeholderData: keepPreviousData,
  });
  const filter = (fn: (v: string) => void) => (e: { target: { value: string } }) => {
    fn(e.target.value);
    setPage(1);
  };
  const pages = log.data ? Math.max(1, Math.ceil(log.data.total / PAGE_SIZE)) : 1;
  const who = (e: Entry) =>
    e.actorType === "SYSTEM"
      ? t("audit.system")
      : e.actorType === "AI_ADVISOR"
        ? t("audit.aiAdvisor")
        : e.actorType === "PLATFORM_ADMIN"
          ? t("audit.support", { name: e.actorName ?? "" })
          : (e.actorName ?? "—");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader title={t("audit.title")} intro={t("audit.intro")} />
      <Card title={t("audit.filters")}>
        <div className="grid gap-3 sm:grid-cols-4">
          <Select
            label={t("audit.person")}
            value={actor}
            onChange={filter(setActor)}
            options={[
              { value: "", label: t("audit.anyone") },
              ...(members.data ?? []).map((m) => ({ value: m.userId, label: m.name })),
            ]}
          />
          <Select
            label={t("audit.action")}
            value={action}
            onChange={filter(setAction)}
            options={[
              { value: "", label: t("audit.anyAction") },
              ...ACTION_GROUPS.map((g) => ({
                value: g,
                label: dt(`audit.groups.${g.slice(0, -1)}`),
              })),
            ]}
          />
          <Input label={t("audit.from")} type="date" value={from} onChange={filter(setFrom)} />
          <Input label={t("audit.to")} type="date" value={to} onChange={filter(setTo)} />
        </div>
      </Card>
      <Card title={t("audit.entries")}>
        {log.isPending ? (
          <Spinner />
        ) : log.isError ? (
          <ErrorState error={log.error} onRetry={() => void log.refetch()} />
        ) : (
          <>
            <Table
              caption={t("audit.entries")}
              captionHidden
              rows={log.data.items}
              rowKey={(e) => e.id}
              empty={t("audit.empty")}
              columns={[
                {
                  key: "when",
                  header: t("audit.when"),
                  cell: (e) => formatDateTime(e.createdAt, { locale }),
                },
                { key: "who", header: t("audit.who"), cell: who },
                {
                  key: "what",
                  header: t("audit.what"),
                  cell: (e) => dt(`audit.actions.${e.action}`, e.action),
                },
              ]}
            />
            <nav
              aria-label={t("audit.pagination")}
              className="mt-4 flex items-center justify-between gap-2 text-sm"
            >
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                {t("audit.previous")}
              </Button>
              <span>{t("audit.pageOf", { page, pages, total: log.data.total })}</span>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
              >
                {t("audit.next")}
              </Button>
            </nav>
          </>
        )}
      </Card>
    </div>
  );
}
