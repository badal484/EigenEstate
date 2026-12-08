import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  buildGoogleMapsUrl,
  type CrmFileDto,
  FACINGS,
  MEDIA_KINDS,
  MILESTONE_DUE_RULES,
  type MilestoneBody,
  type Paged,
  PAYMENT_PLAN_KINDS,
  type PaymentPlanDto,
  type PriceListDto,
  type ProjectDto,
  SUPPORTED_LOCALES,
  todayIn,
  type TowerDto,
  UNIT_STATUSES,
  UNIT_TYPES,
  type UnitDto,
} from "@eigen/shared";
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
import { currentLocale } from "../../i18n/index.ts";
import {
  paiseToRupees,
  rupeesToPaise,
  sqftToHundredthsOrNull,
  useEnumOptions,
  useEnumT,
  useFmt,
} from "../../crm/format.ts";
import {
  Badge,
  Disclosure,
  Facts,
  Tabs,
  TextLink,
  UNIT_STATUS_TONE,
  useRun,
} from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { ProjectForm, UnitCounts } from "./ProjectsPage.tsx";

type Tab = "UNITS" | "PRICES" | "PLANS" | "MEDIA" | "DETAILS";

const GRID_TONE: Record<string, string> = {
  AVAILABLE: "bg-success-soft border-success text-success ",
  ON_HOLD: "bg-warning-soft border-warning text-warning ",
  BOOKED: "bg-sky-100 border-sky-500 text-sky-900 ",
  SOLD: "bg-violet-100 border-violet-500 text-violet-900 ",
  NOT_FOR_SALE: "bg-surface-200 border-border-control text-ink-muted ",
};

