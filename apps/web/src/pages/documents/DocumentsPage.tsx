import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { DocumentSummary } from "@eigen/shared";
import {
  Alert,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useFmt } from "../../crm/format.ts";
import { Badge, Tabs, TextLink } from "../../crm/ui.tsx";
import {
  AskPanel,
  DOCS_KEY,
  DocumentStatusBadge,
  UploadBox,
  useDocT,
} from "../../documents/common.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";

type Inbox = "ALL" | "UNASSIGNED" | "ATTENTION" | "REVIEW";

export function useDocumentList(inbox: Inbox, extra: Record<string, string> = {}) {
  const qs = new URLSearchParams({ inbox, ...extra }).toString();
  return useQuery({
    queryKey: [...DOCS_KEY, "list", inbox, extra],
    queryFn: () => api.get<{ items: DocumentSummary[] }>(`/documents?${qs}`),
    // Documents move through scanning and reading on their own: refresh while any is busy.
    refetchInterval: (q) =>
      q.state.data?.items.some((d) => ["PENDING_SCAN", "PROCESSING"].includes(d.status))
        ? 3000
        : false,
  });
}

export function DocumentTable({ rows, caption }: { rows: DocumentSummary[]; caption: string }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const dt = useDocT();
  return (
    <Table<DocumentSummary>
      caption={caption}
      captionHidden
      rowKey={(d) => d.id}
      rows={rows}
      empty={t("documents.list.empty")}
      columns={[
        {
          key: "name",
          header: t("documents.list.file"),
          cell: (d) => (
            <span className="flex flex-col gap-1">
              <TextLink to={`/documents/${d.id}`}>{d.fileName}</TextLink>
              <span className="text-xs text-slate-600 dark:text-slate-400">
                {dt("type", d.type)}
                {d.pageCount ? ` · ${t("documents.list.pages", { count: d.pageCount })}` : ""}
              </span>
            </span>
          ),
        },
        {
          key: "status",
          header: t("documents.list.status"),
          cell: (d) => (
            <span className="flex flex-wrap gap-1">
              <DocumentStatusBadge status={d.status} />
              {d.sensitivity === "IDENTITY" && (
                <Badge tone="violet">{t("documents.list.identity")}</Badge>
              )}
            </span>
          ),
        },
        {
          key: "review",
          header: t("documents.list.toReview"),
          numeric: true,
          cell: (d) => (d.proposedFields ? fmt.number(d.proposedFields) : "—"),
        },
        {
          key: "linked",
          header: t("documents.list.linked"),
          cell: (d) =>
            d.dealId ? (
              <TextLink to={`/deals/${d.dealId}`}>{t("documents.list.openDeal")}</TextLink>
            ) : d.contactId ? (
              <TextLink to={`/contacts/${d.contactId}`}>{t("documents.list.openContact")}</TextLink>
            ) : (
              t("documents.list.unassigned")
            ),
        },
        {
          key: "when",
          header: t("documents.list.received"),
          cell: (d) => `${fmt.dateTime(d.createdAt)} · ${dt("source", d.source)}`,
        },
      ]}
    />
  );
}

/** The page allowance banner: from 80% of this month's pages, and when they are used up. */
export function AllowanceBanner() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ["documents", "settings"],
    queryFn: () =>
      api.get<{ monthlyPageAllowance: number; pagesUsedThisMonth: number }>("/documents/settings"),
  });
  if (!q.data) return null;
  const { monthlyPageAllowance: total, pagesUsedThisMonth: used } = q.data;
  const values = { used: fmt.number(used), total: fmt.number(total) };
  if (used >= total)
    return (
      <Alert tone="error">
        {t("documents.allowance.full", values)}{" "}
        <TextLink to="/settings/documents">{t("documents.allowance.settings")}</TextLink>
      </Alert>
    );
  if (used * 100 >= total * 80)
    return (
      <Alert tone="warning">
        {t("documents.allowance.nearly", values)}{" "}
        <TextLink to="/settings/documents">{t("documents.allowance.settings")}</TextLink>
      </Alert>
    );
  return null;
}

export function DocumentsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const [inbox, setInbox] = useState<Inbox>("ALL");
  const [q, setQ] = useState("");
  const list = useDocumentList(inbox, q.trim() ? { q: q.trim() } : {});
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("documents.title")} intro={t("documents.intro")} />
      <AllowanceBanner />
      {can("documents.upload") && (
        <Card>
          <UploadBox />
        </Card>
      )}
      <Card>
        <div className="flex flex-col gap-4">
          <Tabs<Inbox>
            label={t("documents.list.inboxes")}
            value={inbox}
            onChange={setInbox}
            tabs={(["ALL", "REVIEW", "UNASSIGNED", "ATTENTION"] as const).map((k) => ({
              key: k,
              label: t(`documents.list.inbox.${k}`),
            }))}
          />
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t(`documents.list.inboxHint.${inbox}`)}
          </p>
          <div className="max-w-sm">
            <Input
              label={t("documents.list.search")}
              value={q}
              maxLength={100}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          {list.isPending ? (
            <Spinner />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <DocumentTable rows={list.data.items} caption={t("documents.title")} />
          )}
        </div>
      </Card>
      <Card title={t("documents.ask.title")}>
        <AskPanel />
      </Card>
    </div>
  );
}
