import { useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
  return <Badge tone={STATUS_TONE[status] ?? "slate"}>{dt("status", status)}</Badge>;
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
        over ? "border-brand-600 bg-brand-50 dark:bg-brand-800/20" : "border-slate-300",
      )}
    >
      <label htmlFor={inputId} className="text-sm font-medium">
        {t("documents.upload.label")}
      </label>
      <p className="text-xs text-slate-600 dark:text-slate-400">{t("documents.upload.hint")}</p>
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
      {busy && <p className="text-sm">{t("documents.upload.sending")}</p>}
    </div>
  );
}

interface AskAnswer {
  found: boolean;
  answer: string | null;
  citations: Array<{ documentId: string; fileName: string; page: number; quote: string }>;
}

/** Ask a question; the answer comes only from the documents, with quotes and pages. */
export function AskPanel({ dealId, documentId }: { dealId?: string; documentId?: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      setAnswer(await api.post<AskAnswer>("/documents/ask", { question, dealId, documentId }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void ask();
      }}
    >
      <Input
        label={t("documents.ask.label")}
        hint={t("documents.ask.hint")}
        value={question}
        maxLength={500}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <div>
        <Button type="submit" size="sm" loading={busy} disabled={question.trim().length < 3}>
          {t("documents.ask.submit")}
        </Button>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {answer &&
        (answer.found ? (
          <div className="flex flex-col gap-2" aria-live="polite">
            <p className="font-medium">{answer.answer}</p>
            <ul className="flex flex-col gap-2">
              {answer.citations.map((c, i) => (
                <li key={i} className="rounded-md bg-slate-50 p-2 text-sm dark:bg-slate-900">
                  <blockquote className="italic">“{c.quote}”</blockquote>
                  <a
                    className="text-xs text-brand-700 underline dark:text-brand-100"
                    href={`/documents/${c.documentId}?page=${c.page}`}
                  >
                    {t("documents.ask.source", { file: c.fileName, page: c.page })}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <Alert>{t("documents.ask.notFound")}</Alert>
        ))}
    </form>
  );
}
