import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ATTRIBUTION_KINDS,
  type AttributionDto,
  type BookingDto,
  type DealDto,
  type FirmDto,
  type HoldDto,
  type PaymentPlanDto,
  type SiteVisitDto,
  type TaskDto,
  todayIn,
  type UnitDto,
  type UnitPriceDto,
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
} from "../../components/ui/index.ts";
import {
  paiseToRupees,
  rupeesToPaise,
  useEnumOptions,
  useEnumT,
  useFmt,
  useStageName,
} from "../../crm/format.ts";
import { Badge, Disclosure, Facts, TextLink, useRun, useStages } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { DealDocuments } from "../../documents/DealDocuments.tsx";
import { useSession } from "../../lib/session.tsx";
import { BookingView } from "./BookingsPage.tsx";
import { AssignForm, NoteForm, Timeline } from "./ContactDetailPage.tsx";
import { ScheduleVisitForm, VisitList } from "./SiteVisitsPage.tsx";
import { NewTaskForm, TasksList } from "./TasksPage.tsx";

function StageForm({ deal }: { deal: DealDto }) {
  const { t } = useTranslation();
  const stageName = useStageName();
  const stages = useStages();
  const run = useRun();
  const [stageId, setStageId] = useState(deal.stageId);
  const [lostReason, setLostReason] = useState("");
  const target = stages.data?.find((s) => s.id === stageId);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.patch(`/crm/deals/${deal.id}`, {
              stageId,
              ...(target?.type === "LOST" ? { lostReason } : {}),
            }),
          t("crm.deals.moved"),
          [
            ["crm", "deal", deal.id],
            ["crm", "deals"],
          ],
        );
      }}
    >
      <Select
        label={t("crm.deals.stage")}
        value={stageId}
        onChange={(e) => setStageId(e.target.value)}
        options={(stages.data ?? [])
          .filter((s) => s.isActive || s.id === deal.stageId)
          .map((s) => ({ value: s.id, label: stageName(s) }))}
      />
      {target?.type === "LOST" && (
        <Input
          label={t("crm.deals.lostReason")}
          required
          value={lostReason}
          onChange={(e) => setLostReason(e.target.value)}
        />
      )}
      <div>
        <Button type="submit" size="sm" variant="secondary" disabled={stageId === deal.stageId}>
          {t("crm.deals.changeStage")}
        </Button>
      </div>
    </form>
  );
}

function EditDeal({ deal, close }: { deal: DealDto; close: () => void }) {
  const { t } = useTranslation();
  const run = useRun();
  const [title, setTitle] = useState(deal.title);
  const [value, setValue] = useState(paiseToRupees(deal.valueMinor));
  const [closeDate, setCloseDate] = useState(deal.expectedCloseDate ?? "");
  const [unitId, setUnitId] = useState(deal.unitId ?? "");
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.patch(`/crm/deals/${deal.id}`, {
              title,
              valueMinor: rupeesToPaise(value),
              expectedCloseDate: closeDate || null,
              unitId: unitId || null,
            }),
          t("common.saved"),
          [["crm", "deal", deal.id]],
        ).then((ok) => ok && close());
      }}
    >
      <Input
        label={t("crm.deals.dealTitle")}
        required
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Input
        label={t("crm.deals.value")}
        hint={t("crm.common.rupeesHint")}
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Input
        label={t("crm.deals.expectedClose")}
        type="date"
        value={closeDate}
        onChange={(e) => setCloseDate(e.target.value)}
      />
      <Input
        label={t("crm.deals.unitId")}
        hint={t("crm.deals.unitIdHint")}
        value={unitId}
        onChange={(e) => setUnitId(e.target.value.trim())}
      />
      <div>
        <Button type="submit">{t("common.save")}</Button>
      </div>
    </form>
  );
}

