import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { CampaignView } from "@eigen/shared";
import {
  Alert,
  Card,
  ConfirmButton,
  ErrorState,
  PageHeader,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import {
  CAMPAIGNS_KEY,
  CampaignStatusBadge,
  OUTBOUND_KEY,
  useCampaigns,
  useCampaignT,
} from "../../campaigns/common.tsx";
import { useFmt } from "../../crm/format.ts";
import { TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";

export interface OutboundView {
  stopAll: boolean;
  stopAllChangedAt: string | null;
  emergencyStop: boolean;
}

export function useOutbound<T = OutboundView>() {
  return useQuery({
    queryKey: [...OUTBOUND_KEY],
    queryFn: () => api.get<T>("/outbound/settings"),
  });
}

/** The company's "stop all outbound" switch, and the platform emergency stop if it is on. */
export function StopAllCard() {
  const { t } = useTranslation();
  const { can } = useSession();
  const run = useRun();
  const outbound = useOutbound();
  if (!outbound.data) return null;
  const { stopAll, emergencyStop } = outbound.data;
  const toggle = async (value: boolean) => {
    await run(
      () => api.post("/outbound/stop-all", { stopAll: value }),
      t("campaigns.stopAll.done"),
      [OUTBOUND_KEY, CAMPAIGNS_KEY],
    );
  };
  return (
    <Card title={t("campaigns.stopAll.title")}>
      <div className="flex flex-col gap-3">
        {emergencyStop && <Alert tone="error">{t("campaigns.stopAll.emergency")}</Alert>}
        <p className="text-sm">
          {stopAll ? t("campaigns.stopAll.onText") : t("campaigns.stopAll.offText")}
        </p>
        {can("campaigns.manage") && (
          <div>
            {stopAll ? (
              <ConfirmButton
                variant="secondary"
                question={t("campaigns.stopAll.confirmOff")}
                onConfirm={() => toggle(false)}
              >
                {t("campaigns.stopAll.turnOff")}
              </ConfirmButton>
            ) : (
              <ConfirmButton
                variant="danger"
                question={t("campaigns.stopAll.confirmOn")}
                onConfirm={() => toggle(true)}
              >
                {t("campaigns.stopAll.turnOn")}
              </ConfirmButton>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

export function CampaignsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const ct = useCampaignT();
  const fmt = useFmt();
  const campaigns = useCampaigns();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("campaigns.list.title")}
        intro={t("campaigns.list.intro")}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <TextLink to="/campaigns/audiences">{t("campaigns.list.audiences")}</TextLink>
            <TextLink to="/journeys">{t("campaigns.list.journeys")}</TextLink>
            <TextLink to="/settings/outbound">{t("campaigns.list.settings")}</TextLink>
            {can("campaigns.manage") && (
              <Link
                to="/campaigns/new"
                className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-on-primary hover:bg-primary"
              >
                {t("campaigns.list.new")}
              </Link>
            )}
          </div>
        }
      />
      <StopAllCard />
      <Card>
        {campaigns.isPending ? (
          <Spinner />
        ) : campaigns.isError ? (
          <ErrorState error={campaigns.error} onRetry={() => void campaigns.refetch()} />
        ) : (
          <Table<CampaignView>
            caption={t("campaigns.list.caption")}
            captionHidden
            rowKey={(c) => c.id}
            rows={campaigns.data}
            empty={t("campaigns.list.empty")}
            columns={[
              {
                key: "name",
                header: t("campaigns.list.name"),
                cell: (c) => <TextLink to={`/campaigns/${c.id}`}>{c.name}</TextLink>,
              },
              {
                key: "status",
                header: t("campaigns.list.status"),
                cell: (c) => <CampaignStatusBadge status={c.status} />,
              },
              {
                key: "purpose",
                header: t("campaigns.list.purpose"),
                cell: (c) => ct("purpose", c.purpose),
              },
              {
                key: "channels",
                header: t("campaigns.list.channels"),
                cell: (c) => c.channels.map((ch) => ct("channel", ch)).join(" → "),
              },
              {
                key: "start",
                header: t("campaigns.list.start"),
                cell: (c) => fmt.dateTime(c.startAt),
              },
              {
                key: "contacts",
                header: t("campaigns.list.contacts"),
                numeric: true,
                cell: (c) => fmt.number(Object.values(c.counts).reduce((a, n) => a + n, 0)),
              },
              {
                key: "spent",
                header: t("campaigns.list.spent"),
                numeric: true,
                cell: (c) => fmt.money(c.spentMinor),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
