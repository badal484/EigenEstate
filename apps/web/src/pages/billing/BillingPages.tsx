import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { BrandLoader } from "@eigen/ui";
import { API_PREFIX, INDIAN_STATES } from "@eigen/shared";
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
import { rupeesToPaise, useFmt } from "../../crm/format.ts";
import { Badge, Facts, type Tone, useRun } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useDynamicT } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

// ---------------------------------------------------------------- types (shared API shapes)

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
}
interface Meter {
  meter: string;
  used: number;
  allowance: number;
  level: 0 | 80 | 100;
  overageRateMinor: number;
  overageMinor: string;
}
export interface BillingStatus {
  status: string;
  planCode: string;
  trialEndsAt: string | null;
  walletMinor: string;
  lowBalance: boolean;
  unpaidMinor: string;
  unpaidInvoiceId: string | null;
  restrictedAt: string | null;
  restrictsOn: string | null;
}
interface Details {
  legalName: string | null;
  gstin: string | null;
  stateCode: string | null;
  address: string | null;
  billingEmail: string | null;
}
interface Overview {
  status: BillingStatus;
  plan: Plan;
  interval: "MONTHLY" | "YEARLY";
  nextPlan: Plan | null;
  nextInterval: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  seats: number;
  period: string;
  usage: Meter[];
  details: Details;
  provider: "RAZORPAY" | "FAKE";
}
interface Payment {
  id: string;
  purpose: "INVOICE" | "TOPUP" | "PLAN_START";
  status: string;
  amountMinor: string;
  walletCreditMinor: string;
  invoiceId: string | null;
  linkUrl: string | null;
  failureReason: string | null;
  paidAt: string | null;
}
interface WalletEntry {
  id: string;
  kind: "CREDIT" | "DEBIT";
  amountMinor: string;
  reason: string;
  sourceType: string;
  note: string | null;
  createdAt: string;
}
interface InvoiceSummary {
  id: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  purpose: string;
  status: string;
  number: string;
  issueDate: string;
  dueDate: string;
  totalMinor: string;
  dueMinor: string;
  pdfReady: boolean;
}
interface InvoiceDetail extends InvoiceSummary {
  placeOfSupply: string;
  b2b: boolean;
  periodStart: string | null;
  periodEnd: string | null;
  customer: Record<string, unknown>;
  lines: Array<{
    description: string;
    quantity: number;
    unitMinor: string;
    amountMinor: string;
    sac: string;
  }>;
  subtotalMinor: string;
  cgstMinor: string;
  sgstMinor: string;
  igstMinor: string;
  amountInWords: string;
  paidMinor: string;
  tdsMinor: string;
  creditedMinor: string;
  reason: string | null;
  creditNotes: InvoiceSummary[];
}

const KEY = ["billing"];
const STATUS_TONE: Record<string, Tone> = {
  TRIALING: "blue",
  AWAITING_PAYMENT: "amber",
  ACTIVE: "green",
  PAST_DUE: "amber",
  RESTRICTED: "red",
  SUSPENDED: "red",
};

function useBillingT() {
  const dt = useDynamicT();
  return (group: string, value: string) => dt(`billing.${group}.${value}`, value);
}

const planName = (p: Plan) => p.name[currentLocale()] ?? p.name.en ?? p.code;

function BillingNav() {
  const { t } = useTranslation();
  const links: Array<[string, string]> = [
    ["/billing", t("billing.nav.overview")],
    ["/billing/plans", t("billing.nav.plans")],
    ["/billing/usage", t("billing.nav.usage")],
    ["/billing/wallet", t("billing.nav.wallet")],
    ["/billing/invoices", t("billing.nav.invoices")],
    ["/billing/details", t("billing.nav.details")],
  ];
  return (
    <nav aria-label={t("billing.nav.label")} className="flex flex-wrap gap-3 text-sm">
      {links.map(([to, label]) => (
        <Link key={to} to={to} className="text-brand-marigold underline ">
          {label}
        </Link>
      ))}
    </nav>
  );
}

