import { BookingPayments } from "../../campaigns/BookingPayments.tsx";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { type BookingDto, type HoldDto, type Paged, todayIn } from "@eigen/shared";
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
import { rupeesToPaise, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Facts, Tabs, TextArea, TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";

function CancelBooking({
  booking,
  invalidate,
}: {
  booking: BookingDto;
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const run = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState("0");
  const [on, setOn] = useState<string>(todayIn());
  const [after, setAfter] = useState("AVAILABLE");
  if (!open)
    return (
      <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
        {t("crm.bookings.cancel")}
      </Button>
    );
  return (
    <form
      className="grid grid-cols-1 gap-3 rounded-md border border-red-200 p-3 md:grid-cols-2 dark:border-red-900"
      aria-label={t("crm.bookings.cancel")}
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.post(`/crm/bookings/${booking.id}/cancel`, {
              reason,
              refundMinor: rupeesToPaise(refund) ?? "0",
              cancelledOn: on,
              unitStatusAfter: after,
            }),
          t("crm.bookings.cancelled"),
          [...invalidate, ["crm", "bookings"], ["crm", "unit", booking.unitId]],
        ).then((ok) => ok && setOpen(false));
      }}
    >
      <div className="md:col-span-2">
        <TextArea
          label={t("crm.bookings.cancelReason")}
          required
          minLength={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <Input
        label={t("crm.bookings.refund")}
        hint={t("crm.common.rupeesHint")}
        inputMode="decimal"
        value={refund}
        onChange={(e) => setRefund(e.target.value)}
      />
      <Input
        label={t("crm.bookings.cancelledOn")}
        type="date"
        required
        value={on}
        onChange={(e) => setOn(e.target.value)}
      />
      <Select
        label={t("crm.bookings.unitAfter")}
        value={after}
        onChange={(e) => setAfter(e.target.value)}
        options={[
          { value: "AVAILABLE", label: t("crm.enums.unitStatus.AVAILABLE") },
          { value: "NOT_FOR_SALE", label: t("crm.enums.unitStatus.NOT_FOR_SALE") },
        ]}
      />
      <div className="flex items-end gap-2">
        <Button type="submit" variant="danger">
          {t("crm.bookings.confirmCancel")}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** A booking: frozen cost sheet, payment schedule and cancellation. */
export function BookingView({
  booking,
  invalidate,
}: {
  booking: BookingDto;
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const enumT = useEnumT();
  const { can } = useSession();
  const locale = currentLocale();
  return (
    <div className="flex flex-col gap-4" data-testid="booking">
      <Facts
        items={[
          [t("crm.bookings.reference"), booking.reference],
          [
            t("crm.bookings.status"),
            <Badge key="s" tone={booking.status === "ACTIVE" ? "blue" : "slate"}>
              {enumT("bookingStatus", booking.status)}
            </Badge>,
          ],
          [
            t("crm.deals.unit"),
            <TextLink key="u" to={`/units/${booking.unitId}`}>
              {booking.unitLabel}
            </TextLink>,
          ],
          [t("crm.bookings.date"), fmt.date(booking.bookingDate)],
          [t("crm.bookings.amount"), fmt.money(booking.bookingAmountMinor)],
          [t("crm.bookings.total"), fmt.money(booking.costSheet.totalMinor)],
        ]}
      />
      <div>
        <h3 className="mb-2 font-medium">{t("crm.units.costSheet")}</h3>
        <CostSheetTable sheet={booking.costSheet} />
      </div>
      {booking.paymentSchedule.length > 0 && (
        <div>
          <h3 className="mb-2 font-medium">{t("crm.bookings.schedule")}</h3>
          <Table
            caption={t("crm.bookings.schedule")}
            captionHidden
            rows={booking.paymentSchedule}
            rowKey={(r) => String(r.position)}
            columns={[
              {
                key: "name",
                header: t("crm.plans.milestone"),
                cell: (r) => r.name[locale] || r.name.en || "—",
              },
              {
                key: "pct",
                header: t("crm.plans.percent"),
                cell: (r) => `${r.percentBps / 100}%`,
                numeric: true,
              },
              {
                key: "amount",
                header: t("crm.bookings.amountDue"),
                cell: (r) => fmt.money(r.amountMinor),
                numeric: true,
              },
              {
                key: "due",
                header: t("crm.plans.due"),
                cell: (r) =>
                  r.dueDate ? fmt.date(r.dueDate) : (r.stageName ?? enumT("dueRule", r.dueRule)),
              },
            ]}
          />
        </div>
      )}
      {booking.paymentSchedule.length > 0 && <BookingPayments booking={booking} />}
      {booking.status === "CANCELLED" ? (
        <Alert tone="warning">
          {t("crm.bookings.cancelledInfo", {
            date: fmt.date(booking.cancelledOn),
            refund: fmt.money(booking.refundMinor),
            reason: booking.cancelReason ?? "",
          })}
        </Alert>
      ) : (
        can("bookings.cancel") && (
          <div>
            <CancelBooking booking={booking} invalidate={invalidate} />
          </div>
        )
      )}
    </div>
  );
}

export function CostSheetTable({ sheet }: { sheet: BookingDto["costSheet"] }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const dt = useEnumT();
  return (
    <table className="w-full max-w-lg text-sm" data-testid="cost-sheet">
      <caption className="sr-only">{t("crm.units.costSheet")}</caption>
      <tbody>
        {sheet.lines.map((l, i) => (
          <tr key={i} className="border-b border-slate-100 dark:border-slate-800">
            <th scope="row" className="py-1 pr-4 text-left font-normal">
              {l.kind === "OTHER" ? l.label : dt("costLine", l.kind)}
            </th>
            <td className="py-1 text-right tabular-nums">{fmt.money(l.amountMinor)}</td>
          </tr>
        ))}
        <tr className="font-semibold">
          <th scope="row" className="py-1 pr-4 text-left">
            {t("crm.units.total")}
          </th>
          <td className="py-1 text-right tabular-nums">{fmt.money(sheet.totalMinor)}</td>
        </tr>
      </tbody>
    </table>
  );
}

export function BookingsPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const enumT = useEnumT();
  const run = useRun();
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const openId = params.get("open");
  const [tab, setTab] = useState<"BOOKINGS" | "HOLDS">("BOOKINGS");
  const bookings = useQuery({
    queryKey: ["crm", "bookings"],
    queryFn: () => api.get<Paged<BookingDto>>("/crm/bookings?limit=200"),
  });
  const holds = useQuery({
    queryKey: ["crm", "holds"],
    queryFn: () => api.get<HoldDto[]>("/crm/holds"),
  });
  const open = useQuery({
    queryKey: ["crm", "booking", openId],
    queryFn: () => api.get<BookingDto>(`/crm/bookings/${openId}`),
    enabled: !!openId,
  });
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={t("crm.bookings.title")} intro={t("crm.bookings.intro")} />
      {openId && (
        <Card
          title={open.data?.reference ?? t("crm.bookings.booking")}
          actions={
            <Button size="sm" variant="ghost" onClick={() => setParams({})}>
              {t("crm.common.close")}
            </Button>
          }
        >
          {open.isPending ? (
            <Spinner />
          ) : open.isError ? (
            <ErrorState error={open.error} />
          ) : (
            <BookingView booking={open.data} invalidate={[["crm", "booking", openId]]} />
          )}
        </Card>
      )}
      <Tabs<"BOOKINGS" | "HOLDS">
        label={t("crm.bookings.title")}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "BOOKINGS", label: t("crm.bookings.bookings") },
          { key: "HOLDS", label: t("crm.holds.title") },
        ]}
      />
      <Card>
        {tab === "BOOKINGS" ? (
          bookings.isPending ? (
            <Spinner />
          ) : bookings.isError ? (
            <ErrorState error={bookings.error} onRetry={() => void bookings.refetch()} />
          ) : (
            <Table
              caption={t("crm.bookings.bookings")}
              captionHidden
              rows={bookings.data.items}
              rowKey={(b) => b.id}
              empty={t("crm.bookings.empty")}
              columns={[
                {
                  key: "ref",
                  header: t("crm.bookings.reference"),
                  cell: (b) => (
                    <button
                      type="button"
                      className="font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-100"
                      onClick={() => setParams({ open: b.id })}
                    >
                      {b.reference}
                    </button>
                  ),
                },
                { key: "unit", header: t("crm.deals.unit"), cell: (b) => b.unitLabel },
                {
                  key: "date",
                  header: t("crm.bookings.date"),
                  cell: (b) => fmt.date(b.bookingDate),
                },
                {
                  key: "total",
                  header: t("crm.bookings.total"),
                  cell: (b) => fmt.words(b.costSheet.totalMinor),
                  numeric: true,
                },
                {
                  key: "status",
                  header: t("crm.bookings.status"),
                  cell: (b) => (
                    <Badge tone={b.status === "ACTIVE" ? "blue" : "slate"}>
                      {enumT("bookingStatus", b.status)}
                    </Badge>
                  ),
                },
                {
                  key: "deal",
                  header: t("crm.tasks.deal"),
                  cell: (b) => (
                    <TextLink to={`/deals/${b.dealId}`}>{t("crm.bookings.openDeal")}</TextLink>
                  ),
                },
              ]}
            />
          )
        ) : holds.isPending ? (
          <Spinner />
        ) : holds.isError ? (
          <ErrorState error={holds.error} onRetry={() => void holds.refetch()} />
        ) : (
          <Table
            caption={t("crm.holds.title")}
            captionHidden
            rows={holds.data}
            rowKey={(h) => h.id}
            empty={t("crm.holds.empty")}
            columns={[
              {
                key: "unit",
                header: t("crm.deals.unit"),
                cell: (h) => (
                  <TextLink to={`/units/${h.unitId}`}>{t("crm.holds.openUnit")}</TextLink>
                ),
              },
              {
                key: "expires",
                header: t("crm.holds.expires"),
                cell: (h) => fmt.dateTime(h.expiresAt),
              },
              {
                key: "status",
                header: t("crm.bookings.status"),
                cell: (h) => enumT("holdStatus", h.status),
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
              ...(can("units.hold")
                ? [
                    {
                      key: "release",
                      header: t("crm.common.actions"),
                      cell: (h: HoldDto) =>
                        h.status === "ACTIVE" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void run(
                                () => api.post(`/crm/holds/${h.id}/release`),
                                t("crm.holds.released"),
                                [["crm", "holds"]],
                              )
                            }
                          >
                            {t("crm.holds.release")}
                          </Button>
                        ) : null,
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>
    </div>
  );
}
