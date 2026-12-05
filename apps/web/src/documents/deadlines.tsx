import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { DeadlineView } from "@eigen/shared";
import { Button, Input, Select, Table } from "../components/ui/index.ts";
import { useFmt } from "../crm/format.ts";
import { TextLink, useRun } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import {
  CHECKS_KEY,
  DEADLINES_KEY,
  DeadlineStatusBadge,
  deadlineTitle,
  useDocT,
} from "./common.tsx";

export interface CheckView {
  id: string;
  code: string;
  dealId: string | null;
  documentId: string | null;
  details: unknown;
  resolvedAt: string | null;
  createdAt: string;
}

export function useDeadlines(params: { dealId?: string; status?: "OPEN" | "DONE" | "ALL" } = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();
  return useQuery({
    queryKey: [...DEADLINES_KEY, params],
    queryFn: () => api.get<{ items: DeadlineView[] }>(`/deadlines?${qs}`),
  });
}

export function useChecks(dealId?: string) {
  return useQuery({
    queryKey: [...CHECKS_KEY, dealId ?? "all"],
    queryFn: () =>
      api.get<{ items: CheckView[] }>(`/document-checks${dealId ? `?dealId=${dealId}` : ""}`),
  });
}

/** Close a deadline (done, waived, cancelled); a note is required and kept in the history. */
function CloseForm({ d, onDone }: { d: DeadlineView; onDone: () => void }) {
  const { t } = useTranslation();
  const dt = useDocT();
  const run = useRun();
  const [action, setAction] = useState("DONE");
  const [note, setNote] = useState("");
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () => api.post(`/deadlines/${d.id}/close`, { action, note }),
          t("documents.deadlines.closed"),
          [DEADLINES_KEY],
        ).then((ok) => ok && onDone());
      }}
    >
      <Select
        label={t("documents.deadlines.closeAs")}
        value={action}
        onChange={(e) => setAction(e.target.value)}
        options={["DONE", "WAIVED", "CANCELLED"].map((v) => ({
          value: v,
          label: dt("deadlineStatus", v),
        }))}
      />
      <Input
        label={t("documents.deadlines.note")}
        value={note}
        minLength={3}
        maxLength={500}
        required
        onChange={(e) => setNote(e.target.value)}
      />
      <Button size="sm" type="submit">
        {t("documents.deadlines.close")}
      </Button>
    </form>
  );
}

export function DeadlineTable({
  rows,
  showDeal = true,
}: {
  rows: DeadlineView[];
  showDeal?: boolean;
}) {
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const dt = useDocT();
  const [closing, setClosing] = useState<string | null>(null);
  const open = (d: DeadlineView) => !["DONE", "WAIVED", "CANCELLED"].includes(d.status);
  return (
    <Table<DeadlineView>
      caption={t("documents.deadlines.title")}
      captionHidden
      rowKey={(d) => d.id}
      rows={rows}
      empty={t("documents.deadlines.empty")}
      columns={[
        {
          key: "due",
          header: t("documents.deadlines.due"),
          cell: (d) => (d.dueDate ? fmt.date(d.dueDate) : t("documents.deadlines.waiting")),
        },
        {
          key: "what",
          header: t("documents.deadlines.what"),
          cell: (d) => (
            <span className="flex flex-col gap-1">
              <span className="font-medium">{deadlineTitle(d)}</span>
              <span className="text-xs text-slate-600 dark:text-slate-400">
                {dt("deadlineKind", d.kind)} · {dt("deadlineSource", d.source)}
                {d.ruleCode ? ` · ${d.ruleCode} v${d.ruleVersion ?? 1}` : ""}
                {d.audience === "BUYER" ? ` · ${t("documents.deadlines.buyerSees")}` : ""}
              </span>
              {d.clauseQuote && <span className="text-xs italic">“{d.clauseQuote}”</span>}
            </span>
          ),
        },
        {
          key: "amount",
          header: t("documents.deadlines.amount"),
          numeric: true,
          cell: (d) => (d.amountMinor ? fmt.money(d.amountMinor) : "—"),
        },
        {
          key: "status",
          header: t("documents.list.status"),
          cell: (d) => <DeadlineStatusBadge status={d.status} />,
        },
        ...(showDeal
          ? [
              {
                key: "deal",
                header: t("documents.list.linked"),
                cell: (d: DeadlineView) =>
                  d.dealId ? (
                    <TextLink to={`/deals/${d.dealId}`}>{t("documents.list.openDeal")}</TextLink>
                  ) : (
                    "—"
                  ),
              },
            ]
          : []),
        {
          key: "action",
          header: t("documents.deadlines.action"),
          cell: (d) =>
            !open(d) || !can("deadlines.manage") ? null : closing === d.id ? (
              <CloseForm d={d} onDone={() => setClosing(null)} />
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setClosing(d.id)}>
                {t("documents.deadlines.close")}
              </Button>
            ),
        },
      ]}
    />
  );
}

/** Add a deadline by hand (for things no document or rule covers). */
export function ManualDeadlineForm({ dealId, onDone }: { dealId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const run = useRun();
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () => api.post("/deadlines", { dealId, title, dueDate }),
          t("documents.deadlines.added"),
          [DEADLINES_KEY],
        ).then((ok) => ok && onDone());
      }}
    >
      <Input
        label={t("documents.deadlines.titleLabel")}
        value={title}
        minLength={3}
        maxLength={200}
        required
        onChange={(e) => setTitle(e.target.value)}
      />
      <Input
        label={t("documents.deadlines.due")}
        type="date"
        value={dueDate}
        required
        onChange={(e) => setDueDate(e.target.value)}
      />
      <Button size="sm" type="submit">
        {t("documents.deadlines.add")}
      </Button>
    </form>
  );
}

export function CheckList({ rows }: { rows: CheckView[] }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const dt = useDocT();
  const run = useRun();
  const [notes, setNotes] = useState<Record<string, string>>({});
  if (!rows.length) return <p className="text-sm">{t("documents.checks.empty")}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((c) => (
        <li
          key={c.id}
          className="flex flex-col gap-2 rounded-md border border-slate-200 p-3 dark:border-slate-800"
        >
          <span className="font-medium">{dt("check", c.code)}</span>
          <span className="text-xs text-slate-600 dark:text-slate-400">
            {fmt.dateTime(c.createdAt)}
            {c.dealId && (
              <>
                {" · "}
                <TextLink to={`/deals/${c.dealId}`}>{t("documents.list.openDeal")}</TextLink>
              </>
            )}
            {c.documentId && (
              <>
                {" · "}
                <TextLink to={`/documents/${c.documentId}`}>
                  {t("documents.checks.openDocument")}
                </TextLink>
              </>
            )}
          </span>
          {can("documents.review") && !c.resolvedAt && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () => api.post(`/document-checks/${c.id}/resolve`, { note: notes[c.id] ?? "" }),
                  t("documents.checks.resolved"),
                  [CHECKS_KEY],
                );
              }}
            >
              <Input
                label={t("documents.checks.note")}
                value={notes[c.id] ?? ""}
                minLength={3}
                maxLength={500}
                required
                onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))}
              />
              <Button size="sm" type="submit" variant="secondary">
                {t("documents.checks.resolve")}
              </Button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}
