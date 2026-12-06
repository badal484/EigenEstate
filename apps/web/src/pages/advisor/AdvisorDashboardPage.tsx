import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ADVISOR_SESSION_CHANNELS,
  ADVISOR_SESSION_STATUSES,
  type AdvisorSessionView,
  type advisorDashboardSchema,
} from "@eigen/shared";
import type { z } from "zod";
import {
  Alert,
  Card,
  Checkbox,
  ErrorState,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { ADVISOR_KEY, useCost } from "../../advisor/common.tsx";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";

type Dashboard = z.infer<typeof advisorDashboardSchema>;

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col rounded-lg border border-border p-3 ">
      <span className="text-xs text-ink-muted">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      {hint && <span className="text-xs text-ink-muted">{hint}</span>}
    </div>
  );
}

function Budget({ d }: { d: Dashboard }) {
  const { t } = useTranslation();
  const cost = useCost();
  const budget = Number(d.budgetMinor);
  const pct = budget > 0 ? Math.min(100, Math.round((Number(d.spentMinor) / budget) * 100)) : 0;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between text-sm">
        <span>
          {t("advisor.dashboard.spent", { spent: cost(d.spentMinor), budget: cost(d.budgetMinor) })}
        </span>
        <span className="tabular-nums">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={t("advisor.dashboard.budget")}
        className="h-2 overflow-hidden rounded bg-surface-200 "
      >
        <div
          className={
            pct >= 100 ? "h-full bg-danger" : pct >= 80 ? "h-full bg-warning" : "h-full bg-primary"
          }
          style={{ width: `${pct}%` }}
        />
      </div>
      {pct >= 100 && <Alert tone="error">{t("advisor.dashboard.overBudget")}</Alert>}
      {pct >= 80 && pct < 100 && <Alert tone="warning">{t("advisor.dashboard.nearBudget")}</Alert>}
    </div>
  );
}

function Sessions() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const cost = useCost();
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState("");
  const [drafts, setDrafts] = useState(false);
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (channel) params.set("channel", channel);
  if (drafts) params.set("drafts", "true");
  const q = useQuery({
    queryKey: [...ADVISOR_KEY, "sessions", params.toString()],
    queryFn: () => api.get<{ items: AdvisorSessionView[] }>(`/advisor/sessions?${params}`),
    refetchInterval: 30_000,
  });
  return (
    <Card title={t("advisor.sessions.title")}>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Select
          label={t("advisor.sessions.status")}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={enumOptions(
            "advisorSessionStatus",
            ADVISOR_SESSION_STATUSES,
            t("advisor.sessions.any"),
          )}
        />
        <Select
          label={t("advisor.sessions.channel")}
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          options={enumOptions(
            "advisorChannel",
            ADVISOR_SESSION_CHANNELS.filter((c) => c !== "PLAYGROUND"),
            t("advisor.sessions.any"),
          )}
        />
        <Checkbox
          label={t("advisor.sessions.onlyDrafts")}
          checked={drafts}
          onChange={(e) => setDrafts(e.target.checked)}
        />
      </div>
      {q.isPending ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <Table
          caption={t("advisor.sessions.title")}
          captionHidden
          rows={q.data.items}
          rowKey={(s) => s.id}
          empty={t("advisor.sessions.empty")}
          columns={[
            {
              key: "who",
              header: t("advisor.sessions.customer"),
              cell: (s) => (
                <TextLink to={`/advisor/sessions/${s.id}`}>
                  {s.contactName ?? t("advisor.sessions.visitor")}
                </TextLink>
              ),
            },
            {
              key: "channel",
              header: t("advisor.sessions.channel"),
              cell: (s) => enumT("advisorChannel", s.channel),
            },
            {
              key: "status",
              header: t("advisor.sessions.status"),
              cell: (s) => (
                <span className="flex flex-wrap gap-1">
                  <Badge
                    tone={
                      s.status === "HUMAN" ? "amber" : s.status === "CLOSED" ? "slate" : "green"
                    }
                  >
                    {enumT("advisorSessionStatus", s.status)}
                  </Badge>
                  {s.pendingDrafts > 0 && (
                    <Badge tone="amber">
                      {t("advisor.sessions.drafts", { count: s.pendingDrafts })}
                    </Badge>
                  )}
                </span>
              ),
            },
            {
              key: "handover",
              header: t("advisor.sessions.handover"),
              cell: (s) => (s.handoverReason ? enumT("handoverReason", s.handoverReason) : "—"),
            },
            {
              key: "turns",
              header: t("advisor.sessions.turns"),
              numeric: true,
              cell: (s) => fmt.number(s.turnCount),
            },
            {
              key: "cost",
              header: t("advisor.sessions.cost"),
              numeric: true,
              cell: (s) => cost(s.costMinor),
            },
            {
              key: "last",
              header: t("advisor.sessions.last"),
              cell: (s) => fmt.dateTime(s.lastCustomerAt ?? s.createdAt),
            },
          ]}
        />
      )}
    </Card>
  );
}

