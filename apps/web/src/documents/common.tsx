import { useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BrandLoader } from "@eigen/ui";
import type { DeadlineView, DocumentSummary } from "@eigen/shared";
import { Alert, Button, Input, useToast } from "../components/ui/index.ts";
import { Badge, type Tone } from "../crm/ui.tsx";
import { currentLocale } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { useDynamicT, useErrorText } from "../lib/forms.ts";

export const DOCS_KEY = ["documents"] as const;
export const DEADLINES_KEY = ["deadlines"] as const;
export const CHECKS_KEY = ["document-checks"] as const;

/** Translates a value of a document list, e.g. dt("status", "READY"). */
export function useDocT() {
  const dt = useDynamicT();
  return (group: string, value: string | null | undefined) =>
    value ? dt(`documents.enums.${group}.${value}`, value) : "—";
}

/** A field's name ("Possession date"), falling back to its key. */
export function useFieldName() {
  const dt = useDynamicT();
  return (key: string) => dt(`documents.fieldNames.${key}`, key);
}

/** A deadline's title in the person's language (English when there is none). */
export function deadlineTitle(d: Pick<DeadlineView, "title">) {
  return d.title[currentLocale()] ?? d.title.en ?? "—";
}

const STATUS_TONE: Record<string, Tone> = {
  PENDING_SCAN: "slate",
  PROCESSING: "blue",
  READY: "green",
  DUPLICATE: "slate",
  INFECTED: "red",
  FAILED: "red",
  HELD: "amber",
  NEEDS_PASSWORD: "amber",
  NEEDS_BETTER_COPY: "amber",
  WAITING_ALLOWANCE: "amber",
};
export function DocumentStatusBadge({ status }: { status: string }) {
  const dt = useDocT();
  const reading = status === "PENDING_SCAN" || status === "PROCESSING";
  return (
    <Badge tone={STATUS_TONE[status] ?? "slate"}>
      <span className="inline-flex items-center gap-1.5">
        {reading && <BrandLoader variant="inline" size="sm" decorative />}
        {dt("status", status)}
      </span>
    </Badge>
  );
}

const DEADLINE_TONE: Record<string, Tone> = {
  UPCOMING: "blue",
  DUE_SOON: "amber",
  OVERDUE: "red",
  DONE: "green",
  WAIVED: "slate",
  CANCELLED: "slate",
};
export function DeadlineStatusBadge({ status }: { status: string }) {
  const dt = useDocT();
  return <Badge tone={DEADLINE_TONE[status] ?? "slate"}>{dt("deadlineStatus", status)}</Badge>;
}

