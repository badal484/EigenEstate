import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router";
import { API_PREFIX, type DocumentDetail, type ExtractedFieldView } from "@eigen/shared";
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
import { rupeesToPaise, useFmt } from "../../crm/format.ts";
import { Badge, Facts, TextLink, useRun } from "../../crm/ui.tsx";
import {
  AskPanel,
  DOCS_KEY,
  DEADLINES_KEY,
  DocumentStatusBadge,
  useDocT,
  useFieldName,
} from "../../documents/common.tsx";
import { api } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { useErrorText } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

/** The page text with the quote highlighted (the person checks the value against it). */
function PageText({ text, quote }: { text: string; quote?: string }) {
  const at = quote ? text.indexOf(quote) : -1;
  if (!quote || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded bg-warning-soft px-0.5 ">{quote}</mark>
      {text.slice(at + quote.length)}
    </>
  );
}

type DocPage = DocumentDetail["pages"][number];
const squash = (x: string) => x.replace(/\s+/g, " ").trim();

/**
 * The masked page image (black boxes are burned into it) with the selected value's quote
 * highlighted where its text blocks are on the page.
 */
function PageImage({ docId, page, quote }: { docId: string; page: DocPage; quote?: string }) {
  const { t } = useTranslation();
  const q = quote ? squash(quote) : "";
  const hits = q
    ? page.blocks.filter((b) => {
        const text = squash(b.text);
        return b.box && text.length >= 3 && (text.includes(q) || q.includes(text));
      })
    : [];
  // A picture that cannot be loaded (its stored file is gone) says so, instead of a broken image.
  const [failed, setFailed] = useState<number | null>(null);
  if (failed === page.pageNumber) {
    return (
      <p
        role="alert"
        className="rounded-md bg-surface-200 p-3 text-sm"
        data-testid="page-image-missing"
      >
        {t("documents.detail.imageMissing")}
      </p>
    );
  }
  return (
    <div className="relative w-full overflow-hidden rounded-md border border-border ">
      <img
        src={`${API_PREFIX}/documents/${docId}/pages/${page.pageNumber}/image`}
        alt={t("documents.detail.pageImage", { page: page.pageNumber })}
        className="block w-full"
        onError={() => setFailed(page.pageNumber)}
      />
      {hits.map((b, i) => (
        <span
          key={i}
          data-quote-box=""
          aria-hidden="true"
          className="pointer-events-none absolute rounded-sm bg-warning-soft/70 ring-2 ring-warning"
          style={{
            left: `${b.box!.x1 * 100}%`,
            top: `${b.box!.y1 * 100}%`,
            width: `${(b.box!.x2 - b.box!.x1) * 100}%`,
            height: `${(b.box!.y2 - b.box!.y1) * 100}%`,
          }}
        />
      ))}
    </div>
  );
}

/** Turns what the person typed into the value the API expects for this kind of field. */
function editedValue(f: ExtractedFieldView, raw: string): unknown {
  switch (f.valueType) {
    case "MONEY":
      return rupeesToPaise(raw);
    case "PERCENT":
      return Math.round(Number(raw) * 100);
    case "MONTHS":
    case "DAYS":
    case "NUMBER":
      return Number.parseInt(raw, 10);
    default:
      return raw;
  }
}

const FIELD_TONE = { PROPOSED: "amber", CONFIRMED: "green", EDITED: "blue", REJECTED: "slate" };