function UsageBars({ usage }: { usage: Meter[] }) {
  const { t } = useTranslation();
  const bt = useBillingT();
  const fmt = useFmt();
  return (
    <ul className="flex flex-col gap-3">
      {usage.map((m) => {
        const pct = m.allowance > 0 ? Math.min(100, Math.round((m.used * 100) / m.allowance)) : 100;
        return (
          <li key={m.meter} className="flex flex-col gap-1">
            <div className="flex justify-between text-sm">
              <span className="font-medium">{bt("meter", m.meter)}</span>
              <span>
                {t("billing.usage.usedOf", {
                  used: fmt.number(m.used),
                  allowance: fmt.number(m.allowance),
                })}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={bt("meter", m.meter)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-2 rounded bg-surface-200 "
            >
              <div
                className={
                  m.level === 100
                    ? "h-2 rounded bg-danger"
                    : m.level === 80
                      ? "h-2 rounded bg-warning"
                      : "h-2 rounded bg-primary"
                }
                style={{ width: `${pct}%` }}
              />
            </div>
            {m.level === 100 && (
              <p className="text-xs text-ink-muted ">
                {m.overageRateMinor > 0
                  ? t("billing.usage.overage", { amount: fmt.money(m.overageMinor) })
                  : t("billing.usage.stopped")}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- overview

export function BillingPage() {
  const { t } = useTranslation();
  const bt = useBillingT();
  const fmt = useFmt();
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<Overview>("/billing") });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const o = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("billing.title")} intro={t("billing.intro")} />
      <BillingNav />
      <StatusAlert status={o.status} />
      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t("billing.overview.plan")}>
          <Facts
            items={[
              [t("billing.overview.plan"), `${planName(o.plan)} (v${o.plan.version})`],
              [
                t("billing.overview.status"),
                <Badge key="s" tone={STATUS_TONE[o.status.status] ?? "slate"}>
                  {bt("status", o.status.status)}
                </Badge>,
              ],
              [t("billing.overview.interval"), bt("interval", o.interval)],
              [
                t("billing.overview.period"),
                o.periodStart ? `${fmt.date(o.periodStart)} – ${fmt.date(o.periodEnd)}` : "—",
              ],
              [
                t("billing.overview.seats"),
                t("billing.overview.seatsValue", {
                  seats: o.seats,
                  included: o.plan.includedSeats,
                }),
              ],
              ...(o.status.trialEndsAt && o.status.status === "TRIALING"
                ? ([[t("billing.overview.trialEnds"), fmt.dateTime(o.status.trialEndsAt)]] as Array<
                    [string, string]
                  >)
                : []),
              ...(o.nextPlan
                ? ([[t("billing.overview.nextPlan"), planName(o.nextPlan)]] as Array<
                    [string, string]
                  >)
                : []),
            ]}
          />
          <div className="mt-3">
            <Link to="/billing/plans" className="text-brand-marigold underline ">
              {t("billing.overview.changePlan")}
            </Link>
          </div>
        </Card>
        <Card title={t("billing.overview.money")}>
          <Facts
            items={[
              [t("billing.wallet.balance"), fmt.money(o.status.walletMinor)],
              [t("billing.overview.unpaid"), fmt.money(o.status.unpaidMinor)],
            ]}
          />
          <div className="mt-3 flex gap-3">
            <Link to="/billing/wallet" className="text-brand-marigold underline ">
              {t("billing.wallet.topUp")}
            </Link>
            <Link to="/billing/invoices" className="text-brand-marigold underline ">
              {t("billing.nav.invoices")}
            </Link>
          </div>
        </Card>
      </div>
      <Card title={t("billing.usage.title", { period: o.period })}>
        <UsageBars usage={o.usage} />
      </Card>
    </div>
  );
}

/** Status message used on the overview and in the banner. */
export function StatusAlert({ status }: { status: BillingStatus }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { can } = useSession();
  const pay =
    status.unpaidInvoiceId && can("billing.manage") ? (
      <Link
        to={`/billing/invoices/${status.unpaidInvoiceId}`}
        className="ml-2 font-medium underline"
      >
        {t("billing.banner.payNow")}
      </Link>
    ) : null;
  if (status.status === "SUSPENDED")
    return <Alert tone="error">{t("billing.banner.suspended")}</Alert>;
  if (status.status === "AWAITING_PAYMENT") {
    return (
      <Alert tone="warning">
        {t("billing.banner.awaitingPayment")}
        {can("billing.manage") && (
          <Link to="/billing/plans" className="ml-2 font-medium underline">
            {t("billing.banner.choosePlan")}
          </Link>
        )}
      </Alert>
    );
  }
  if (status.status === "RESTRICTED") {
    return (
      <Alert tone="error">
        {status.planCode === "TRIAL"
          ? t("billing.banner.trialEnded")
          : t("billing.banner.restricted")}
        {status.planCode === "TRIAL" && can("billing.manage") ? (
          <Link to="/billing/plans" className="ml-2 font-medium underline">
            {t("billing.banner.choosePlan")}
          </Link>
        ) : (
          pay
        )}
      </Alert>
    );
  }
  if (status.status === "PAST_DUE") {
    return (
      <Alert tone="warning">
        {t("billing.banner.pastDue", {
          amount: fmt.money(status.unpaidMinor),
          date: fmt.date(status.restrictsOn),
        })}
        {pay}
      </Alert>
    );
  }
  if (status.lowBalance) {
    return (
      <Alert tone="warning">
        {t("billing.banner.walletLow", { balance: fmt.money(status.walletMinor) })}
        {can("billing.manage") && (
          <Link to="/billing/wallet" className="ml-2 font-medium underline">
            {t("billing.wallet.topUp")}
          </Link>
        )}
      </Alert>
    );
  }
  return null;
}

// ---------------------------------------------------------------- plans

export function PlansPage() {
  const { t } = useTranslation();
  const bt = useBillingT();
  const fmt = useFmt();
  const navigate = useNavigate();
  const { can } = useSession();
  const [interval, setInterval] = useState<"MONTHLY" | "YEARLY">("MONTHLY");
  const [busy, setBusy] = useState(false);
  const run = useRun();
  const plans = useQuery({
    queryKey: [...KEY, "plans"],
    queryFn: () => api.get<{ items: Plan[] }>("/billing/plans"),
  });
  const overview = useQuery({ queryKey: KEY, queryFn: () => api.get<Overview>("/billing") });
  if (plans.isPending || overview.isPending) return <Spinner />;
  if (plans.isError) return <ErrorState error={plans.error} />;
  if (overview.isError) return <ErrorState error={overview.error} />;
  const current = overview.data.plan;
  const status = overview.data.status.status;
  // A company that has never paid: the plan starts when its first payment is made (ADR 0075).
  const firstPlan = status === "AWAITING_PAYMENT" || current.code === "TRIAL";
  const choose = async (plan: Plan) => {
    setBusy(true);
    // Same rule as choosePlan on the server: on an active paid plan, a dearer plan with the same
    // interval starts today with an invoice for the days left (ADR 0067).
    const upgrade =
      overview.data.status.status === "ACTIVE" &&
      current.code !== "TRIAL" &&
      overview.data.interval === interval &&
      BigInt(interval === "MONTHLY" ? plan.monthlyPriceMinor : plan.yearlyPriceMinor) >
        BigInt(interval === "MONTHLY" ? current.monthlyPriceMinor : current.yearlyPriceMinor);
    let result: { effective: string; paymentId: string | null } | null = null;
    const ok = await run(
      async () => {
        result = await api.post<{ effective: string; paymentId: string | null }>("/billing/plan", {
          planId: plan.id,
          interval,
        });
      },
      t(
        firstPlan
          ? "billing.plans.payToStart"
          : upgrade
            ? "billing.plans.upgraded"
            : "billing.plans.chosen",
      ),
      [KEY, ["billing-status"], ["organization"]],
    );
    setBusy(false);
    const r = result as { effective: string; paymentId: string | null } | null;
    if (ok && r?.paymentId) void navigate(`/billing/pay/${r.paymentId}`);
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("billing.plans.title")}
        intro={t(
          status === "AWAITING_PAYMENT" ? "billing.plans.startIntro" : "billing.plans.intro",
        )}
      />
      <BillingNav />
      <Select
        label={t("billing.overview.interval")}
        value={interval}
        onChange={(e) => setInterval(e.target.value as "MONTHLY" | "YEARLY")}
        options={[
          { value: "MONTHLY", label: bt("interval", "MONTHLY") },
          { value: "YEARLY", label: bt("interval", "YEARLY") },
        ]}
      />
      <div className="grid gap-4 md:grid-cols-3">
        {plans.data.items.map((p) => {
          const isCurrent = p.id === current.id && overview.data.interval === interval;
          return (
            <Card key={p.id} title={planName(p)}>
              <p className="text-2xl font-semibold">
                {fmt.money(interval === "MONTHLY" ? p.monthlyPriceMinor : p.yearlyPriceMinor)}
              </p>
              <p className="text-xs text-ink-muted ">
                {t("billing.plans.plusGst", { per: bt("per", interval) })}
              </p>
              <ul className="my-3 flex flex-col gap-1 text-sm">
                <li>
                  {t("billing.plans.seats", {
                    count: p.includedSeats,
                    extra: fmt.money(p.extraSeatMinor),
                  })}
                </li>
                {p.extraNumberMinor !== "0" ? (
                  <li>
                    {p.includedNumbers > 0
                      ? t("billing.plans.numbersIncluded", {
                          count: p.includedNumbers,
                          extra: fmt.money(p.extraNumberMinor),
                        })
                      : t("billing.plans.numbersPaid", { extra: fmt.money(p.extraNumberMinor) })}
                  </li>
                ) : null}
                {Object.entries(p.allowances).map(([m, n]) => (
                  <li key={m}>
                    {bt("meter", m)}: {fmt.number(n)}
                  </li>
                ))}
                {Object.entries(p.features)
                  .filter(([, on]) => on)
                  .map(([f]) => (
                    <li key={f}>✓ {bt("feature", f)}</li>
                  ))}
              </ul>
              {isCurrent ? (
                <Badge tone="green">{t("billing.plans.current")}</Badge>
              ) : (
                can("billing.manage") && (
                  <Button disabled={busy} onClick={() => void choose(p)}>
                    {t("billing.plans.choose", { plan: planName(p) })}
                  </Button>
                )
              )}
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-ink-muted ">{t("billing.plans.note")}</p>
    </div>
  );
}

// ---------------------------------------------------------------- paying

export function PayPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const bt = useBillingT();
  const { id } = useParams();
  const { session, refresh } = useSession();
  const q = useQuery({
    queryKey: [...KEY, "payment", id],
    queryFn: () => api.get<Payment>(`/billing/payments/${id}`),
    // Waits for the link (made by the worker) and then for the verified result.
    refetchInterval: (query) => (query.state.data?.status === "PAID" ? false : 2000),
  });
  const started = q.data?.status === "PAID" && q.data.purpose === "PLAN_START";
  const waiting = !!session?.activeOrganization?.awaitingPayment;
  // The first plan payment opens the company: reload the session so every page opens.
  useEffect(() => {
    if (started && waiting) void refresh();
  }, [started, waiting, refresh]);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const p = q.data;
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={t("billing.pay.title")} intro={t("billing.pay.intro")} />
      <Facts
        items={[
          [t("billing.pay.amount"), fmt.money(p.amountMinor)],
          [t("billing.pay.status"), bt("paymentStatus", p.status)],
        ]}
      />
      {started ? (
        <>
          <Alert tone="success">{t("billing.pay.started")}</Alert>
          <Link
            to="/onboarding"
            className="inline-flex w-fit rounded-md bg-primary px-4 py-2 font-medium text-on-primary hover:bg-primary"
          >
            {t("billing.pay.continue")}
          </Link>
        </>
      ) : p.status === "PAID" ? (
        <Alert tone="success">{t("billing.pay.paid")}</Alert>
      ) : p.linkUrl ? (
        <>
          {p.status === "FAILED" && <Alert tone="error">{t("billing.pay.failed")}</Alert>}
          <a
            href={p.linkUrl}
            className="inline-flex w-fit rounded-md bg-primary px-4 py-2 font-medium text-on-primary hover:bg-primary"
          >
            {t("billing.pay.open")}
          </a>
          <p className="text-xs text-ink-muted ">{t("billing.pay.safe")}</p>
        </>
      ) : (
        <Spinner label={t("billing.pay.preparing")} />
      )}
      <Link to="/billing" className="text-brand-marigold underline ">
        {t("billing.pay.back")}
      </Link>
    </div>
  );
}

/** Development only: the FAKE provider's payment page. */
export function FakePayPage() {
  const { t } = useTranslation();
  const { linkId } = useParams();
  const [done, setDone] = useState<string | null>(null);
  const run = useRun();
  const send = async (outcome: "PAID" | "FAILED") => {
    const ok = await run(
      () => api.post(`/billing/fake-pay/${linkId}`, { outcome }),
      t("billing.fake.sent"),
      [KEY, ["billing-status"]],
    );
    if (ok) setDone(outcome);
  };
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={t("billing.fake.title")} intro={t("billing.fake.intro")} />
      <Alert tone="warning">{t("billing.fake.devOnly")}</Alert>
      {done ? (
        <Alert tone={done === "PAID" ? "success" : "error"}>
          {done === "PAID" ? t("billing.fake.paid") : t("billing.fake.failed")}
        </Alert>
      ) : (
        <div className="flex gap-3">
          <Button onClick={() => void send("PAID")}>{t("billing.fake.pay")}</Button>
          <Button variant="secondary" onClick={() => void send("FAILED")}>
            {t("billing.fake.fail")}
          </Button>
        </div>
      )}
      <Link to="/billing" className="text-brand-marigold underline ">
        {t("billing.pay.back")}
      </Link>
    </div>
  );
}

// ---------------------------------------------------------------- usage

export function UsagePage() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: [...KEY, "usage"],
    queryFn: () => api.get<{ period: string; usage: Meter[] }>("/billing/usage"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("billing.usage.heading")} intro={t("billing.usage.intro")} />
      <BillingNav />
      <Card title={t("billing.usage.title", { period: q.data.period })}>
        <UsageBars usage={q.data.usage} />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- wallet

function TopUp() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const navigate = useNavigate();
  const run = useRun();
  const [rupees, setRupees] = useState("1000");
  const [requestId] = useState(() => crypto.randomUUID());
  const credit = rupeesToPaise(rupees);
  const quote = useQuery({
    queryKey: [...KEY, "quote", credit],
    queryFn: () =>
      api.get<{ creditMinor: string; taxMinor: string; totalMinor: string }>(
        `/billing/wallet/quote?creditMinor=${credit}`,
      ),
    enabled: Boolean(credit),
    retry: false,
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!credit) return;
        let id: string | null = null;
        void run(async () => {
          id = (
            await api.post<Payment>("/billing/wallet/topup", { creditMinor: credit, requestId })
          ).id;
        }, t("billing.wallet.requested")).then((ok) => {
          if (ok && id) void navigate(`/billing/pay/${id}`);
        });
      }}
    >
      <Input
        label={t("billing.wallet.amount")}
        hint={t("billing.wallet.amountHint")}
        inputMode="decimal"
        value={rupees}
        onChange={(e) => setRupees(e.target.value)}
      />
      {quote.data && (
        <p className="text-sm">
          {t("billing.wallet.quote", {
            credit: fmt.money(quote.data.creditMinor),
            tax: fmt.money(quote.data.taxMinor),
            total: fmt.money(quote.data.totalMinor),
          })}
        </p>
      )}
      {quote.isError && <Alert tone="error">{t("billing.wallet.amountHint")}</Alert>}
      <div>
        <Button type="submit" disabled={!quote.data}>
          {t("billing.wallet.topUp")}
        </Button>
      </div>
    </form>
  );
}

export function WalletPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const bt = useBillingT();
  const { can } = useSession();
  const q = useQuery({
    queryKey: [...KEY, "wallet"],
    queryFn: () =>
      api.get<{
        balanceMinor: string;
        lowBalanceMinor: string;
        graceCreditMinor: string;
        entries: WalletEntry[];
      }>("/billing/wallet"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const w = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("billing.wallet.title")} intro={t("billing.wallet.intro")} />
      <BillingNav />
      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t("billing.wallet.balance")}>
          <p className="text-3xl font-semibold">{fmt.money(w.balanceMinor)}</p>
          <p className="mt-2 text-xs text-ink-muted ">
            {t("billing.wallet.rules", {
              low: fmt.money(w.lowBalanceMinor),
              grace: fmt.money(w.graceCreditMinor),
            })}
          </p>
        </Card>
        {can("billing.manage") && (
          <Card title={t("billing.wallet.topUp")}>
            <TopUp />
          </Card>
        )}
      </div>
      <Table<WalletEntry>
        caption={t("billing.wallet.entries")}
        rowKey={(e) => e.id}
        rows={w.entries}
        empty={t("billing.wallet.empty")}
        columns={[
          { key: "when", header: t("billing.wallet.when"), cell: (e) => fmt.dateTime(e.createdAt) },
          {
            key: "what",
            header: t("billing.wallet.what"),
            cell: (e) => bt("walletReason", e.reason),
          },
          {
            key: "amount",
            header: t("billing.wallet.amountColumn"),
            numeric: true,
            cell: (e) => `${e.kind === "DEBIT" ? "−" : "+"}${fmt.money(e.amountMinor)}`,
          },
        ]}
      />
    </div>
  );
}

