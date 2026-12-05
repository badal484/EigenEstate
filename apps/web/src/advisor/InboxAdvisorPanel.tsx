import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Alert, Spinner } from "../components/ui/index.ts";
import { useEnumT } from "../crm/format.ts";
import { Badge, TextLink } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import type { SessionDetail } from "../pages/advisor/AdvisorSessionPage.tsx";
import { SessionControls } from "../pages/advisor/AdvisorSessionPage.tsx";
import { ADVISOR_KEY, AdvisorMessage } from "./common.tsx";

/**
 * The AI advisor's part in an inbox conversation: who is answering, why it was handed over,
 * drafts waiting for review, and take over / give back.
 */
export function InboxAdvisorPanel({
  conversationId,
  invalidate,
}: {
  conversationId: string;
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const key = [...ADVISOR_KEY, "conversation", conversationId] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: () =>
      api.get<{ session: SessionDetail | null }>(`/advisor/conversations/${conversationId}`),
    refetchInterval: 15_000,
  });
  if (q.isPending) return <Spinner />;
  const s = q.data?.session;
  if (!s) return null;
  const drafts = s.messages.filter((m) => m.status === "DRAFT");
  const refresh = [key, ...invalidate];
  return (
    <section
      aria-label={t("advisor.inbox.label")}
      className="flex flex-col gap-2 rounded-md border border-violet-200 bg-violet-50/50 p-3 dark:border-violet-900 dark:bg-violet-950/20"
      data-testid="inbox-advisor"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{t("advisor.inbox.label")}</span>
        <Badge tone={s.status === "HUMAN" ? "amber" : "green"}>
          {enumT("advisorSessionStatus", s.status)}
        </Badge>
        {s.verified && <Badge tone="blue">{t("advisor.inbox.verified")}</Badge>}
        <TextLink to={`/advisor/sessions/${s.id}`}>{t("advisor.inbox.open")}</TextLink>
      </div>
      {s.handoverSummary && (
        <Alert tone="warning">
          <p className="font-medium">
            {t("advisor.session.handedOver", {
              reason: enumT("handoverReason", s.handoverReason ?? ""),
            })}
          </p>
          <p className="whitespace-pre-wrap">{s.handoverSummary}</p>
        </Alert>
      )}
      {drafts.length > 0 && (
        <ol className="flex flex-col gap-2">
          {drafts.map((m) => (
            <AdvisorMessage key={m.id} message={m} invalidate={refresh} />
          ))}
        </ol>
      )}
      <SessionControls s={s} refresh={refresh} />
    </section>
  );
}
