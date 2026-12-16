import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CHECKLIST_REQUEST_NAMES, type CommissionCalculation } from "@eigen/shared";
import { Alert, Button, Card, Input, Spinner, useToast } from "../components/ui/index.ts";
import { rupeesToPaise, useFmt } from "../crm/format.ts";
import { Badge, Disclosure, Facts, useRun } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import { useErrorText } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";
import { DocumentTable, useDocumentList } from "../pages/documents/DocumentsPage.tsx";
import { AskPanel, UploadBox, useDocT } from "./common.tsx";
import {
  CheckList,
  DeadlineTable,
  ManualDeadlineForm,
  useChecks,
  useDeadlines,
} from "./deadlines.tsx";

interface Checklist {
  id: string;
  kind: string;
  items: Array<{
    key: string;
    status: string;
    optional: boolean;
    documentIds: string[];
    expiresOn: string | null;
  }>;
}

interface Brokerage {
  id: string;
  termsSource: string;
  termsNote: string | null;
  expectedMinor: string;
  receivedMinor: string;
  calculation: CommissionCalculation | null;
  status: string;
  invoiceReference: string | null;
  invoicedOn: string | null;
}

const ITEM_TONE = {
  FOUND: "green",
  MISSING: "amber",
  EXPIRED: "red",
  INCONSISTENT: "red",
} as const;

/** Asks the customer for a missing document (through the hub; consent and language apply). */
function RequestButton({
  dealId,
  checklistId,
  itemKey,
}: {
  dealId: string;
  checklistId: string;
  itemKey: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ status: string; reasons: Array<{ reason: string }> }>(
        `/deals/${dealId}/checklists/${checklistId}/items/${itemKey}/request`,
        { idempotencyKey: crypto.randomUUID() },
      );
      if (r.status === "BLOCKED")
        toast.show(
          t("documents.checklists.requestBlocked", {
            reasons: r.reasons.map((x) => x.reason).join(", "),
          }),
          "error",
        );
      else if (r.status === "SKIPPED") toast.show(t("documents.checklists.requestSkipped"), "info");
      else toast.show(t("documents.checklists.requestSent"), "success");
    } catch (e) {
      toast.show(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void ask()}>
      {t("documents.checklists.request")}
    </Button>
  );
}

function Checklists({ dealId }: { dealId: string }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const dt = useDocT();
  const fmt = useFmt();
  const lists = useQuery({
    queryKey: ["documents", "checklists", dealId],
    queryFn: () => api.get<{ items: Checklist[] }>(`/deals/${dealId}/checklists`),
  });
  if (lists.isPending) return <Spinner />;
  if (lists.isError || !lists.data.items.length)
    return <p className="text-sm">{t("documents.checklists.none")}</p>;
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="warning">{t("documents.dueDiligence.notice")}</Alert>
      {lists.data.items.map((l) => (
        <div key={l.id} className="flex flex-col gap-2">
          <p className="font-medium">{dt("checklist", l.kind)}</p>
          <ul className="flex flex-col gap-1 text-sm">
            {l.items.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center gap-2">
                <Badge tone={ITEM_TONE[i.status as keyof typeof ITEM_TONE] ?? "slate"}>
                  {dt("itemStatus", i.status)}
                </Badge>
                <span>{dt("checklistItem", i.key)}</span>
                {i.optional && (
                  <span className="text-xs text-ink-muted ">
                    {t("documents.checklists.optional")}
                  </span>
                )}
                {i.expiresOn && (
                  <span className="text-xs">
                    {t("documents.checklists.expires", { date: fmt.date(i.expiresOn) })}
                  </span>
                )}
                {(i.status === "MISSING" || i.status === "EXPIRED") &&
                  i.key in CHECKLIST_REQUEST_NAMES &&
                  can("messages.send") && (
                    <RequestButton dealId={dealId} checklistId={l.id} itemKey={i.key} />
                  )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function BrokeragePanel({ dealId }: { dealId: string }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const dt = useDocT();
  const run = useRun();
  const key = ["documents", "brokerage", dealId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ item: Brokerage | null }>(`/deals/${dealId}/brokerage`),
  });
  const [rate, setRate] = useState("");
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [on, setOn] = useState("");
  const [received, setReceived] = useState("");
  if (q.isPending) return <Spinner />;
  const b = q.data?.item ?? null;
  const manage = can("brokerage.manage");
  return (
    <div className="flex flex-col gap-4">
      {b ? (
        <>
          <Facts
            items={[
              [t("documents.brokerage.status"), dt("brokerageStatus", b.status)],
              [t("documents.brokerage.expected"), fmt.money(b.expectedMinor)],
              [t("documents.brokerage.received"), fmt.money(b.receivedMinor)],
              [t("documents.brokerage.terms"), dt("termsSource", b.termsSource)],
              [t("documents.brokerage.invoice"), b.invoiceReference ?? "—"],
            ]}
          />
          {b.calculation && (
            <div className="flex flex-col gap-1 text-sm">
              <p className="font-medium">{t("documents.brokerage.calculation")}</p>
              {b.calculation.steps.map((s, i) => (
                <p key={i}>
                  {t("documents.brokerage.step", {
                    base: fmt.money(s.baseMinor),
                    rate: (s.rateBps / 100).toString(),
                    amount: fmt.money(s.amountMinor),
                  })}
                </p>
              ))}
              <p className="text-ink-muted ">
                {t("documents.brokerage.estimates", {
                  gst: fmt.money(b.calculation.gstEstimateMinor),
                  tds: fmt.money(b.calculation.tdsEstimateMinor),
                })}
              </p>
            </div>
          )}
          {b.termsNote && <p className="text-sm">{b.termsNote}</p>}
        </>
      ) : (
        <p className="text-sm">{t("documents.brokerage.none")}</p>
      )}
      {manage && (
        <Disclosure label={t("documents.brokerage.setByHand")}>
          {(close) => (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () =>
                    api.put(`/deals/${dealId}/brokerage`, {
                      terms: { rateBps: Math.round(Number(rate) * 100) },
                      note,
                    }),
                  t("documents.brokerage.saved"),
                  [key],
                ).then((ok) => ok && close());
              }}
            >
              <Input
                label={t("documents.brokerage.rate")}
                inputMode="decimal"
                value={rate}
                required
                onChange={(e) => setRate(e.target.value)}
              />
              <Input
                label={t("documents.brokerage.note")}
                hint={t("documents.brokerage.noteHint")}
                value={note}
                minLength={3}
                required
                onChange={(e) => setNote(e.target.value)}
              />
              <div>
                <Button size="sm" type="submit">
                  {t("documents.brokerage.save")}
                </Button>
              </div>
            </form>
          )}
        </Disclosure>
      )}
      {manage && b && b.status === "INVOICEABLE" && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              () => api.post(`/brokerage/${b.id}/update`, { action: "INVOICED", reference, on }),
              t("documents.brokerage.saved"),
              [key],
            );
          }}
        >
          <Input
            label={t("documents.brokerage.invoice")}
            value={reference}
            required
            onChange={(e) => setReference(e.target.value)}
          />
          <Input
            label={t("documents.brokerage.invoicedOn")}
            type="date"
            value={on}
            required
            onChange={(e) => setOn(e.target.value)}
          />
          <Button size="sm" type="submit">
            {t("documents.brokerage.markInvoiced")}
          </Button>
        </form>
      )}
      {manage && b && ["INVOICED", "PART_PAID"].includes(b.status) && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const amountMinor = rupeesToPaise(received);
            if (!amountMinor) return;
            void run(
              () => api.post(`/brokerage/${b.id}/update`, { action: "RECEIVED", amountMinor }),
              t("documents.brokerage.saved"),
              [key],
            );
          }}
        >
          <Input
            label={t("documents.brokerage.receivedRupees")}
            inputMode="decimal"
            value={received}
            required
            onChange={(e) => setReceived(e.target.value)}
          />
          <Button size="sm" type="submit">
            {t("documents.brokerage.recordReceived")}
          </Button>
        </form>
      )}
    </div>
  );
}

