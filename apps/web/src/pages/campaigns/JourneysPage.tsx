import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { journeySummary, type JourneyView } from "@eigen/shared";
import {
  Button,
  Card,
  ConfirmButton,
  ErrorState,
  PageHeader,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { JOURNEYS_KEY, useJourneys, useTemplateOptions } from "../../campaigns/common.tsx";
import { useFmt } from "../../crm/format.ts";
import { Badge, TextLink, useRun } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";

/** The plain-language summary in Hindi for Hindi users, otherwise in English. */
export function useJourneySummary() {
  const templates = useTemplateOptions();
  const locale = currentLocale() === "hi" ? "hi" : "en";
  return (j: Pick<JourneyView, "trigger" | "version">) =>
    j.version
      ? journeySummary(
          j.trigger,
          j.version.steps,
          locale,
          (k) => templates.data?.find((x) => x.key === k)?.name ?? k,
        )
      : "—";
}

export function JourneysPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const run = useRun();
  const journeys = useJourneys();
  const summary = useJourneySummary();
  const setStatus = async (j: JourneyView, status: "ON" | "OFF") => {
    await run(
      () => api.post(`/journeys/${j.id}/status`, { status }),
      status === "ON" ? t("campaigns.journeys.turnedOn") : t("campaigns.journeys.turnedOff"),
      [JOURNEYS_KEY],
    );
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("campaigns.journeys.title")}
        intro={t("campaigns.journeys.intro")}
        actions={
          can("journeys.manage") ? (
            <Link
              to="/journeys/new"
              className="inline-flex h-10 items-center rounded-md bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-800"
            >
              {t("campaigns.journeys.new")}
            </Link>
          ) : undefined
        }
      />
      <Card>
        {journeys.isPending ? (
          <Spinner />
        ) : journeys.isError ? (
          <ErrorState error={journeys.error} onRetry={() => void journeys.refetch()} />
        ) : (
          <Table<JourneyView>
            caption={t("campaigns.journeys.caption")}
            captionHidden
            rowKey={(j) => j.id}
            rows={journeys.data}
            empty={t("campaigns.journeys.empty")}
            columns={[
              {
                key: "name",
                header: t("campaigns.journeys.name"),
                cell: (j) => (
                  <div className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <TextLink to={`/journeys/${j.id}`}>{j.name}</TextLink>
                      {j.starterKey && (
                        <Badge tone="violet">{t("campaigns.journeys.starter")}</Badge>
                      )}
                    </span>
                    <span className="text-xs text-slate-600 dark:text-slate-300">{summary(j)}</span>
                  </div>
                ),
              },
              {
                key: "status",
                header: t("campaigns.journeys.status"),
                cell: (j) => (
                  <Badge tone={j.status === "ON" ? "green" : "slate"}>
                    {j.status === "ON" ? t("campaigns.journeys.on") : t("campaigns.journeys.off")}
                  </Badge>
                ),
              },
              {
                key: "active",
                header: t("campaigns.journeys.active"),
                numeric: true,
                cell: (j) => fmt.number(j.active),
              },
              {
                key: "version",
                header: t("campaigns.journeys.version"),
                numeric: true,
                cell: (j) => (j.version ? fmt.number(j.version.version) : "—"),
              },
              {
                key: "action",
                header: t("campaigns.detail.actions"),
                cell: (j) =>
                  !can("journeys.manage") ? null : j.status === "ON" ? (
                    <ConfirmButton
                      size="sm"
                      variant="secondary"
                      question={t("campaigns.journeys.turnOffConfirm")}
                      onConfirm={() => setStatus(j, "OFF")}
                    >
                      {t("campaigns.journeys.turnOff")}
                    </ConfirmButton>
                  ) : (
                    <Button size="sm" onClick={() => void setStatus(j, "ON")}>
                      {t("campaigns.journeys.turnOn")}
                    </Button>
                  ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