/** Hold the deal's unit, release a hold, or book it (with the frozen cost sheet). */
function UnitPanel({ deal }: { deal: DealDto }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const enumT = useEnumT();
  const { can } = useSession();
  const run = useRun();
  const key = ["crm", "deal", deal.id] as const;
  const unit = useQuery({
    queryKey: ["crm", "unit", deal.unitId],
    queryFn: () => api.get<UnitDto>(`/crm/units/${deal.unitId}`),
    enabled: !!deal.unitId,
  });
  const price = useQuery({
    queryKey: ["crm", "unit", deal.unitId, "price"],
    queryFn: () => api.get<UnitPriceDto>(`/crm/units/${deal.unitId}/price`),
    enabled: !!deal.unitId && !deal.activeBookingId,
    retry: false,
  });
  const holds = useQuery({
    queryKey: [...key, "holds"],
    queryFn: () => api.get<HoldDto[]>(`/crm/holds?dealId=${deal.id}`),
  });
  const plans = useQuery({
    queryKey: ["crm", "project", unit.data?.projectId, "plans"],
    queryFn: () => api.get<PaymentPlanDto[]>(`/crm/projects/${unit.data!.projectId}/payment-plans`),
    enabled: !!unit.data,
  });
  const [hours, setHours] = useState("");
  const [bookingDate, setBookingDate] = useState<string>(todayIn());
  const [amount, setAmount] = useState("");
  const [planId, setPlanId] = useState("");
  const book = useAction(async () => {
    const amountMinor = rupeesToPaise(amount);
    if (!amountMinor) throw new Error(t("crm.bookings.amountNeeded"));
    await api.post("/crm/bookings", {
      dealId: deal.id,
      bookingDate,
      bookingAmountMinor: amountMinor,
      paymentPlanId: planId || null,
    });
    await run(async () => undefined, t("crm.bookings.created"), [
      key,
      ["crm", "unit", deal.unitId],
    ]);
  });
  if (!deal.unitId) return <p className="text-sm text-slate-500">{t("crm.deals.noUnit")}</p>;
  if (unit.isPending) return <Spinner />;
  if (unit.isError) return <ErrorState error={unit.error} />;
  const u = unit.data;
  const active = (holds.data ?? []).find((h) => h.status === "ACTIVE");
  return (
    <div className="flex flex-col gap-4">
      <Facts
        items={[
          [
            t("crm.deals.unit"),
            <TextLink key="u" to={`/units/${u.id}`}>
              {deal.unitLabel ?? u.unitNumber}
            </TextLink>,
          ],
          [t("crm.units.status"), enumT("unitStatus", u.status)],
          [t("crm.units.price"), price.data ? fmt.money(price.data.costSheet.totalMinor) : "—"],
          [
            t("crm.holds.active"),
            active
              ? t("crm.holds.until", { time: fmt.dateTime(active.expiresAt) })
              : t("common.no"),
          ],
        ]}
      />
      {deal.activeBookingId ? (
        <Alert tone="success">
          {t("crm.bookings.booked")}{" "}
          <TextLink to={`/bookings?open=${deal.activeBookingId}`}>
            {t("crm.bookings.open")}
          </TextLink>
        </Alert>
      ) : (
        <>
          {can("units.hold") && !active && u.status === "AVAILABLE" && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () =>
                    api.post("/crm/holds", {
                      unitId: u.id,
                      dealId: deal.id,
                      ...(hours ? { hours: Number(hours) } : {}),
                    }),
                  t("crm.holds.created"),
                  [key, ["crm", "unit", u.id]],
                );
              }}
            >
              <Input
                label={t("crm.holds.hours")}
                hint={t("crm.holds.hoursHint")}
                type="number"
                min={1}
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
              <Button type="submit" variant="secondary">
                {t("crm.holds.hold")}
              </Button>
            </form>
          )}
          {can("units.hold") && active && (
            <div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void run(
                    () => api.post(`/crm/holds/${active.id}/release`),
                    t("crm.holds.released"),
                    [key, ["crm", "unit", u.id]],
                  )
                }
              >
                {t("crm.holds.release")}
              </Button>
            </div>
          )}
          {can("bookings.create") &&
            (u.status === "AVAILABLE" || (u.status === "ON_HOLD" && active)) && (
              <form
                className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 p-3 md:grid-cols-2 dark:border-slate-700"
                aria-label={t("crm.bookings.book")}
                onSubmit={(e) => {
                  e.preventDefault();
                  void book.run();
                }}
              >
                <h3 className="font-medium md:col-span-2">{t("crm.bookings.book")}</h3>
                {book.error && (
                  <div className="md:col-span-2">
                    <Alert tone="error">{book.error}</Alert>
                  </div>
                )}
                <Input
                  label={t("crm.bookings.date")}
                  type="date"
                  required
                  value={bookingDate}
                  onChange={(e) => setBookingDate(e.target.value)}
                />
                <Input
                  label={t("crm.bookings.amount")}
                  hint={t("crm.common.rupeesHint")}
                  required
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                <Select
                  label={t("crm.bookings.plan")}
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value)}
                  options={[
                    { value: "", label: t("crm.common.notSet") },
                    ...(plans.data ?? [])
                      .filter((p) => p.isActive)
                      .map((p) => ({ value: p.id, label: p.name })),
                  ]}
                />
                <div className="flex items-end">
                  <Button type="submit" loading={book.busy}>
                    {t("crm.bookings.confirm")}
                  </Button>
                </div>
              </form>
            )}
        </>
      )}
    </div>
  );
}