function EvidencePackButton({ dealId }: { dealId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = await api.download(`/deals/${dealId}/evidence-pack`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `evidence-${dealId.slice(0, 8)}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-ink-muted ">{t("documents.evidence.intro")}</p>
      <div>
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          brandLoader
          onClick={() => void download()}
        >
          {t("documents.evidence.download")}
        </Button>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
    </div>
  );
}

/** The deal's documents: files, checklist, deadlines, checks, brokerage, evidence pack, Ask. */
export function DealDocuments({ dealId }: { dealId: string }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const docs = useDocumentList("ALL", { dealId });
  const deadlines = useDeadlines({ dealId, status: "ALL" });
  const checks = useChecks(dealId);
  return (
    <>
      <Card title={t("documents.deal.title")}>
        <div className="flex flex-col gap-4">
          {can("documents.upload") && <UploadBox context={{ dealId }} />}
          {docs.data ? (
            <DocumentTable rows={docs.data.items} caption={t("documents.deal.title")} />
          ) : (
            <Spinner />
          )}
        </div>
      </Card>
      <Card title={t("documents.checklists.title")}>
        <Checklists dealId={dealId} />
      </Card>
      <Card title={t("documents.deadlines.title")}>
        <div className="flex flex-col gap-4">
          {deadlines.data ? (
            <DeadlineTable rows={deadlines.data.items} showDeal={false} />
          ) : (
            <Spinner />
          )}
          {can("deadlines.manage") && (
            <Disclosure label={t("documents.deadlines.add")}>
              {(close) => <ManualDeadlineForm dealId={dealId} onDone={close} />}
            </Disclosure>
          )}
        </div>
      </Card>
      <Card title={t("documents.checks.title")}>
        {checks.data ? <CheckList rows={checks.data.items} /> : <Spinner />}
      </Card>
      {can("brokerage.view") && (
        <Card title={t("documents.brokerage.title")}>
          <BrokeragePanel dealId={dealId} />
        </Card>
      )}
      {can("documents.review") && (
        <Card title={t("documents.evidence.title")}>
          <EvidencePackButton dealId={dealId} />
        </Card>
      )}
      <Card title={t("documents.ask.title")}>
        <AskPanel dealId={dealId} />
      </Card>
    </>
  );
}
