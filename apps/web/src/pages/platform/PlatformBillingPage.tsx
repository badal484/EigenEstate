import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BILLING_METERS, formatDayOf, INDIAN_STATES, PLAN_FEATURES } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { paiseToRupees, rupeesToPaise, useFmt } from "../../crm/format.ts";
import { useRun } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useDynamicT } from "../../lib/forms.ts";

interface Row {
  organizationId: string;
  name: string;
  planCode: string;
  planVersion: number;
  status: string;
  unpaidCount: number;
  unpaidMinor: string;
  walletMinor: string;
  planName: Record<string, string>;
  trialEndsAt: string | null;
}
interface Plan {
  id: string;
  code: string;
  version: number;
  name: Record<string, string>;
  monthlyPriceMinor: string;
  yearlyPriceMinor: string;
  includedSeats: number;
  extraSeatMinor: string;
  includedNumbers: number;
  extraNumberMinor: string;
  allowances: Record<string, number>;
  overageRates: Record<string, number>;
  features: Record<string, boolean>;
  trialDays: number;
  isPublic: boolean;
  active: boolean;
}
interface Config {
  legalName: string;
  gstin: string | null;
  stateCode: string;
  address: string;
  email: string;
  provider: "RAZORPAY" | "FAKE";
  razorpayKeyId: string | null;
  razorpayKeySecretHint: string | null;
  razorpayWebhookSecretHint: string | null;
  lowBalanceMinor: string;
  graceCreditMinor: string;
  graceDays: number;
  trialCreditMinor: string;
  newCompanyTrial: boolean;
}

const KEY = ["platform-billing"];

type Action = "credit" | "suspend" | "unsuspend" | "payment" | "creditNote";

function CompanyActions({ row, onDone }: { row: Row; onDone: () => void }) {
  const { t } = useTranslation();
  const run = useRun();
  const [action, setAction] = useState<Action>("credit");
  const [rupees, setRupees] = useState("");
  const [tds, setTds] = useState("0");
  const [invoiceId, setInvoiceId] = useState("");
  const [text, setText] = useState("");
  const base = `/platform/billing/companies/${row.organizationId}`;
  const submit = () => {
    const amount = rupeesToPaise(rupees) ?? "0";
    const call =
      action === "credit"
        ? () => api.post(`${base}/credit`, { amountMinor: amount, reason: text })
        : action === "suspend" || action === "unsuspend"
          ? () =>
              api.post(`${base}/suspend`, { suspended: action === "suspend", reason: text || null })
          : action === "payment"
            ? () =>
                api.post(`${base}/payments`, {
                  invoiceId,
                  amountMinor: amount,
                  tdsMinor: rupeesToPaise(tds) ?? "0",
                  reference: text,
                })
            : () =>
                api.post(`${base}/credit-notes`, { invoiceId, taxableMinor: amount, reason: text });
    void run(call, t("platformBilling.done"), [KEY]).then((ok) => ok && onDone());
  };
  const needsInvoice = action === "payment" || action === "creditNote";
  const needsAmount = action !== "suspend" && action !== "unsuspend";
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Select
        label={t("platformBilling.action")}
        value={action}
        onChange={(e) => setAction(e.target.value as Action)}
        options={(["credit", "payment", "creditNote", "suspend", "unsuspend"] as const).map(
          (a) => ({
            value: a,
            label: t(`platformBilling.actions.${a}`),
          }),
        )}
      />
      {needsInvoice && (
        <Input
          label={t("platformBilling.invoiceId")}
          required
          value={invoiceId}
          onChange={(e) => setInvoiceId(e.target.value.trim())}
        />
      )}
      {needsAmount && (
        <Input
          label={
            action === "creditNote" ? t("platformBilling.taxable") : t("platformBilling.amount")
          }
          inputMode="decimal"
          required
          value={rupees}
          onChange={(e) => setRupees(e.target.value)}
        />
      )}
      {action === "payment" && (
        <Input
          label={t("platformBilling.tds")}
          inputMode="decimal"
          value={tds}
          onChange={(e) => setTds(e.target.value)}
        />
      )}
      <Input
        label={action === "payment" ? t("platformBilling.reference") : t("platformBilling.reason")}
        required={action !== "unsuspend"}
        minLength={action === "payment" ? 3 : 5}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div>
        <Button type="submit">{t("platformBilling.apply")}</Button>
      </div>
    </form>
  );
}