function FieldRow({
  f,
  selected,
  onSelect,
  canReview,
  invalidate,
}: {
  f: ExtractedFieldView;
  selected: boolean;
  onSelect: () => void;
  canReview: boolean;
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const dt = useDocT();
  const fieldName = useFieldName();
  const run = useRun();
  const [mode, setMode] = useState<"none" | "edit" | "reject">("none");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const review = (body: Record<string, unknown>) =>
    run(
      () => api.post(`/documents/fields/${f.id}/review`, body),
      t("documents.review.saved"),
      invalidate,
    ).then((ok) => ok && setMode("none"));
  const open = f.status === "PROPOSED" && canReview;
  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-md border p-3",
        selected ? "border-brand-marigold" : "border-border ",
      )}
    >
      <button type="button" onClick={onSelect} className="flex flex-col items-start text-left">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{fieldName(f.key)}</span>
          <Badge tone={(FIELD_TONE as Record<string, "amber">)[f.status] ?? "slate"}>
            {dt("fieldStatus", f.status)}
          </Badge>
          {f.confidence < 70 && <Badge tone="red">{t("documents.review.lowConfidence")}</Badge>}
          {f.flags.includes("CONFLICT") && (
            <Badge tone="red">{t("documents.review.conflict")}</Badge>
          )}
        </span>
        <span className="text-lg">{f.displayValue}</span>
        <span className="text-xs text-ink-muted ">
          {t("documents.review.quoteOnPage", { page: f.page })} “{f.quote}”
        </span>
        {f.note && (
          <span className="text-xs">{t("documents.review.noteWas", { note: f.note })}</span>
        )}
      </button>
      {open && mode === "none" && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void review({ action: "ACCEPT" })}>
            {t("documents.review.accept")}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setMode("edit")}>
            {t("documents.review.edit")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("reject")}>
            {t("documents.review.reject")}
          </Button>
        </div>
      )}
      {open && mode !== "none" && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void review(
              mode === "edit"
                ? { action: "EDIT", value: editedValue(f, value), note: note || undefined }
                : { action: "REJECT", note: note || undefined },
            );
          }}
        >
          {mode === "edit" && (
            <Input
              label={t("documents.review.newValue")}
              type={f.valueType === "DATE" ? "date" : "text"}
              hint={
                f.valueType === "MONEY"
                  ? t("documents.review.rupeesHint")
                  : f.valueType === "PERCENT"
                    ? t("documents.review.percentHint")
                    : undefined
              }
              value={value}
              onChange={(e) => setValue(e.target.value)}
              required
            />
          )}
          <Input
            label={t("documents.review.note")}
            hint={mode === "edit" ? t("documents.review.noteHint") : undefined}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2">
            <Button size="sm" type="submit">
              {mode === "edit" ? t("documents.review.saveEdit") : t("documents.review.reject")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setMode("none")}>
              {t("common.cancel")}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

function NeedsAction({ d, invalidate }: { d: DocumentDetail; invalidate: readonly unknown[] }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const run = useRun();
  const [password, setPassword] = useState("");
  if (d.status === "NEEDS_PASSWORD" && can("documents.upload"))
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => api.post(`/documents/${d.id}/password`, { password }),
            t("documents.detail.opened"),
            [invalidate],
          ).then(() => setPassword(""));
        }}
      >
        <Alert tone="warning">{t("documents.detail.needsPassword")}</Alert>
        <Input
          label={t("documents.detail.password")}
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={t("documents.detail.passwordHint")}
        />
        <div>
          <Button size="sm" type="submit" disabled={!password}>
            {t("documents.detail.open")}
          </Button>
        </div>
      </form>
    );
  if (d.status === "NEEDS_BETTER_COPY")
    return (
      <div className="flex flex-col gap-2">
        <Alert tone="warning">{t("documents.detail.needsBetterCopy")}</Alert>
        {can("documents.review") && (
          <div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                void run(
                  () => api.post(`/documents/${d.id}/read-anyway`),
                  t("documents.detail.readingAnyway"),
                  [invalidate],
                )
              }
            >
              {t("documents.detail.readAnyway")}
            </Button>
          </div>
        )}
      </div>
    );
  const text: Record<string, string> = {
    INFECTED: t("documents.detail.infected"),
    HELD: t("documents.detail.held"),
    WAITING_ALLOWANCE: t("documents.detail.waitingAllowance"),
    FAILED: t("documents.detail.failed"),
    PENDING_SCAN: t("documents.detail.pendingScan"),
    PROCESSING: t("documents.detail.processing"),
    DUPLICATE: t("documents.detail.duplicate"),
  };
  return text[d.status] ? (
    <Alert tone={["INFECTED", "FAILED"].includes(d.status) ? "error" : "info"}>
      {text[d.status]}
    </Alert>
  ) : null;
}