// ---------------------------------------------------------------- invoices

export function InvoicesPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const bt = useBillingT();
  const q = useQuery({
    queryKey: [...KEY, "invoices"],
    queryFn: () => api.get<{ items: InvoiceSummary[] }>("/billing/invoices"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("billing.invoices.title")} intro={t("billing.invoices.intro")} />
      <BillingNav />
      <Table<InvoiceSummary>
        caption={t("billing.invoices.title")}
        captionHidden
        rowKey={(i) => i.id}
        rows={q.data.items}
        empty={t("billing.invoices.empty")}
        columns={[
          {
            key: "number",
            header: t("billing.invoices.number"),
            cell: (i) => (
              <Link to={`/billing/invoices/${i.id}`} className="text-brand-marigold underline ">
                {i.number}
              </Link>
            ),
          },
          {
            key: "kind",
            header: t("billing.invoices.kind"),
            cell: (i) => bt("invoiceKind", i.kind),
          },
          { key: "date", header: t("billing.invoices.date"), cell: (i) => fmt.date(i.issueDate) },
          {
            key: "status",
            header: t("billing.invoices.status"),
            cell: (i) => bt("invoiceStatus", i.status),
          },
          {
            key: "total",
            header: t("billing.invoices.total"),
            numeric: true,
            cell: (i) => fmt.money(i.totalMinor),
          },
          {
            key: "due",
            header: t("billing.invoices.due"),
            numeric: true,
            cell: (i) => fmt.money(i.dueMinor),
          },
        ]}
      />
    </div>
  );
}