function Companies() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const dt = useDynamicT();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: [...KEY, "companies"],
    queryFn: () =>
      api.get<{ total: number; items: Row[] }>("/platform/billing/companies?pageSize=100"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const selected = q.data.items.find((r) => r.organizationId === open);
  return (
    <div className="flex flex-col gap-4">
      <Table<Row>
        caption={t("platformBilling.companies")}
        captionHidden
        rowKey={(r) => r.organizationId}
        rows={q.data.items}
        empty={t("platformBilling.empty")}
        columns={[
          { key: "name", header: t("platformBilling.company"), cell: (r) => r.name },
          {
            key: "plan",
            header: t("platformBilling.plan"),
            cell: (r) => r.planName[currentLocale()] ?? r.planName.en ?? r.planCode,
          },
          {
            key: "status",
            header: t("platformBilling.status"),
            cell: (r) =>
              r.status === "TRIALING" && r.trialEndsAt
                ? t("platformBilling.freeUntil", {
                    date: formatDayOf(r.trialEndsAt, { locale: currentLocale() }),
                  })
                : dt(`billing.status.${r.status}`, r.status),
          },
          {
            key: "unpaid",
            header: t("platformBilling.unpaid"),
            numeric: true,
            cell: (r) => fmt.money(r.unpaidMinor),
          },
          {
            key: "wallet",
            header: t("platformBilling.wallet"),
            numeric: true,
            cell: (r) => fmt.money(r.walletMinor),
          },
          {
            key: "act",
            header: t("platformBilling.action"),
            cell: (r) => (
              <Button size="sm" variant="secondary" onClick={() => setOpen(r.organizationId)}>
                {t("platformBilling.manage")}
              </Button>
            ),
          },
        ]}
      />
      {selected && (
        <Card title={selected.name}>
          <CompanyActions row={selected} onDone={() => setOpen(null)} />
        </Card>
      )}
    </div>
  );
}

function PlanEditor({ plan, onDone }: { plan: Plan; onDone: () => void }) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const run = useRun();
  const [f, setF] = useState({
    ...plan,
    monthly: paiseToRupees(plan.monthlyPriceMinor),
    yearly: paiseToRupees(plan.yearlyPriceMinor),
    extra: paiseToRupees(plan.extraSeatMinor),
    extraNumber: paiseToRupees(plan.extraNumberMinor),
    sortOrder: 0,
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.post("/platform/billing/plans", {
              code: f.code,
              name: f.name,
              monthlyPriceMinor: rupeesToPaise(f.monthly) ?? "0",
              yearlyPriceMinor: rupeesToPaise(f.yearly) ?? "0",
              includedSeats: f.includedSeats,
              extraSeatMinor: rupeesToPaise(f.extra) ?? "0",
              includedNumbers: f.includedNumbers,
              extraNumberMinor: rupeesToPaise(f.extraNumber) ?? "0",
              allowances: f.allowances,
              overageRates: f.overageRates,
              features: f.features,
              trialDays: f.trialDays,
              isPublic: f.isPublic,
              sortOrder: f.sortOrder,
            }),
          t("platformBilling.planSaved"),
          [KEY],
        ).then((ok) => ok && onDone());
      }}
    >
      <Alert tone="warning">{t("platformBilling.newVersion")}</Alert>
      <Input
        label={t("platformBilling.nameEn")}
        value={f.name.en ?? ""}
        onChange={(e) => setF({ ...f, name: { ...f.name, en: e.target.value } })}
      />
      <Input
        label={t("platformBilling.nameHi")}
        value={f.name.hi ?? ""}
        onChange={(e) => setF({ ...f, name: { ...f.name, hi: e.target.value } })}
      />
      <Input
        label={t("platformBilling.monthly")}
        value={f.monthly}
        onChange={(e) => setF({ ...f, monthly: e.target.value })}
      />
      <Input
        label={t("platformBilling.yearly")}
        value={f.yearly}
        onChange={(e) => setF({ ...f, yearly: e.target.value })}
      />
      <Input
        label={t("platformBilling.seats")}
        type="number"
        min={1}
        value={f.includedSeats}
        onChange={(e) => setF({ ...f, includedSeats: Number(e.target.value) })}
      />
      <Input
        label={t("platformBilling.extraSeat")}
        value={f.extra}
        onChange={(e) => setF({ ...f, extra: e.target.value })}
      />
      <Input
        label={t("platformBilling.numbers")}
        type="number"
        min={0}
        value={f.includedNumbers}
        onChange={(e) => setF({ ...f, includedNumbers: Number(e.target.value) })}
      />
      <Input
        label={t("platformBilling.extraNumber")}
        value={f.extraNumber}
        onChange={(e) => setF({ ...f, extraNumber: e.target.value })}
      />
      {BILLING_METERS.map((m) => (
        <div key={m} className="grid grid-cols-2 gap-2">
          <Input
            label={t("platformBilling.allowance", { meter: dt(`billing.meter.${m}`, m) })}
            type="number"
            min={0}
            value={f.allowances[m] ?? 0}
            onChange={(e) =>
              setF({ ...f, allowances: { ...f.allowances, [m]: Number(e.target.value) } })
            }
          />
          <Input
            label={t("platformBilling.overage", { meter: dt(`billing.meter.${m}`, m) })}
            type="number"
            min={0}
            value={f.overageRates[m] ?? 0}
            onChange={(e) =>
              setF({ ...f, overageRates: { ...f.overageRates, [m]: Number(e.target.value) } })
            }
          />
        </div>
      ))}
      {PLAN_FEATURES.map((k) => (
        <Checkbox
          key={k}
          label={dt(`billing.feature.${k}`, k)}
          checked={Boolean(f.features[k])}
          onChange={(e) => setF({ ...f, features: { ...f.features, [k]: e.target.checked } })}
        />
      ))}
      <Input
        label={t("platformBilling.trialDays")}
        type="number"
        min={0}
        max={90}
        value={f.trialDays}
        onChange={(e) => setF({ ...f, trialDays: Number(e.target.value) })}
      />
      <Checkbox
        label={t("platformBilling.public")}
        checked={f.isPublic}
        onChange={(e) => setF({ ...f, isPublic: e.target.checked })}
      />
      <div>
        <Button type="submit">{t("platformBilling.savePlan")}</Button>
      </div>
    </form>
  );
}

