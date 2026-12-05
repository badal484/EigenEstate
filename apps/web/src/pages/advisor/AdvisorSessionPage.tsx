import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import type { advisorSessionDetailSchema } from "@eigen/shared";
import type { z } from "zod";
import { Alert, Button, Card, ErrorState, PageHeader, Spinner } from "../../components/ui/index.ts";
import {
  ADVISOR_KEY,
  AdvisorMessage,
  GroundingBadge,
  ToolCalls,
  useCost,
} from "../../advisor/common.tsx";
import { useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Facts, TextArea, TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { localeName } from "../../notify/common.tsx";

export type SessionDetail = z.infer<typeof advisorSessionDetailSchema>;

/** Take over / give back, and (web chat) a reply box for the team member. */
export function SessionControls({
  s,
  refresh,
}: {
  s: SessionDetail;
  refresh: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const { can } = useSession();
  const run = useRun();
  const [text, setText] = useState("");
  if (!can("advisor.review") || s.status === "CLOSED") return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {s.status === "AI_ACTIVE" ? (
          <Button
            variant="secondary"
            onClick={() =>
              void run(
                () => api.post(`/advisor/sessions/${s.id}/take-over`),
                t("advisor.session.tookOver"),
                refresh,
              )
            }
          >
            {t("advisor.session.takeOver")}
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={() =>
              void run(
                () => api.post(`/advisor/sessions/${s.id}/give-back`),
                t("advisor.session.gaveBack"),
                refresh,
              )
            }
          >
            {t("advisor.session.giveBack")}
          </Button>
        )}
        {s.conversationId && <TextLink to="/inbox">{t("advisor.session.openInbox")}</TextLink>}
      </div>
      {s.channel === "WEB_CHAT" && can("inbox.reply") && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              () => api.post(`/advisor/sessions/${s.id}/reply`, { text }),
              t("advisor.session.replied"),
              refresh,
            ).then((ok) => ok && setText(""));
          }}
        >
          <TextArea
            label={t("advisor.session.reply")}
            hint={t("advisor.session.replyHint")}
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div>
            <Button type="submit" size="sm">
              {t("advisor.session.send")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** One AI conversation: transcript, drafts to review, and what the advisor did in each turn. */
export function AdvisorSessionPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const cost = useCost();
  const key = [...ADVISOR_KEY, "session", id] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<SessionDetail>(`/advisor/sessions/${id}`),
    refetchInterval: 15_000,
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const s = q.data;
  const refresh = [key, [...ADVISOR_KEY, "sessions"]] as const;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={s.contactName ?? t("advisor.sessions.visitor")}
        intro={`${enumT("advisorChannel", s.channel)} · ${fmt.dateTime(s.createdAt)}`}
      />
      {s.status === "HUMAN" && s.handoverSummary && (
        <Alert tone="warning">
          <p className="font-medium">
            {t("advisor.session.handedOver", {
              reason: enumT("handoverReason", s.handoverReason ?? ""),
            })}
          </p>
          <p className="whitespace-pre-wrap">{s.handoverSummary}</p>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <Card title={t("advisor.session.transcript")}>
          <ol
            className="flex flex-col gap-2 rounded-md bg-slate-50 p-3 dark:bg-slate-900"
            data-testid="advisor-transcript"
          >
            {s.messages.map((m) => (
              <AdvisorMessage key={m.id} message={m} invalidate={refresh} />
            ))}
          </ol>
        </Card>
        <div className="flex flex-col gap-4">
          <Card title={t("advisor.session.details")}>
            <Facts
              items={[
                [
                  t("advisor.sessions.status"),
                  <Badge key="s" tone={s.status === "HUMAN" ? "amber" : "green"}>
                    {enumT("advisorSessionStatus", s.status)}
                  </Badge>,
                ],
                [
                  t("advisor.session.customer"),
                  s.contactId ? (
                    <TextLink to={`/contacts/${s.contactId}`}>{s.contactName}</TextLink>
                  ) : (
                    "—"
                  ),
                ],
                [t("advisor.session.verified"), s.verified ? t("common.yes") : t("common.no")],
                [t("advisor.session.language"), localeName(s.locale)],
                [t("advisor.sessions.turns"), fmt.number(s.turnCount)],
                [t("advisor.sessions.cost"), cost(s.costMinor)],
              ]}
            />
          </Card>
          <Card title={t("advisor.session.actions")}>
            <SessionControls s={s} refresh={refresh} />
          </Card>
        </div>
      </div>
      <Card title={t("advisor.session.turns")}>
        <ol className="flex flex-col gap-3">
          {s.turns.length === 0 && <li className="text-sm text-slate-500">—</li>}
          {s.turns.map((turn, i) => (
            <li
              key={turn.id}
              className="flex flex-col gap-1 border-b border-slate-100 pb-2 text-sm dark:border-slate-800"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">#{i + 1}</span>
                <span className="text-slate-500">{fmt.dateTime(turn.createdAt)}</span>
                <GroundingBadge value={turn.grounding} />
                {turn.injectionDetected && <Badge tone="red">{t("advisor.turn.injection")}</Badge>}
                {turn.handoverReason && (
                  <Badge tone="amber">{enumT("handoverReason", turn.handoverReason)}</Badge>
                )}
              </span>
              <ToolCalls calls={turn.toolCalls} />
              <span className="text-xs text-slate-500">
                {t("advisor.turn.meta", {
                  model: turn.model ?? "—",
                  prompt: turn.promptVersion ?? "—",
                  input: fmt.number(turn.inputTokens),
                  output: fmt.number(turn.outputTokens),
                  cost: cost(turn.costMinor),
                  ms: fmt.number(turn.durationMs),
                })}
              </span>
              {turn.groundingMisses.length > 0 && (
                <span className="text-xs text-red-700 dark:text-red-300">
                  {t("advisor.turn.misses", { misses: turn.groundingMisses.join(", ") })}
                </span>
              )}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