export function InvoiceDetailPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const bt = useBillingT();
  const navigate = useNavigate();
  const { can } = useSession();
  const run = useRun();
  const { id } = useParams();
  const q = useQuery({
    queryKey: [...KEY, "invoice", id],
    queryFn: () => api.get<InvoiceDetail>(`/billing/invoices/${id}`),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const i = q.data;
  const intra = BigInt(i.igstMinor) === 0n;
  const pay = () => {
    let paymentId: string | null = null;
    void run(async () => {
      paymentId = (await api.post<Payment>(`/billing/invoices/${i.id}/pay`)).id;
    }, t("billing.wallet.requested")).then((ok) => {
      if (ok && paymentId) void navigate(`/billing/pay/${paymentId}`);
    });
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t(
          i.kind === "INVOICE"
            ? "billing.invoices.invoiceTitle"
            : "billing.invoices.creditNoteTitle",
          {
            number: i.number,
          },
        )}
        actions={
          <div className="flex gap-2">
            {i.pdfReady && (
              <a
                href={`${API_PREFIX}/billing/invoices/${i.id}/pdf`}
                className="rounded-md border border-border-control px-3 py-2 text-sm "
              >
                {t("billing.invoices.downloadPdf")}
              </a>
            )}
            {BigInt(i.dueMinor) > 0n && can("billing.manage") && (
              <Button onClick={pay}>
                {t("billing.invoices.pay", { amount: fmt.money(i.dueMinor) })}
              </Button>
            )}
          </div>
        }
      />
      {!i.pdfReady && (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-100 px-4 py-3">
          <BrandLoader
            variant="inline"
            size="md"
            label={t("billing.invoices.pdfPreparing")}
            showLabel
          />
        </div>
      )}
      <Card title={t("billing.invoices.summary")}>
        <Facts
          items={[
            [t("billing.invoices.date"), fmt.date(i.issueDate)],
            [t("billing.invoices.dueDate"), fmt.date(i.dueDate)],
            [t("billing.invoices.status"), bt("invoiceStatus", i.status)],
            [t("billing.invoices.billedTo"), String(i.customer.name ?? "—")],
            [
              t("billing.invoices.gstin"),
              String(i.customer.gstin ?? t("billing.invoices.unregistered")),
            ],
            [t("billing.invoices.placeOfSupply"), i.placeOfSupply],
            ...(i.reason
              ? ([[t("billing.invoices.reason"), i.reason]] as Array<[string, string]>)
              : []),
          ]}
        />
      </Card>
      <Table<InvoiceDetail["lines"][number]>
        caption={t("billing.invoices.lines")}
        rowKey={(l) => `${l.description}-${l.amountMinor}`}
        rows={i.lines}
        columns={[
          { key: "d", header: t("billing.invoices.description"), cell: (l) => l.description },
          { key: "sac", header: t("billing.invoices.sac"), cell: (l) => l.sac },
          {
            key: "q",
            header: t("billing.invoices.quantity"),
            numeric: true,
            cell: (l) => fmt.number(l.quantity),
          },
          {
            key: "a",
            header: t("billing.invoices.amount"),
            numeric: true,
            cell: (l) => fmt.money(l.amountMinor),
          },
        ]}
      />
      <Card title={t("billing.invoices.totals")}>
        <Facts
          items={[
            [t("billing.invoices.taxable"), fmt.money(i.subtotalMinor)],
            ...((intra
              ? [
                  [t("billing.invoices.cgst"), fmt.money(i.cgstMinor)],
                  [t("billing.invoices.sgst"), fmt.money(i.sgstMinor)],
                ]
              : [[t("billing.invoices.igst"), fmt.money(i.igstMinor)]]) as Array<[string, string]>),
            [t("billing.invoices.total"), fmt.money(i.totalMinor)],
            [t("billing.invoices.inWords"), i.amountInWords],
            [t("billing.invoices.paid"), fmt.money(i.paidMinor)],
            [t("billing.invoices.tds"), fmt.money(i.tdsMinor)],
            [t("billing.invoices.credited"), fmt.money(i.creditedMinor)],
            [t("billing.invoices.due"), fmt.money(i.dueMinor)],
          ]}
        />
      </Card>
      {i.creditNotes.length > 0 && (
        <Card title={t("billing.invoices.creditNotes")}>
          <ul className="flex flex-col gap-1">
            {i.creditNotes.map((c) => (
              <li key={c.id}>
                <Link to={`/billing/invoices/${c.id}`} className="text-brand-marigold underline ">
                  {c.number}
                </Link>{" "}
                {fmt.money(c.totalMinor)}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- details

function DetailsForm({ d }: { d: Details }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const run = useRun();
  const [form, setForm] = useState({
    legalName: d.legalName ?? "",
    gstin: d.gstin ?? "",
    stateCode: d.stateCode ?? "",
    address: d.address ?? "",
    billingEmail: d.billingEmail ?? "",
  });
  const edit = can("billing.manage");
  return (
    <form
      className="flex max-w-xl flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () => api.put("/billing/details", { ...form, gstin: form.gstin.trim() || null }),
          t("billing.details.saved"),
          [[...KEY, "details"], KEY],
        );
      }}
    >
      <fieldset disabled={!edit} className="flex flex-col gap-4">
        <Input
          label={t("billing.details.legalName")}
          required
          value={form.legalName}
          onChange={(e) => setForm({ ...form, legalName: e.target.value })}
        />
        <Input
          label={t("billing.details.gstin")}
          hint={t("billing.details.gstinHint")}
          value={form.gstin}
          maxLength={15}
          onChange={(e) => {
            const gstin = e.target.value.toUpperCase();
            setForm({
              ...form,
              gstin,
              stateCode:
                gstin.length >= 2 && /^\d\d/.test(gstin) ? gstin.slice(0, 2) : form.stateCode,
            });
          }}
        />
        <Select
          label={t("billing.details.state")}
          required
          value={form.stateCode}
          onChange={(e) => setForm({ ...form, stateCode: e.target.value })}
          options={[
            { value: "", label: t("billing.details.chooseState") },
            ...INDIAN_STATES.map((s) => ({ value: s.gst, label: s.name })),
          ]}
        />
        <Input
          label={t("billing.details.address")}
          required
          value={form.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
        />
        <Input
          label={t("billing.details.email")}
          type="email"
          required
          value={form.billingEmail}
          onChange={(e) => setForm({ ...form, billingEmail: e.target.value })}
        />
      </fieldset>
      {edit && (
        <div>
          <Button type="submit">{t("billing.details.save")}</Button>
        </div>
      )}
    </form>
  );
}

export function BillingDetailsPage() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: [...KEY, "details"],
    queryFn: () => api.get<Details>("/billing/details"),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("billing.details.title")} intro={t("billing.details.intro")} />
      <BillingNav />
      {q.isPending ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        <DetailsForm d={q.data} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- banner

/** Shown on every screen when billing needs attention (restricted, overdue, low wallet). */
export function BillingBanner() {
  const { session } = useSession();
  const orgId = session?.activeOrganization?.id;
  const q = useQuery({
    queryKey: ["billing-status", orgId],
    queryFn: () => api.get<BillingStatus>("/billing/status"),
    enabled: Boolean(orgId),
    staleTime: 60_000,
  });
  if (!q.data) return null;
  return (
    <div className="mb-4 empty:hidden">
      <StatusAlert status={q.data} />
    </div>
  );
}
