import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BookingDto, BookingPaymentView } from "@eigen/shared";
import { Alert, Button, Input, Select, Table } from "../components/ui/index.ts";
import { rupeesToPaise, useFmt } from "../crm/format.ts";
import { currentLocale } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { useAction } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";

/** Payments received against a booking; recording one ends that instalment's reminders. */
export function BookingPayments({ booking }: { booking: BookingDto }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const client = useQueryClient();
  const locale = currentLocale();
  const key = ["bookings", booking.id, "payments"];
  const payments = useQuery({
    queryKey: key,
    queryFn: () => api.get<BookingPaymentView[]>(`/crm/bookings/${booking.id}/payments`),
  });
  const [line, setLine] = useState("");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [reference, setReference] = useState("");
  const [done, setDone] = useState(false);
  const record = useAction(async () => {
    setDone(false);
    await api.post(`/crm/bookings/${booking.id}/payments`, {
      scheduleIndex: line === "" ? null : Number(line),
      amountMinor: rupeesToPaise(amount),
      paidOn,
      reference: reference || null,
    });
    await client.invalidateQueries({ queryKey: key });
    setAmount("");
    setReference("");
    setDone(true);
  });
  const lineName = (i: number | null) => {
    if (i === null) return t("campaigns.payments.onAccount");
    const r = booking.paymentSchedule[i];
    return r ? r.name[locale] || r.name.en || String(i + 1) : String(i + 1);
  };
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">{t("campaigns.payments.title")}</h3>
      <Table<BookingPaymentView>
        caption={t("campaigns.payments.caption")}
        captionHidden
        rows={payments.data ?? []}
        rowKey={(p) => p.id}
        empty={t("campaigns.payments.empty")}
        columns={[
          { key: "on", header: t("campaigns.payments.paidOn"), cell: (p) => fmt.date(p.paidOn) },
          {
            key: "line",
            header: t("campaigns.payments.line"),
            cell: (p) => lineName(p.scheduleIndex),
          },
          {
            key: "amt",
            header: t("campaigns.payments.amount"),
            numeric: true,
            cell: (p) => fmt.money(p.amountMinor),
          },
          {
            key: "ref",
            header: t("campaigns.payments.reference"),
            cell: (p) => p.reference ?? "—",
          },
        ]}
      />
      {can("bookings.payments.record") && booking.status === "ACTIVE" && (
        <form
          className="grid grid-cols-1 items-end gap-3 md:grid-cols-5"
          onSubmit={(e) => {
            e.preventDefault();
            void record.run();
          }}
        >
          <Select
            label={t("campaigns.payments.line")}
            value={line}
            onChange={(e) => setLine(e.target.value)}
            options={[
              { value: "", label: t("campaigns.payments.onAccount") },
              ...booking.paymentSchedule.map((_, i) => ({ value: String(i), label: lineName(i) })),
            ]}
          />
          <Input
            label={t("campaigns.payments.amount")}
            inputMode="decimal"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Input
            type="date"
            label={t("campaigns.payments.paidOn")}
            required
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
          />
          <Input
            label={t("campaigns.payments.reference")}
            maxLength={80}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
          <Button type="submit" loading={record.busy}>
            {t("campaigns.payments.record")}
          </Button>
        </form>
      )}
      {record.error && <Alert tone="error">{record.error}</Alert>}
      {done && <Alert tone="success">{t("campaigns.payments.recorded")}</Alert>}
    </div>
  );
}