function LinkForm({ d, invalidate }: { d: DocumentDetail; invalidate: readonly unknown[] }) {
  const { t } = useTranslation();
  const dt = useDocT();
  const run = useRun();
  const suggestions = (Array.isArray(d.linkSuggestions) ? d.linkSuggestions : []) as Array<{
    dealId: string;
    reasons: string[];
  }>;
  const [type, setType] = useState(d.type);
  const types = [
    "BOOKING_FORM",
    "ALLOTMENT_LETTER",
    "AGREEMENT_FOR_SALE",
    "ADDENDUM",
    "DEMAND_LETTER",
    "PAYMENT_RECEIPT",
    "LOAN_SANCTION_LETTER",
    "TDS_CHALLAN",
    "TDS_CERTIFICATE",
    "SALE_DEED",
    "RERA_CERTIFICATE",
    "OCCUPANCY_CERTIFICATE",
    "COMPLETION_CERTIFICATE",
    "ENCUMBRANCE_CERTIFICATE",
    "TITLE_DEED",
    "KHATA_OR_PROPERTY_CARD",
    "PROPERTY_TAX_RECEIPT",
    "RENT_AGREEMENT",
    "CHANNEL_PARTNER_AGREEMENT",
    "BROKERAGE_MANDATE",
    "BROCHURE_OR_PRICE_SHEET",
    "ID_DOCUMENT",
    "OTHER",
  ];
  const patch = (body: Record<string, unknown>) =>
    run(() => api.patch(`/documents/${d.id}`, body), t("documents.detail.linkSaved"), [invalidate]);
  return (
    <div className="flex flex-col gap-3">
      {!d.dealId && suggestions.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{t("documents.detail.suggestions")}</p>
          {suggestions.slice(0, 3).map((s) => (
            <div key={s.dealId} className="flex flex-wrap items-center gap-2 text-sm">
              <TextLink to={`/deals/${s.dealId}`}>{t("documents.list.openDeal")}</TextLink>
              <span className="text-xs text-ink-muted ">
                {s.reasons.map((r) => dt("linkReason", r)).join(", ")}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void patch({ dealId: s.dealId })}
              >
                {t("documents.detail.linkThis")}
              </Button>
            </div>
          ))}
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void patch({ type });
        }}
      >
        <Select
          label={t("documents.detail.type")}
          value={type}
          onChange={(e) => setType(e.target.value as typeof type)}
          options={types.map((v) => ({ value: v, label: dt("type", v) }))}
        />
        <Button size="sm" type="submit" variant="secondary" disabled={type === d.type}>
          {t("documents.detail.changeType")}
        </Button>
      </form>
    </div>
  );
}