function UnitForm({
  projectId,
  towers,
  onDone,
}: {
  projectId: string;
  towers: TowerDto[];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const [f, setF] = useState({
    towerId: towers[0]?.id ?? "",
    unitNumber: "",
    floor: "0",
    unitType: "BHK2",
    area: "",
    facing: "",
    parkingSlots: "0",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const action = useAction(async () => {
    await api.post(`/crm/projects/${projectId}/units`, {
      towerId: f.towerId || null,
      unitNumber: f.unitNumber,
      floor: Number(f.floor),
      unitType: f.unitType,
      carpetAreaHundredths: sqftToHundredthsOrNull(f.area) ?? 0,
      facing: f.facing || null,
      parkingSlots: Number(f.parkingSlots),
    });
    setF((x) => ({ ...x, unitNumber: "" }));
    onDone();
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-4">
          <Alert tone="error">{action.error}</Alert>
        </div>
      )}
      <Select
        label={t("crm.units.tower")}
        value={f.towerId}
        onChange={set("towerId")}
        options={[
          { value: "", label: t("crm.common.notSet") },
          ...towers.map((tw) => ({ value: tw.id, label: tw.name })),
        ]}
      />
      <Input
        label={t("crm.units.number")}
        required
        value={f.unitNumber}
        onChange={set("unitNumber")}
      />
      <Input
        label={t("crm.units.floor")}
        type="number"
        required
        value={f.floor}
        onChange={set("floor")}
      />
      <Select
        label={t("crm.units.type")}
        value={f.unitType}
        onChange={set("unitType")}
        options={enumOptions("unitType", UNIT_TYPES)}
      />
      <Input
        label={t("crm.units.carpetSqft")}
        required
        inputMode="decimal"
        value={f.area}
        onChange={set("area")}
      />
      <Select
        label={t("crm.units.facing")}
        value={f.facing}
        onChange={set("facing")}
        options={enumOptions("facing", FACINGS, t("crm.common.notSet"))}
      />
      <Input
        label={t("crm.units.parking")}
        type="number"
        min={0}
        value={f.parkingSlots}
        onChange={set("parkingSlots")}
      />
      <div className="flex items-end">
        <Button type="submit" loading={action.busy}>
          {t("crm.units.add")}
        </Button>
      </div>
    </form>
  );
}

function UnitsTab({ project }: { project: ProjectDto }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const { can } = useSession();
  const run = useRun();
  const client = useQueryClient();
  const towers = useQuery({
    queryKey: ["crm", "project", project.id, "towers"],
    queryFn: () => api.get<TowerDto[]>(`/crm/projects/${project.id}/towers`),
  });
  const units = useQuery({
    queryKey: ["crm", "project", project.id, "units"],
    queryFn: () => api.get<Paged<UnitDto>>(`/crm/units?projectId=${project.id}&limit=1000`),
  });
  const [towerName, setTowerName] = useState("");
  const [floors, setFloors] = useState("");
  const refreshUnits = () =>
    void Promise.all([
      client.invalidateQueries({ queryKey: ["crm", "project", project.id] }),
      client.invalidateQueries({ queryKey: ["crm", "projects"] }),
    ]);
  if (towers.isPending || units.isPending) return <Spinner />;
  if (towers.isError) return <ErrorState error={towers.error} />;
  if (units.isError) return <ErrorState error={units.error} />;
  const groups = [
    ...towers.data.map((tw) => ({ id: tw.id, name: tw.name })),
    { id: null as string | null, name: t("crm.units.noTower") },
  ]
    .map((g) => ({ ...g, units: units.data.items.filter((u) => u.towerId === g.id) }))
    .filter((g) => g.units.length > 0 || g.id !== null);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3 text-xs" aria-label={t("crm.units.legend")}>
        {UNIT_STATUSES.map((s) => (
          <Badge key={s} tone={UNIT_STATUS_TONE[s]}>
            {enumT("unitStatus", s)}
          </Badge>
        ))}
      </div>
      {groups.map((g) => {
        const byFloor = new Map<number, UnitDto[]>();
        for (const u of g.units) byFloor.set(u.floor, [...(byFloor.get(u.floor) ?? []), u]);
        const floorsDesc = [...byFloor.keys()].sort((a, b) => b - a);
        return (
          <section key={g.id ?? "none"} aria-label={g.name} className="flex flex-col gap-2">
            <h3 className="font-semibold">{g.name}</h3>
            {floorsDesc.length === 0 && (
              <p className="text-sm text-ink-muted">{t("crm.units.none")}</p>
            )}
            <div className="flex flex-col gap-1" data-testid="unit-grid">
              {floorsDesc.map((floor) => (
                <div key={floor} className="flex items-center gap-2">
                  <span className="w-16 shrink-0 text-xs text-ink-muted">
                    {t("crm.units.floorN", { floor })}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {byFloor
                      .get(floor)!
                      .sort((a, b) =>
                        a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }),
                      )
                      .map((u) => (
                        <Link
                          key={u.id}
                          to={`/units/${u.id}`}
                          title={`${u.unitNumber} · ${enumT("unitType", u.unitType)} · ${enumT("unitStatus", u.status)}`}
                          aria-label={`${u.unitNumber}, ${enumT("unitStatus", u.status)}`}
                          className={`min-w-14 rounded border px-2 py-1 text-center text-xs font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${GRID_TONE[u.status]}`}
                        >
                          {u.unitNumber}
                        </Link>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {can("properties.edit") && (
        <div className="flex flex-col gap-4">
          <Disclosure label={t("crm.units.addTower")}>
            {(close) => (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () =>
                      api.post(`/crm/projects/${project.id}/towers`, {
                        name: towerName,
                        floors: floors ? Number(floors) : null,
                      }),
                    t("crm.units.towerAdded"),
                    [["crm", "project", project.id, "towers"]],
                  ).then((ok) => {
                    if (ok) {
                      setTowerName("");
                      close();
                    }
                  });
                }}
              >
                <Input
                  label={t("crm.units.towerName")}
                  required
                  value={towerName}
                  onChange={(e) => setTowerName(e.target.value)}
                />
                <Input
                  label={t("crm.units.floors")}
                  type="number"
                  min={0}
                  value={floors}
                  onChange={(e) => setFloors(e.target.value)}
                />
                <Button type="submit">{t("crm.units.addTower")}</Button>
              </form>
            )}
          </Disclosure>
          <Disclosure label={t("crm.units.addOne")}>
            {() => <UnitForm projectId={project.id} towers={towers.data} onDone={refreshUnits} />}
          </Disclosure>
          {can("crm.import") && (
            <div>
              <TextLink to={`/data?kind=UNITS&projectId=${project.id}`}>
                {t("crm.units.importCsv")}
              </TextLink>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PriceListForm({
  projectId,
  latest,
  onDone,
}: {
  projectId: string;
  latest?: PriceListDto;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const [f, setF] = useState({
    name: "",
    effectiveFrom: todayIn() as string,
    baseRate: paiseToRupees(latest?.baseRateMinorPerSqft),
    floorRise: paiseToRupees(latest?.floorRiseMinorPerSqftPerFloor),
    floorRiseFrom: String(latest?.floorRiseFromFloor ?? 0),
    parking: paiseToRupees(latest?.parkingMinorEach),
    gst: String((latest?.gstRateBps ?? 500) / 100),
    otherLabel: "",
    otherAmount: "",
  });
  const [plc, setPlc] = useState<Record<string, string>>(
    Object.fromEntries(
      Object.entries(latest?.plcMinorPerSqft ?? {}).map(([k, v]) => [k, paiseToRupees(v)]),
    ),
  );
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const action = useAction(async () => {
    const base = rupeesToPaise(f.baseRate);
    if (!base) throw new Error(t("crm.prices.baseNeeded"));
    await api.post(`/crm/projects/${projectId}/price-lists`, {
      name: f.name || null,
      effectiveFrom: f.effectiveFrom,
      baseRateMinorPerSqft: base,
      floorRiseMinorPerSqftPerFloor: rupeesToPaise(f.floorRise) ?? "0",
      floorRiseFromFloor: Number(f.floorRiseFrom) || 0,
      plcMinorPerSqft: Object.fromEntries(
        Object.entries(plc)
          .map(([k, v]) => [k, rupeesToPaise(v)])
          .filter(([, v]) => v),
      ),
      parkingMinorEach: rupeesToPaise(f.parking) ?? "0",
      otherCharges:
        f.otherLabel && rupeesToPaise(f.otherAmount)
          ? [{ label: f.otherLabel, amountMinor: rupeesToPaise(f.otherAmount) }]
          : (latest?.otherCharges ?? []),
      gstRateBps: Math.round(Number(f.gst) * 100),
    });
    onDone();
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-3">
          <Alert tone="error">{action.error}</Alert>
        </div>
      )}
      <Input label={t("crm.prices.name")} value={f.name} onChange={set("name")} />
      <Input
        label={t("crm.prices.effectiveFrom")}
        type="date"
        required
        value={f.effectiveFrom}
        onChange={set("effectiveFrom")}
      />
      <Input
        label={t("crm.prices.baseRate")}
        hint={t("crm.prices.perSqft")}
        required
        inputMode="decimal"
        value={f.baseRate}
        onChange={set("baseRate")}
      />
      <Input
        label={t("crm.prices.floorRise")}
        hint={t("crm.prices.perSqftPerFloor")}
        inputMode="decimal"
        value={f.floorRise}
        onChange={set("floorRise")}
      />
      <Input
        label={t("crm.prices.floorRiseFrom")}
        type="number"
        min={0}
        value={f.floorRiseFrom}
        onChange={set("floorRiseFrom")}
      />
      <Input
        label={t("crm.prices.parking")}
        hint={t("crm.common.rupeesHint")}
        inputMode="decimal"
        value={f.parking}
        onChange={set("parking")}
      />
      <Input
        label={t("crm.prices.gst")}
        type="number"
        step="0.01"
        min={0}
        max={28}
        value={f.gst}
        onChange={set("gst")}
      />
      <Input label={t("crm.prices.otherLabel")} value={f.otherLabel} onChange={set("otherLabel")} />
      <Input
        label={t("crm.prices.otherAmount")}
        inputMode="decimal"
        value={f.otherAmount}
        onChange={set("otherAmount")}
      />
      <fieldset className="md:col-span-3">
        <legend className="mb-2 text-sm font-medium">{t("crm.prices.plc")}</legend>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {FACINGS.map((fc) => (
            <Input
              key={fc}
              label={enumT("facing", fc)}
              inputMode="decimal"
              value={plc[fc] ?? ""}
              onChange={(e) => setPlc((p) => ({ ...p, [fc]: e.target.value }))}
            />
          ))}
        </div>
      </fieldset>
      <div className="md:col-span-3">
        <Button type="submit" loading={action.busy}>
          {t("crm.prices.save")}
        </Button>
      </div>
    </form>
  );
}

function PricesTab({ project }: { project: ProjectDto }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { can } = useSession();
  const lists = useQuery({
    queryKey: ["crm", "project", project.id, "price-lists"],
    queryFn: () => api.get<PriceListDto[]>(`/crm/projects/${project.id}/price-lists`),
  });
  if (lists.isPending) return <Spinner />;
  if (lists.isError) return <ErrorState error={lists.error} />;
  const latest = [...lists.data].sort((a, b) => b.version - a.version)[0];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted ">{t("crm.prices.intro")}</p>
      <Table
        caption={t("crm.prices.title")}
        captionHidden
        rows={lists.data}
        rowKey={(l) => l.id}
        empty={t("crm.prices.empty")}
        columns={[
          {
            key: "v",
            header: t("crm.prices.version"),
            cell: (l) => `v${l.version}${l.name ? ` · ${l.name}` : ""}`,
          },
          {
            key: "from",
            header: t("crm.prices.effectiveFrom"),
            cell: (l) => fmt.date(l.effectiveFrom),
          },
          {
            key: "base",
            header: t("crm.prices.baseRate"),
            cell: (l) => fmt.money(l.baseRateMinorPerSqft),
            numeric: true,
          },
          {
            key: "rise",
            header: t("crm.prices.floorRise"),
            cell: (l) => fmt.money(l.floorRiseMinorPerSqftPerFloor),
            numeric: true,
          },
          {
            key: "parking",
            header: t("crm.prices.parking"),
            cell: (l) => fmt.money(l.parkingMinorEach),
            numeric: true,
          },
          {
            key: "gst",
            header: t("crm.prices.gst"),
            cell: (l) => `${l.gstRateBps / 100}%`,
            numeric: true,
          },
        ]}
      />
      {can("prices.manage") && (
        <Disclosure label={t("crm.prices.new")}>
          {(close) => (
            <PriceListForm
              projectId={project.id}
              latest={latest}
              onDone={() => {
                close();
                void lists.refetch();
              }}
            />
          )}
        </Disclosure>
      )}
    </div>
  );
}

interface MilestoneDraft {
  name: string;
  percent: string;
  dueRule: string;
  dueDays: string;
  dueDate: string;
  stageName: string;
}
const emptyMilestone = (): MilestoneDraft => ({
  name: "",
  percent: "",
  dueRule: "ON_BOOKING",
  dueDays: "",
  dueDate: "",
  stageName: "",
});

function PlanForm({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const locale = currentLocale();
  const [name, setName] = useState("");
  const [kind, setKind] = useState("CONSTRUCTION_LINKED");
  const [rows, setRows] = useState<MilestoneDraft[]>([emptyMilestone()]);
  const totalBps = rows.reduce((s, r) => s + Math.round(Number(r.percent || 0) * 100), 0);
  const setRow = (i: number, k: keyof MilestoneDraft, v: string) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const action = useAction(async () => {
    const milestones: MilestoneBody[] = rows.map((r) => ({
      name: { [locale]: r.name, ...(locale !== "en" ? { en: r.name } : {}) },
      percentBps: Math.round(Number(r.percent) * 100),
      dueRule: r.dueRule as MilestoneBody["dueRule"],
      dueDays: r.dueRule === "DAYS_AFTER_BOOKING" ? Number(r.dueDays) : null,
      dueDate: (r.dueRule === "FIXED_DATE" ? r.dueDate : null) as MilestoneBody["dueDate"],
      stageName: r.dueRule === "ON_CONSTRUCTION_STAGE" ? r.stageName : null,
    }));
    await api.post(`/crm/projects/${projectId}/payment-plans`, { name, kind, milestones });
    onDone();
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && <Alert tone="error">{action.error}</Alert>}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Input
          label={t("crm.plans.name")}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Select
          label={t("crm.plans.kind")}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          options={enumOptions("planKind", PAYMENT_PLAN_KINDS)}
        />
      </div>
      {rows.map((r, i) => (
        <fieldset
          key={i}
          className="grid grid-cols-1 gap-2 rounded-md border border-border p-3 md:grid-cols-4 "
        >
          <legend className="px-1 text-sm font-medium">
            {t("crm.plans.milestoneN", { n: i + 1 })}
          </legend>
          <Input
            label={t("crm.plans.milestone")}
            required
            value={r.name}
            onChange={(e) => setRow(i, "name", e.target.value)}
          />
          <Input
            label={t("crm.plans.percent")}
            required
            type="number"
            step="0.01"
            min={0.01}
            max={100}
            value={r.percent}
            onChange={(e) => setRow(i, "percent", e.target.value)}
          />
          <Select
            label={t("crm.plans.due")}
            value={r.dueRule}
            onChange={(e) => setRow(i, "dueRule", e.target.value)}
            options={enumOptions("dueRule", MILESTONE_DUE_RULES)}
          />
          {r.dueRule === "DAYS_AFTER_BOOKING" && (
            <Input
              label={t("crm.plans.days")}
              type="number"
              min={0}
              required
              value={r.dueDays}
              onChange={(e) => setRow(i, "dueDays", e.target.value)}
            />
          )}
          {r.dueRule === "FIXED_DATE" && (
            <Input
              label={t("crm.plans.date")}
              type="date"
              required
              value={r.dueDate}
              onChange={(e) => setRow(i, "dueDate", e.target.value)}
            />
          )}
          {r.dueRule === "ON_CONSTRUCTION_STAGE" && (
            <Input
              label={t("crm.plans.stage")}
              required
              value={r.stageName}
              onChange={(e) => setRow(i, "stageName", e.target.value)}
            />
          )}
          {rows.length > 1 && (
            <div className="flex items-end">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
              >
                {t("crm.plans.remove")}
              </Button>
            </div>
          )}
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setRows((rs) => [...rs, emptyMilestone()])}
        >
          {t("crm.plans.addMilestone")}
        </Button>
        <span
          role="status"
          className={totalBps === 10_000 ? "text-sm text-success" : "text-sm text-warning"}
        >
          {t("crm.plans.total", { percent: totalBps / 100 })}
        </span>
      </div>
      <div>
        <Button type="submit" loading={action.busy} disabled={totalBps !== 10_000}>
          {t("crm.plans.save")}
        </Button>
      </div>
    </form>
  );
}

function PlansTab({ project }: { project: ProjectDto }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const { can } = useSession();
  const locale = currentLocale();
  const plans = useQuery({
    queryKey: ["crm", "project", project.id, "plans"],
    queryFn: () => api.get<PaymentPlanDto[]>(`/crm/projects/${project.id}/payment-plans`),
  });
  if (plans.isPending) return <Spinner />;
  if (plans.isError) return <ErrorState error={plans.error} />;
  return (
    <div className="flex flex-col gap-4">
      {plans.data.length === 0 && <p className="text-sm text-ink-muted">{t("crm.plans.empty")}</p>}
      {plans.data.map((p) => (
        <section key={p.id} aria-label={p.name} className="flex flex-col gap-2">
          <h3 className="font-semibold">
            {p.name} <Badge>{enumT("planKind", p.kind)}</Badge>
          </h3>
          <Table
            caption={p.name}
            captionHidden
            rows={p.milestones}
            rowKey={(m) => m.id}
            columns={[
              {
                key: "name",
                header: t("crm.plans.milestone"),
                cell: (m) => m.name[locale] || m.name.en || "—",
              },
              {
                key: "pct",
                header: t("crm.plans.percent"),
                cell: (m) => `${m.percentBps / 100}%`,
                numeric: true,
              },
              {
                key: "due",
                header: t("crm.plans.due"),
                cell: (m) =>
                  m.dueRule === "DAYS_AFTER_BOOKING"
                    ? t("crm.plans.daysAfter", { days: m.dueDays ?? 0 })
                    : m.dueRule === "FIXED_DATE"
                      ? fmt.date(m.dueDate)
                      : m.dueRule === "ON_CONSTRUCTION_STAGE"
                        ? (m.stageName ?? "")
                        : enumT("dueRule", m.dueRule),
              },
            ]}
          />
        </section>
      ))}
      {can("prices.manage") && (
        <Disclosure label={t("crm.plans.new")}>
          {(close) => (
            <PlanForm
              projectId={project.id}
              onDone={() => {
                close();
                void plans.refetch();
              }}
            />
          )}
        </Disclosure>
      )}
    </div>
  );
}

export function MediaTab({
  entity,
  id,
  canEdit,
}: {
  entity: "projects" | "listings" | "partner-firms";
  id: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const files = useQuery({
    queryKey: ["crm", entity, id, "media"],
    queryFn: () => api.get<CrmFileDto[]>(`/crm/${entity}/${id}/media`),
  });
  const [kind, setKind] = useState("BROCHURE");
  const [lang, setLang] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const action = useAction(async () => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    const qs = new URLSearchParams({ kind });
    if (lang) qs.set("locale", lang);
    await api.upload(`/crm/${entity}/${id}/media?${qs}`, form);
    setFile(null);
    await files.refetch();
  });
  return (
    <div className="flex flex-col gap-4">
      {files.isPending ? (
        <Spinner />
      ) : files.isError ? (
        <ErrorState error={files.error} />
      ) : (
        <Table
          caption={t("crm.media.title")}
          captionHidden
          rows={files.data}
          rowKey={(f) => f.id}
          empty={t("crm.media.empty")}
          columns={[
            {
              key: "name",
              header: t("crm.media.file"),
              cell: (f) => (
                <a
                  href={`/api/v1/crm/media/${f.id}`}
                  className="font-medium text-brand-marigold underline-offset-2 hover:underline "
                >
                  {f.fileName}
                </a>
              ),
            },
            { key: "kind", header: t("crm.media.kind"), cell: (f) => enumT("mediaKind", f.kind) },
            {
              key: "lang",
              header: t("crm.media.language"),
              cell: (f) => SUPPORTED_LOCALES.find((l) => l.code === f.locale)?.nativeName ?? "—",
            },
            {
              key: "size",
              header: t("crm.media.size"),
              cell: (f) => t("crm.media.kb", { kb: fmt.number(Math.ceil(f.sizeBytes / 1024)) }),
              numeric: true,
            },
          ]}
        />
      )}
      {canEdit && (
        <form
          className="grid grid-cols-1 items-end gap-3 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run();
          }}
        >
          {action.error && (
            <div className="md:col-span-4">
              <Alert tone="error">{action.error}</Alert>
            </div>
          )}
          <Select
            label={t("crm.media.kind")}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            options={enumOptions("mediaKind", MEDIA_KINDS)}
          />
          <Select
            label={t("crm.media.language")}
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            options={[
              { value: "", label: t("crm.common.notSet") },
              ...SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName })),
            ]}
          />
          <Input
            label={t("crm.media.choose")}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <div>
            <Button type="submit" loading={action.busy} disabled={!file}>
              {t("crm.media.upload")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ProjectDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const { can } = useSession();
  const locale = currentLocale();
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>("UNITS");
  const project = useQuery({
    queryKey: ["crm", "project", id],
    queryFn: () => api.get<ProjectDto>(`/crm/projects/${id}`),
  });
  if (project.isPending) return <Spinner />;
  if (project.isError)
    return <ErrorState error={project.error} onRetry={() => void project.refetch()} />;
  const p = project.data;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title={p.name}
        intro={[p.locality, p.city].filter(Boolean).join(", ")}
        actions={<UnitCounts counts={p.unitCounts} />}
      />
      <Card>
        <Facts
          items={[
            [t("crm.projects.developer"), p.developerName ?? "—"],
            [t("crm.projects.rera"), p.reraNumber ?? "—"],
            [t("crm.projects.status"), enumT("projectStatus", p.status)],
            [t("crm.projects.possession"), fmt.date(p.possessionDate)],
            [t("crm.projects.relationship"), enumT("relationship", p.relationship)],
            [t("crm.projects.amenities"), p.amenities.join(", ") || "—"],
            ...(p.address ? [[t("crm.projects.address"), p.address] as [string, string]] : []),
            ...(() => {
              const url = buildGoogleMapsUrl(p.latitude, p.longitude);
              return url
                ? [
                    [
                      t("crm.projects.location"),
                      <a
                        key="maps"
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        {t("crm.projects.openInMaps")} ↗
                      </a>,
                    ] as [string, React.ReactNode],
                  ]
                : [];
            })(),
          ]}
        />
        {(p.description[locale] || p.description.en) && (
          <p className="mt-3 text-sm whitespace-pre-wrap">
            {p.description[locale] || p.description.en}
          </p>
        )}
      </Card>
      <Tabs<Tab>
        label={t("crm.projects.sections")}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "UNITS", label: t("crm.projects.tabUnits") },
          { key: "PRICES", label: t("crm.projects.tabPrices") },
          { key: "PLANS", label: t("crm.projects.tabPlans") },
          { key: "MEDIA", label: t("crm.projects.tabMedia") },
          ...(can("properties.edit")
            ? [{ key: "DETAILS" as const, label: t("crm.projects.tabEdit") }]
            : []),
        ]}
      />
      <Card>
        {tab === "UNITS" && <UnitsTab project={p} />}
        {tab === "PRICES" && <PricesTab project={p} />}
        {tab === "PLANS" && <PlansTab project={p} />}
        {tab === "MEDIA" && (
          <MediaTab entity="projects" id={p.id} canEdit={can("properties.edit")} />
        )}
        {tab === "DETAILS" && (
          <ProjectForm
            project={p}
            onSaved={(saved) => {
              client.setQueryData(["crm", "project", id], saved);
              setTab("UNITS");
            }}
          />
        )}
      </Card>
    </div>
  );
}