function Attribution({ deal }: { deal: DealDto }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const { can } = useSession();
  const run = useRun();
  const key = ["crm", "deal", deal.id, "attribution"] as const;
  const rows = useQuery({
    queryKey: key,
    queryFn: () => api.get<AttributionDto[]>(`/crm/deals/${deal.id}/attribution`),
  });
  const firms = useQuery({
    queryKey: ["crm", "firms"],
    queryFn: () => api.get<FirmDto[]>("/crm/partner-firms"),
    enabled: can("partners.view"),
  });
  const [firmId, setFirmId] = useState(deal.channelPartnerFirmId ?? "");
  const [kind, setKind] = useState("NOTE");
  const [note, setNote] = useState("");
  const firmName = (id: string) =>
    firms.data?.find((f) => f.id === id)?.name ?? t("crm.partners.firm");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("crm.attribution.intro")}</p>
      {rows.data && rows.data.length === 0 && (
        <p className="text-sm text-slate-500">{t("crm.attribution.none")}</p>
      )}
      <ol className="flex flex-col gap-2" data-testid="attribution">
        {(rows.data ?? []).map((a) => (
          <li key={a.id} className="text-sm">
            <Badge tone="violet">{enumT("attribution", a.kind)}</Badge> {firmName(a.firmId)} ·{" "}
            {fmt.dateTime(a.recordedAt)}
            {typeof a.details.note === "string" && ` · ${a.details.note}`}
            {typeof a.details.reference === "string" && ` · ${a.details.reference}`}
          </li>
        ))}
      </ol>
      {can("partners.manage") && (
        <Disclosure label={t("crm.attribution.add")}>
          {(close) => (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () =>
                    api.post(`/crm/deals/${deal.id}/attribution`, {
                      firmId,
                      kind,
                      note: note || null,
                    }),
                  t("crm.attribution.added"),
                  [key],
                ).then((ok) => ok && close());
              }}
            >
              <Select
                label={t("crm.partners.firm")}
                value={firmId}
                onChange={(e) => setFirmId(e.target.value)}
                options={[
                  { value: "", label: t("crm.common.notSet") },
                  ...(firms.data ?? []).map((f) => ({ value: f.id, label: f.name })),
                ]}
              />
              <Select
                label={t("crm.attribution.kind")}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                options={enumOptions("attribution", ATTRIBUTION_KINDS)}
              />
              <Input
                label={t("crm.attribution.note")}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div>
                <Button type="submit" size="sm">
                  {t("crm.attribution.save")}
                </Button>
              </div>
            </form>
          )}
        </Disclosure>
      )}
    </div>
  );
}