export function DocumentDetailPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const dt = useDocT();
  const errorText = useErrorText();
  const key = [...DOCS_KEY, id] as const;
  const doc = useQuery({
    queryKey: key,
    queryFn: () => api.get<DocumentDetail>(`/documents/${id}`),
    refetchInterval: (q) =>
      q.state.data && ["PENDING_SCAN", "PROCESSING"].includes(q.state.data.status) ? 3000 : false,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<number>(Number(params.get("page")) || 1);
  // A quote from an Ask answer, shown highlighted on its page.
  const [askQuote, setAskQuote] = useState<{ page: number; quote: string } | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const fields = doc.data?.fields ?? [];
  // Conflicts first, then the least certain, then the rest.
  const ordered = [...fields].sort(
    (a, b) =>
      Number(b.status === "PROPOSED") - Number(a.status === "PROPOSED") ||
      Number(b.flags.includes("CONFLICT")) - Number(a.flags.includes("CONFLICT")) ||
      a.confidence - b.confidence,
  );
  const current: { page: number; quote: string } | undefined =
    fields.find((f) => f.id === selected) ?? askQuote ?? undefined;

  // Keyboard: J and K move between values, A accepts the selected one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || e.metaKey || e.ctrlKey) return;
      const i = ordered.findIndex((f) => f.id === selected);
      const pick = (f?: ExtractedFieldView) => {
        if (!f) return;
        setSelected(f.id);
        setPage(f.page);
      };
      if (e.key === "j") pick(ordered[Math.min(i + 1, ordered.length - 1)]);
      if (e.key === "k") pick(ordered[Math.max(i - 1, 0)]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ordered, selected]);

  if (doc.isPending) return <Spinner />;
  if (doc.isError) return <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />;
  const d = doc.data;
  const shown = d.pages.find((p) => p.pageNumber === page) ?? d.pages[0];
  const download = async () => {
    setLinkError(null);
    try {
      const { url } = await api.post<{ url: string }>(`/documents/${d.id}/download-link`);
      window.location.assign(url);
    } catch (e) {
      setLinkError(errorText(e));
    }
  };
  const openOriginal = async () => {
    setLinkError(null);
    try {
      const blob = await api.download(`/documents/${d.id}/original`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = d.fileName;
      a.click();
      URL.revokeObjectURL(url);
      void doc.refetch();
    } catch (e) {
      setLinkError(errorText(e));
    }
  };
  const facts: Array<[string, ReactNode]> = [
    [t("documents.detail.type"), dt("type", d.type)],
    [t("documents.list.status"), <DocumentStatusBadge key="s" status={d.status} />],
    [t("documents.detail.source"), dt("source", d.source)],
    [t("documents.detail.languages"), d.languages.join(", ") || "—"],
    [t("documents.list.received"), fmt.dateTime(d.createdAt)],
    [
      t("documents.list.linked"),
      d.dealId ? (
        <TextLink key="l" to={`/deals/${d.dealId}`}>
          {t("documents.list.openDeal")}
        </TextLink>
      ) : (
        t("documents.list.unassigned")
      ),
    ],
  ];
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title={d.fileName}
        intro={dt("type", d.type)}
        actions={
          d.status === "READY" || d.originalViewable ? (
            <div className="flex flex-wrap gap-2">
              {d.status === "READY" && (
                <Button variant="secondary" onClick={() => void download()}>
                  {t("documents.detail.download")}
                </Button>
              )}
              {d.originalViewable && (
                <Button
                  variant="ghost"
                  title={t("documents.detail.originalNotice")}
                  onClick={() => void openOriginal()}
                >
                  {t("documents.detail.openOriginal")}
                </Button>
              )}
            </div>
          ) : undefined
        }
      />
      {d.originalViewable && (
        <p className="text-xs text-ink-muted ">{t("documents.detail.originalNotice")}</p>
      )}
      {linkError && <Alert tone="error">{linkError}</Alert>}
      <NeedsAction d={d} invalidate={key} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <Card title={t("documents.detail.pages")}>
            {d.pages.length === 0 ? (
              <p className="text-sm">{t("documents.detail.noPages")}</p>
            ) : (
              <div className="flex flex-col gap-3">
                <div
                  className="flex flex-wrap gap-1"
                  role="group"
                  aria-label={t("documents.detail.pages")}
                >
                  {d.pages.map((p) => (
                    <Button
                      key={p.pageNumber}
                      size="sm"
                      variant={p.pageNumber === shown?.pageNumber ? "primary" : "ghost"}
                      aria-pressed={p.pageNumber === shown?.pageNumber}
                      className="min-w-control-md md:min-w-0"
                      onClick={() => setPage(p.pageNumber)}
                    >
                      {fmt.number(p.pageNumber)}
                    </Button>
                  ))}
                </div>
                {shown?.hasImage && (
                  <>
                    <PageImage
                      docId={d.id}
                      page={shown}
                      quote={current?.page === shown.pageNumber ? current.quote : undefined}
                    />
                    <p className="text-xs text-ink-muted ">{t("documents.detail.imageNotice")}</p>
                    <h3 className="text-sm font-medium">{t("documents.detail.showText")}</h3>
                  </>
                )}
                <p className="text-xs text-ink-muted ">{t("documents.detail.maskedNotice")}</p>
                <pre className="max-h-[32rem] overflow-auto rounded-md bg-surface-200 p-3 text-sm whitespace-pre-wrap ">
                  <PageText
                    text={shown?.text ?? ""}
                    quote={current?.page === shown?.pageNumber ? current?.quote : undefined}
                  />
                </pre>
              </div>
            )}
          </Card>
          <Card title={t("documents.detail.details")}>
            <Facts items={facts} />
            {can("documents.review") && (
              <div className="mt-4">
                <LinkForm d={d} invalidate={key} />
              </div>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card title={t("documents.review.title")}>
            <p className="mb-3 text-sm text-ink-muted ">{t("documents.review.intro")}</p>
            {ordered.length === 0 ? (
              <p className="text-sm">{t("documents.review.none")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {ordered.map((f) => (
                  <FieldRow
                    key={f.id}
                    f={f}
                    selected={f.id === selected}
                    onSelect={() => {
                      setSelected(f.id);
                      setPage(f.page);
                    }}
                    canReview={can("documents.review")}
                    invalidate={[key, DEADLINES_KEY]}
                  />
                ))}
              </ul>
            )}
          </Card>
          {d.status === "READY" && (
            <Card title={t("documents.ask.title")}>
              <AskPanel
                documentId={d.id}
                documentDealId={d.dealId}
                docType={d.type}
                onQuote={(c) => {
                  setSelected(null);
                  setAskQuote({ page: c.page, quote: c.quote });
                  setPage(c.page);
                }}
              />
            </Card>
          )}
          <Card title={t("documents.detail.history")}>
            <ul className="flex flex-col gap-1 text-sm">
              {d.activity.map((a, i) => (
                <li key={i}>
                  <span className="text-ink-muted ">{fmt.dateTime(a.createdAt)}</span>{" "}
                  {dt("activity", a.action)}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