function Plans() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const [editing, setEditing] = useState<Plan | null>(null);
  const [showOld, setShowOld] = useState(false);
  const q = useQuery({
    queryKey: [...KEY, "plans"],
    queryFn: () => api.get<{ items: Plan[] }>("/platform/billing/plans"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  // An old version is one replaced by a newer version of the same plan.
  const newest = new Map<string, number>();
  for (const p of q.data.items) newest.set(p.code, Math.max(newest.get(p.code) ?? 0, p.version));
  const oldCount = q.data.items.filter((p) => p.version < (newest.get(p.code) ?? 0)).length;
  const rows = showOld
    ? q.data.items
    : q.data.items.filter((p) => p.version === newest.get(p.code));
  return (
    <div className="flex flex-col gap-4">
      {oldCount > 0 && (
        <Checkbox
          label={t("platformBilling.showOldVersions", { count: oldCount })}
          checked={showOld}
          onChange={(e) => setShowOld(e.target.checked)}
        />
      )}
      <Table<Plan>
        caption={t("platformBilling.plans")}
        captionHidden
        rowKey={(p) => p.id}
        rows={rows}
        columns={[
          {
            key: "code",
            header: t("platformBilling.plan"),
            cell: (p) => `${p.code} v${p.version}`,
          },
          {
            key: "name",
            header: t("platformBilling.nameEn"),
            cell: (p) => p.name[currentLocale()] ?? p.name.en,
          },
          {
            key: "m",
            header: t("platformBilling.monthly"),
            numeric: true,
            cell: (p) => fmt.money(p.monthlyPriceMinor),
          },
          {
            key: "pub",
            header: t("platformBilling.public"),
            cell: (p) => (p.isPublic ? t("platformBilling.yes") : t("platformBilling.no")),
          },
          {
            key: "edit",
            header: t("platformBilling.action"),
            cell: (p) => (
              <Button size="sm" variant="secondary" onClick={() => setEditing(p)}>
                {t("platformBilling.edit")}
              </Button>
            ),
          },
        ]}
      />
      {editing && (
        <Card title={`${editing.code}`}>
          <PlanEditor key={editing.id} plan={editing} onDone={() => setEditing(null)} />
        </Card>
      )}
    </div>
  );
}

function ConfigForm({ c }: { c: Config }) {
  const { t } = useTranslation();
  const run = useRun();
  const [f, setF] = useState({
    ...c,
    gstin: c.gstin ?? "",
    razorpayKeyId: c.razorpayKeyId ?? "",
    keySecret: "",
    webhookSecret: "",
    low: paiseToRupees(c.lowBalanceMinor),
    grace: paiseToRupees(c.graceCreditMinor),
    trial: paiseToRupees(c.trialCreditMinor),
  });
  return (
    <form
      className="flex max-w-xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.put("/platform/billing/config", {
              legalName: f.legalName,
              gstin: f.gstin.trim() || null,
              stateCode: f.stateCode,
              address: f.address,
              email: f.email,
              provider: f.provider,
              razorpayKeyId: f.razorpayKeyId.trim() || null,
              ...(f.keySecret ? { razorpayKeySecret: f.keySecret } : {}),
              ...(f.webhookSecret ? { razorpayWebhookSecret: f.webhookSecret } : {}),
              lowBalanceMinor: rupeesToPaise(f.low) ?? "0",
              graceCreditMinor: rupeesToPaise(f.grace) ?? "0",
              graceDays: f.graceDays,
              trialCreditMinor: rupeesToPaise(f.trial) ?? "0",
              newCompanyTrial: f.newCompanyTrial,
            }),
          t("platformBilling.configSaved"),
          [KEY],
        );
      }}
    >
      <Input
        label={t("billing.details.legalName")}
        value={f.legalName}
        onChange={(e) => setF({ ...f, legalName: e.target.value })}
      />
      <Input
        label={t("billing.details.gstin")}
        value={f.gstin}
        onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })}
      />
      <Select
        label={t("billing.details.state")}
        value={f.stateCode}
        onChange={(e) => setF({ ...f, stateCode: e.target.value })}
        options={INDIAN_STATES.map((s) => ({ value: s.gst, label: s.name }))}
      />
      <Input
        label={t("billing.details.address")}
        value={f.address}
        onChange={(e) => setF({ ...f, address: e.target.value })}
      />
      <Input
        label={t("billing.details.email")}
        type="email"
        value={f.email}
        onChange={(e) => setF({ ...f, email: e.target.value })}
      />
      <Select
        label={t("platformBilling.provider")}
        value={f.provider}
        onChange={(e) => setF({ ...f, provider: e.target.value as Config["provider"] })}
        options={[
          { value: "FAKE", label: t("platformBilling.providerFake") },
          { value: "RAZORPAY", label: t("platformBilling.providerRazorpay") },
        ]}
      />
      <Input
        label={t("platformBilling.keyId")}
        value={f.razorpayKeyId}
        onChange={(e) => setF({ ...f, razorpayKeyId: e.target.value })}
      />
      <Input
        label={t("platformBilling.keySecret")}
        hint={
          c.razorpayKeySecretHint
            ? t("platformBilling.secretSet")
            : t("platformBilling.secretMissing")
        }
        type="password"
        autoComplete="off"
        value={f.keySecret}
        onChange={(e) => setF({ ...f, keySecret: e.target.value })}
      />
      <Input
        label={t("platformBilling.webhookSecret")}
        hint={
          c.razorpayWebhookSecretHint
            ? t("platformBilling.secretSet")
            : t("platformBilling.secretMissing")
        }
        type="password"
        autoComplete="off"
        value={f.webhookSecret}
        onChange={(e) => setF({ ...f, webhookSecret: e.target.value })}
      />
      <Input
        label={t("platformBilling.low")}
        value={f.low}
        onChange={(e) => setF({ ...f, low: e.target.value })}
      />
      <Input
        label={t("platformBilling.grace")}
        value={f.grace}
        onChange={(e) => setF({ ...f, grace: e.target.value })}
      />
      <Input
        label={t("platformBilling.graceDays")}
        type="number"
        min={1}
        max={30}
        value={f.graceDays}
        onChange={(e) => setF({ ...f, graceDays: Number(e.target.value) })}
      />
      <Checkbox
        label={t("platformBilling.newCompanyTrial")}
        checked={f.newCompanyTrial}
        onChange={(e) => setF({ ...f, newCompanyTrial: e.target.checked })}
      />
      <Input
        label={t("platformBilling.trialCredit")}
        value={f.trial}
        onChange={(e) => setF({ ...f, trial: e.target.value })}
      />
      <div>
        <Button type="submit">{t("platformBilling.saveConfig")}</Button>
      </div>
    </form>
  );
}

function Settings() {
  const q = useQuery({
    queryKey: [...KEY, "config"],
    queryFn: () => api.get<Config>("/platform/billing/config"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  return <ConfigForm c={q.data} />;
}

/** Eigen Estate staff: companies' billing, plans and our billing settings (all audited). */
export function PlatformBillingPage() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("platformBilling.title")} intro={t("platformBilling.intro")} />
      <Card title={t("platformBilling.companies")}>
        <Companies />
      </Card>
      <Card title={t("platformBilling.plans")}>
        <Plans />
      </Card>
      <Card title={t("platformBilling.settings")}>
        <Settings />
      </Card>
    </div>
  );
}
