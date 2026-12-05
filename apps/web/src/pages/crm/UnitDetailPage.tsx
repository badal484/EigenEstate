import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { HoldDto, UnitDto, UnitPriceDto } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { rupeesToPaise, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Facts, TextLink, UNIT_STATUS_TONE, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { CostSheetTable } from "./BookingsPage.tsx";

export function UnitDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const run = useRun();
  const { can } = useSession();
  const key = ["crm", "unit", id] as const;
  const unit = useQuery({ queryKey: key, queryFn: () => api.get<UnitDto>(`/crm/units/${id}`) });
  const price = useQuery({
    queryKey: [...key, "price"],
    queryFn: () => api.get<UnitPriceDto>(`/crm/units/${id}/price`),
    retry: false,
  });
  const holds = useQuery({
    queryKey: [...key, "holds"],
    queryFn: () => api.get<HoldDto[]>(`/crm/holds?unitId=${id}&all=true`),
  });
  const [status, setStatus] = useState("");
  const [override, setOverride] = useState("");
  const [reason, setReason] = useState("");
  if (unit.isPending) return <Spinner />;
  if (unit.isError) return <ErrorState error={unit.error} onRetry={() => void unit.refetch()} />;
  const u = unit.data;
  const label = [u.projectName, u.towerName, u.unitNumber].filter(Boolean).join(" · ");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader
        title={label}
        actions={<Badge tone={UNIT_STATUS_TONE[u.status]}>{enumT("unitStatus", u.status)}</Badge>}
      />
      <Card title={t("crm.units.details")}>
        <Facts
          items={[
            [
              t("crm.units.project"),
              <TextLink key="p" to={`/projects/${u.projectId}`}>
                {u.projectName}
              </TextLink>,
            ],
            [t("crm.units.tower"), u.towerName ?? "—"],
            [t("crm.units.floor"), String(u.floor)],
            [t("crm.units.type"), enumT("unitType", u.unitType)],
            [t("crm.units.area"), fmt.area(u.carpetAreaHundredths)],
            [t("crm.units.facing"), enumT("facing", u.facing)],
            [t("crm.units.parking"), String(u.parkingSlots)],
          ]}
        />
      </Card>
      <Card title={t("crm.units.costSheet")}>
        {price.isPending ? (
          <Spinner />
        ) : price.isError ? (
          <ErrorState error={price.error} />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {price.data.overridden
                ? t("crm.units.overridden", { reason: price.data.overrideReason ?? "" })
                : price.data.priceListVersion
                  ? t("crm.units.fromPriceList", { version: price.data.priceListVersion })
                  : t("crm.units.noPriceList")}
            </p>
            <CostSheetTable sheet={price.data.costSheet} />
            <p className="text-sm">{fmt.words(price.data.costSheet.totalMinor)}</p>
          </div>
        )}
        {can("prices.manage") && (
          <form
            className="mt-4 grid grid-cols-1 items-end gap-3 md:grid-cols-3"
            aria-label={t("crm.units.override")}
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  api.put(`/crm/units/${id}/price-override`, {
                    priceMinor: override ? rupeesToPaise(override) : null,
                    reason,
                  }),
                t("crm.units.overrideSaved"),
                [key],
              ).then((ok) => ok && setReason(""));
            }}
          >
            <Input
              label={t("crm.units.overridePrice")}
              hint={t("crm.units.overrideHint")}
              inputMode="decimal"
              value={override}
              onChange={(e) => setOverride(e.target.value)}
            />
            <Input
              label={t("crm.units.overrideReason")}
              required
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div>
              <Button type="submit" variant="secondary">
                {t("crm.units.override")}
              </Button>
            </div>
          </form>
        )}
      </Card>
      {can("properties.edit") &&
        (u.status === "AVAILABLE" || u.status === "NOT_FOR_SALE" || u.status === "BOOKED") && (
          <Card title={t("crm.units.changeStatus")}>
            {u.status === "BOOKED" && <Alert tone="info">{t("crm.units.bookedHint")}</Alert>}
            <form
              className="mt-2 flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () =>
                    api.post(`/crm/units/${id}/status`, {
                      status: status || (u.status === "AVAILABLE" ? "NOT_FOR_SALE" : "AVAILABLE"),
                      version: u.version,
                    }),
                  t("crm.units.statusChanged"),
                  [key],
                );
              }}
            >
              <Select
                label={t("crm.units.newStatus")}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={[
                  { value: "", label: t("crm.common.choose") },
                  ...(["AVAILABLE", "NOT_FOR_SALE", "SOLD"] as const)
                    .filter((s) => s !== u.status)
                    .map((s) => ({ value: s, label: enumT("unitStatus", s) })),
                ]}
              />
              <Button type="submit" variant="secondary" disabled={!status}>
                {t("common.save")}
              </Button>
            </form>
          </Card>
        )}
      <Card title={t("crm.holds.title")}>
        {holds.data && (
          <Table
            caption={t("crm.holds.title")}
            captionHidden
            rows={holds.data}
            rowKey={(h) => h.id}
            empty={t("crm.holds.empty")}
            columns={[
              {
                key: "status",
                header: t("crm.bookings.status"),
                cell: (h) => enumT("holdStatus", h.status),
              },
              {
                key: "expires",
                header: t("crm.holds.expires"),
                cell: (h) => fmt.dateTime(h.expiresAt),
              },
              {
                key: "deal",
                header: t("crm.tasks.deal"),
                cell: (h) =>
                  h.dealId ? (
                    <TextLink to={`/deals/${h.dealId}`}>{t("crm.bookings.openDeal")}</TextLink>
                  ) : (
                    "—"
                  ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