/** What the AI advisor did this month, what it cost, and every conversation it had. */
export function AdvisorDashboardPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const cost = useCost();
  const { can } = useSession();
  const q = useQuery({
    queryKey: [...ADVISOR_KEY, "dashboard"],
    queryFn: () => api.get<Dashboard>("/advisor/dashboard"),
    enabled: can("advisor.dashboard.view"),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("advisor.dashboard.title")}
        intro={t("advisor.dashboard.intro")}
        actions={
          <span className="flex flex-wrap gap-space-3" data-testid="advisor-links">
            {can("advisor.knowledge.manage") && (
              <TextLink to="/advisor/knowledge">{t("nav.knowledge")}</TextLink>
            )}
            {can("advisor.playground") && (
              <TextLink to="/advisor/playground">{t("nav.playground")}</TextLink>
            )}
          </span>
        }
      />
      {can("advisor.dashboard.view") &&
        (q.isPending ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <>
            <Card title={t("advisor.dashboard.month", { month: q.data.month })}>
              <div className="flex flex-col gap-4">
                <Budget d={q.data} />
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Stat
                    label={t("advisor.dashboard.conversations")}
                    value={fmt.number(q.data.conversations)}
                  />
                  <Stat
                    label={t("advisor.dashboard.resolved")}
                    value={`${fmt.number(q.data.resolvedByAiPercent)}%`}
                  />
                  <Stat
                    label={t("advisor.dashboard.handoverRate")}
                    value={`${fmt.number(q.data.handoverPercent)}%`}
                  />
                  <Stat
                    label={t("advisor.dashboard.replyTime")}
                    value={t("advisor.dashboard.seconds", {
                      value: fmt.number(Math.round(q.data.avgReplyMs / 100) / 10),
                    })}
                  />
                  <Stat label={t("advisor.dashboard.turns")} value={fmt.number(q.data.turns)} />
                  <Stat
                    label={t("advisor.dashboard.avgCost")}
                    value={cost(q.data.avgCostPerConversationMinor)}
                  />
                  <Stat
                    label={t("advisor.dashboard.visits")}
                    value={fmt.number(q.data.visitsBooked)}
                  />
                  <Stat
                    label={t("advisor.dashboard.handovers")}
                    value={fmt.number(q.data.handovers)}
                  />
                  <Stat
                    label={t("advisor.dashboard.pendingDrafts")}
                    value={fmt.number(q.data.pendingDrafts)}
                  />
                  <Stat
                    label={t("advisor.dashboard.grounding")}
                    value={fmt.number(q.data.grounding.failed)}
                    hint={t("advisor.dashboard.groundingHint", {
                      passed: fmt.number(q.data.grounding.passed),
                      retried: fmt.number(q.data.grounding.retried),
                    })}
                  />
                  <Stat
                    label={t("advisor.dashboard.injections")}
                    value={fmt.number(q.data.injectionAttempts)}
                  />
                  <Stat
                    label={t("advisor.dashboard.feedback")}
                    value={`👍 ${fmt.number(q.data.feedback.up)} · 👎 ${fmt.number(q.data.feedback.down)}`}
                  />
                </div>
              </div>
            </Card>
            <div className="grid gap-4 lg:grid-cols-3">
              <Card title={t("advisor.dashboard.byChannel")}>
                <ul className="flex flex-col gap-1 text-sm">
                  {q.data.byChannel.length === 0 && <li className="text-ink-muted">—</li>}
                  {q.data.byChannel.map((c) => (
                    <li key={c.channel} className="flex justify-between">
                      <span>{enumT("advisorChannel", c.channel)}</span>
                      <span className="tabular-nums">{fmt.number(c.conversations)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card title={t("advisor.dashboard.handoverReasons")}>
                <ul className="flex flex-col gap-1 text-sm">
                  {q.data.handoverReasons.length === 0 && <li className="text-ink-muted">—</li>}
                  {q.data.handoverReasons.map((r) => (
                    <li key={r.reason} className="flex justify-between">
                      <span>{enumT("handoverReason", r.reason)}</span>
                      <span className="tabular-nums">{fmt.number(r.count)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card title={t("advisor.dashboard.tools")}>
                <ul className="flex flex-col gap-1 text-sm">
                  {q.data.tools.length === 0 && <li className="text-ink-muted">—</li>}
                  {q.data.tools.map((tool) => (
                    <li key={tool.name} className="flex justify-between gap-2">
                      <code className="truncate">{tool.name}</code>
                      <span className="tabular-nums">
                        {t("advisor.dashboard.toolCalls", {
                          calls: fmt.number(tool.calls),
                          failures: fmt.number(tool.failures),
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </>
        ))}
      <Sessions />
    </div>
  );
}