/** Upload one or more files (drag and drop or choose); the server scans each one first. */
export function UploadBox({
  context = {},
  onDone,
}: {
  context?: { dealId?: string; contactId?: string; bookingId?: string };
  onDone?: (docs: DocumentSummary[]) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  const send = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    const done: DocumentSummary[] = [];
    for (const file of files) {
      const form = new FormData();
      // Fields first: the server reads them before the file.
      for (const [k, v] of Object.entries(context)) if (v) form.append(k, v);
      form.append("file", file);
      try {
        done.push(await api.upload<DocumentSummary>("/documents", form));
      } catch (e) {
        toast.show(`${file.name}: ${errorText(e)}`, "error");
      }
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    if (done.length) {
      toast.show(t("documents.upload.done", { count: done.length }), "success");
      await client.invalidateQueries({ queryKey: DOCS_KEY });
      onDone?.(done);
    }
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void send(Array.from(e.dataTransfer.files));
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={cn(
        "flex flex-col items-start gap-2 rounded-md border-2 border-dashed p-4",
        over ? "border-brand-marigold bg-brand-marigold-soft " : "border-border-control",
      )}
    >
      <label htmlFor={inputId} className="text-sm font-medium">
        {t("documents.upload.label")}
      </label>
      <p className="text-xs text-ink-muted ">{t("documents.upload.hint")}</p>
      <input
        ref={input}
        id={inputId}
        type="file"
        multiple
        disabled={busy}
        accept=".pdf,.jpg,.jpeg,.png,.heic,.tif,.tiff,.docx"
        onChange={(e) => void send(Array.from(e.target.files ?? []))}
        className="text-sm"
      />
      {busy && (
        <div className="flex items-center gap-2">
          <BrandLoader variant="inline" size="sm" label={t("documents.upload.sending")} showLabel />
        </div>
      )}
    </div>
  );
}

interface AskAnswer {
  found: boolean;
  answer: string | null;
  citations: Array<{ documentId: string; fileName: string; page: number; quote: string }>;
}
type AskScope = "DOCUMENT" | "DEAL" | "ALL";
interface AskTurn {
  question: string;
  scope: AskScope;
  answer?: AskAnswer;
  error?: string;
}

/** Document types with their own suggested questions (others use the general ones). */
const SUGGESTION_TYPES = new Set([
  "AGREEMENT_FOR_SALE",
  "SALE_DEED",
  "DEMAND_LETTER",
  "LOAN_SANCTION_LETTER",
  "RENT_AGREEMENT",
]);

/**
 * Ask the documents, as a conversation: earlier questions stay on screen and help read a
 * follow-up ("and the closing date?"). Every answer still comes only from the documents, with
 * the exact quote and page; a quote on this document can be shown on its page (`onQuote`).
 */
export function AskPanel({
  dealId,
  documentId,
  documentDealId,
  docType,
  onQuote,
}: {
  dealId?: string;
  documentId?: string;
  /** On a document page: the deal it belongs to, to offer "all documents of this deal". */
  documentDealId?: string | null;
  docType?: string;
  onQuote?: (c: { documentId: string; page: number; quote: string }) => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [scope, setScope] = useState<AskScope>(documentId ? "DOCUMENT" : dealId ? "DEAL" : "ALL");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const scopes: AskScope[] = documentId
    ? ["DOCUMENT", ...(documentDealId ? (["DEAL"] as const) : []), "ALL"]
    : [];
  const target = (s: AskScope) =>
    s === "DOCUMENT"
      ? { documentId }
      : s === "DEAL"
        ? { dealId: dealId ?? documentDealId ?? undefined }
        : {};
  const kind = docType && SUGGESTION_TYPES.has(docType) ? docType : "GENERAL";
  const dt = useDynamicT();
  const suggestions = [1, 2, 3].map((n) => dt(`documents.ask.suggest.${kind}.q${n}`, ""));

  const ask = async (text: string) => {
    const q = text.trim();
    if (q.length < 3 || busy) return;
    // Earlier answered turns in the same scope (newest last) help read a follow-up.
    const history = turns
      .filter((x) => x.scope === scope && x.answer?.found && x.answer.answer)
      .slice(-6)
      .map((x) => ({ question: x.question, answer: x.answer!.answer! }));
    const at = turns.length;
    setTurns((all) => [...all, { question: q, scope }]);
    setQuestion("");
    setBusy(true);
    try {
      const answer = await api.post<AskAnswer>("/documents/ask", {
        question: q,
        ...target(scope),
        ...(history.length ? { history } : {}),
      });
      setTurns((all) => all.map((x, i) => (i === at ? { ...x, answer } : x)));
    } catch (e) {
      const error = errorText(e);
      setTurns((all) => all.map((x, i) => (i === at ? { ...x, error } : x)));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => end.current?.scrollIntoView({ block: "nearest" }));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {scopes.length > 1 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("documents.ask.scope")}>
          {scopes.map((s) => (
            <Button
              key={s}
              size="sm"
              variant={s === scope ? "primary" : "ghost"}
              aria-pressed={s === scope}
              onClick={() => setScope(s)}
            >
              {t(`documents.ask.scopes.${s}`)}
            </Button>
          ))}
        </div>
      )}
      {turns.length > 0 && (
        <div
          role="log"
          aria-live="polite"
          aria-label={t("documents.ask.conversation")}
          className="flex max-h-[32rem] flex-col gap-3 overflow-auto"
        >
          {turns.map((x, i) => (
            <div key={i} className="flex flex-col gap-2" data-testid="ask-turn">
              <p className="ml-auto max-w-[85%] rounded-md bg-primary px-3 py-2 text-sm text-on-primary">
                {x.question}
              </p>
              <div className="max-w-[95%] rounded-md bg-surface-200 px-3 py-2 text-sm">
                {!x.answer && !x.error && (
                  <p className="text-ink-muted">{t("documents.ask.thinking")}</p>
                )}
                {x.error && <Alert tone="error">{x.error}</Alert>}
                {x.answer &&
                  (x.answer.found ? (
                    <div className="flex flex-col gap-2">
                      <p className="font-medium">{x.answer.answer}</p>
                      <ul className="flex flex-col gap-2">
                        {x.answer.citations.map((c, j) => (
                          <li key={j} className="rounded-md bg-surface-100 p-2">
                            <blockquote className="italic">“{c.quote}”</blockquote>
                            {onQuote && c.documentId === documentId ? (
                              <button
                                type="button"
                                className="text-xs text-brand-marigold underline"
                                onClick={() => onQuote(c)}
                              >
                                {t("documents.ask.showOnPage", { page: c.page })}
                              </button>
                            ) : (
                              <a
                                className="text-xs text-brand-marigold underline "
                                href={`/documents/${c.documentId}?page=${c.page}`}
                              >
                                {t("documents.ask.source", { file: c.fileName, page: c.page })}
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p>{t("documents.ask.notFound")}</p>
                  ))}
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
      )}
      {turns.length === 0 && (
        <div className="flex flex-wrap gap-2" aria-label={t("documents.ask.suggestions")}>
          {suggestions.map((s) => (
            <Button key={s} size="sm" variant="secondary" onClick={() => void ask(s)}>
              {s}
            </Button>
          ))}
        </div>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <Input
          label={t("documents.ask.label")}
          hint={t("documents.ask.hint")}
          value={question}
          maxLength={500}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm" loading={busy} disabled={question.trim().length < 3}>
            {t("documents.ask.submit")}
          </Button>
          {turns.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setTurns([])} disabled={busy}>
              {t("documents.ask.newChat")}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