export function DealDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const fmt = useFmt();
  const stageName = useStageName();
  const { can } = useSession();
  const stages = useStages();
  const key = ["crm", "deal", id] as const;
  const deal = useQuery({
    queryKey: key,
    queryFn: () => api.get<DealDto>(`/crm/deals/${id}`),
  });
  const tasks = useQuery({
    queryKey: [...key, "tasks"],
    queryFn: () => api.get<TaskDto[]>(`/crm/tasks?scope=ALL_OPEN&dealId=${id}`),
  });
  const visits = useQuery({
    queryKey: [...key, "visits"],
    queryFn: () => api.get<SiteVisitDto[]>(`/crm/site-visits?dealId=${id}`),
  });
  const booking = useQuery({
    queryKey: [...key, "booking", deal.data?.activeBookingId],
    queryFn: () => api.get<BookingDto>(`/crm/bookings/${deal.data!.activeBookingId}`),
    enabled: !!deal.data?.activeBookingId,
  });
  if (deal.isPending) return <Spinner />;
  if (deal.isError) return <ErrorState error={deal.error} onRetry={() => void deal.refetch()} />;
  const d = deal.data;
  const stage = stages.data?.find((s) => s.id === d.stageId);
  const main = d.contacts.find((c) => c.isMain) ?? d.contacts[0];
  const canEdit = can("crm.deals.edit");
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={d.title} intro={stage ? stageName(stage) : undefined} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title={t("crm.deals.details")}>
            <Facts
              items={[
                [t("crm.deals.value"), fmt.money(d.valueMinor)],
                [t("crm.deals.probability"), `${d.probability}%`],
                [t("crm.deals.expectedClose"), fmt.date(d.expectedCloseDate)],
                [t("crm.contacts.owner"), d.ownerName ?? t("crm.common.nobody")],
                [
                  t("crm.deals.buyers"),
                  <span key="b" className="flex flex-wrap gap-2">
                    {d.contacts.map((c) => (
                      <TextLink key={c.id} to={`/contacts/${c.id}`}>
                        {c.name}
                        {c.isMain ? ` (${t("crm.deals.main")})` : ""}
                      </TextLink>
                    ))}
                  </span>,
                ],
                [t("crm.deals.tags"), d.tags.join(", ") || "—"],
                ...(d.enquiryId
                  ? ([
                      [
                        t("crm.deals.enquiry"),
                        <TextLink key="e" to={`/enquiries/${d.enquiryId}`}>
                          {t("crm.deals.openEnquiry")}
                        </TextLink>,
                      ],
                    ] as Array<[string, ReactNode]>)
                  : []),
              ]}
            />
            {d.lostReason && (
              <Alert tone="warning" className="mt-3">
                {t("crm.deals.lostBecause", { reason: d.lostReason })}
              </Alert>
            )}
            {canEdit && (
              <div className="mt-4 flex flex-col gap-4">
                <StageForm key={d.stageId} deal={d} />
                <Disclosure label={t("crm.deals.edit")}>
                  {(close) => <EditDeal deal={d} close={close} />}
                </Disclosure>
              </div>
            )}
          </Card>
          <Card title={t("crm.deals.unitAndBooking")}>
            <UnitPanel deal={d} />
            {booking.data && (
              <div className="mt-4">
                <BookingView booking={booking.data} invalidate={[key]} />
              </div>
            )}
          </Card>
          <Card title={t("crm.visits.title")}>
            {visits.data && <VisitList visits={visits.data} invalidate={[[...key, "visits"]]} />}
            {can("crm.contacts.edit") && main && (
              <div className="mt-3">
                <Disclosure label={t("crm.visits.new")}>
                  {(close) => (
                    <ScheduleVisitForm
                      contact={main}
                      dealId={d.id}
                      enquiryId={d.enquiryId ?? undefined}
                      onDone={() => {
                        close();
                        void visits.refetch();
                      }}
                    />
                  )}
                </Disclosure>
              </div>
            )}
          </Card>
          <Card title={t("crm.attribution.title")}>
            <Attribution deal={d} />
          </Card>
          {can("documents.view") && <DealDocuments dealId={d.id} />}
        </div>
        <div className="flex flex-col gap-6">
          {can("crm.assign") && (
            <Card title={t("crm.assign.title")}>
              <AssignForm path={`/crm/deals/${d.id}`} invalidate={[key]} />
            </Card>
          )}
          <Card title={t("crm.tasks.title")}>
            {tasks.data && <TasksList tasks={tasks.data} invalidate={[[...key, "tasks"]]} />}
            {can("crm.contacts.edit") && (
              <div className="mt-3">
                <Disclosure label={t("crm.tasks.new")}>
                  {(close) => (
                    <NewTaskForm
                      target={{ dealId: d.id, contactId: main?.id }}
                      onDone={() => {
                        close();
                        void tasks.refetch();
                      }}
                    />
                  )}
                </Disclosure>
              </div>
            )}
          </Card>
          <Card title={t("crm.timeline.title")}>
            {canEdit && (
              <div className="mb-4">
                <NoteForm target={{ dealId: d.id }} invalidate={[[...key, "timeline"]]} />
              </div>
            )}
            <Timeline path={`/crm/deals/${id}/timeline`} queryKey={[...key, "timeline"]} />
          </Card>
        </div>
      </div>
    </div>
  );
}
