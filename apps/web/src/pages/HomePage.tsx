import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  addDays,
  formatCalendarDate,
  formatDateTime,
  formatIndianWords,
  formatMoney,
  formatNumber,
  money,
  todayIn,
} from "@eigen/shared";
import { Button, Card, Table, useToast } from "../components/ui/index.ts";
import { currentLocale } from "../i18n/index.ts";
import { getHealth } from "../lib/api.ts";

const SAMPLE_PRICE = money(1_25_00_000_00n); // ₹1.25 crore, in paise

function StatusDot({ tone }: { tone: "ok" | "error" | "pending" }) {
  const color = tone === "ok" ? "bg-green-600" : tone === "error" ? "bg-red-600" : "bg-amber-500";
  return <span aria-hidden="true" className={`inline-block size-2.5 rounded-full ${color}`} />;
}

export function HomePage() {
  const { t } = useTranslation();
  const toast = useToast();
  const locale = currentLocale();
  const health = useQuery({ queryKey: ["health"], queryFn: getHealth, retry: false });

  const recheck = async () => {
    const result = await health.refetch();
    if (result.isSuccess) toast.show(t("home.status.refreshed"), "success");
  };

  const formatRows = [
    { key: "price", label: t("home.formats.price"), value: formatMoney(SAMPLE_PRICE, { locale }) },
    {
      key: "words",
      label: t("home.formats.priceWords"),
      value: formatIndianWords(SAMPLE_PRICE, { locale }),
    },
    { key: "number", label: t("home.formats.number"), value: formatNumber(1234567890, locale) },
    {
      key: "now",
      label: t("home.formats.dateTime"),
      value: formatDateTime(new Date(), { locale }),
    },
    {
      key: "due",
      label: t("home.formats.dueDate"),
      value: formatCalendarDate(addDays(todayIn(), 30), locale, "long"),
    },
  ];

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">{t("home.title")}</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-400">{t("home.intro")}</p>
      </div>

      <Card
        title={t("home.status.heading")}
        actions={
          <Button variant="secondary" size="sm" onClick={recheck} loading={health.isFetching}>
            {t("home.status.retry")}
          </Button>
        }
      >
        <div role="status" aria-live="polite" className="flex flex-col gap-1">
          {health.isPending ? (
            <p className="flex items-center gap-2">
              <StatusDot tone="pending" />
              {t("home.status.checking")}
            </p>
          ) : health.isError ? (
            <>
              <p className="flex items-center gap-2 font-medium text-red-700 dark:text-red-400">
                <StatusDot tone="error" />
                {t("home.status.error")}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {t("home.status.errorHint")}
              </p>
            </>
          ) : (
            <>
              <p
                className="flex items-center gap-2 font-medium text-green-700 dark:text-green-400"
                data-testid="health-ok"
              >
                <StatusDot tone="ok" />
                {t("home.status.ok")}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {t("home.status.version", { version: health.data.version })}
                {" · "}
                {t("home.status.checkedAt", { time: formatDateTime(health.data.time, { locale }) })}
              </p>
            </>
          )}
        </div>
      </Card>

      <Card title={t("home.formats.heading")}>
        <Table
          caption={t("home.formats.caption")}
          columns={[
            { key: "label", header: t("home.formats.item"), cell: (r) => r.label },
            { key: "value", header: t("home.formats.value"), cell: (r) => r.value, numeric: true },
          ]}
          rows={formatRows}
          rowKey={(r) => r.key}
        />
      </Card>
    </div>
  );
}
