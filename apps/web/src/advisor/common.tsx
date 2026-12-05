import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { AdvisorMessageView } from "@eigen/shared";
import { Alert, Button } from "../components/ui/index.ts";
import { useEnumT, useFmt } from "../crm/format.ts";
import { Badge, TextArea, type Tone } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { useAction } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";
import { MessageText } from "../notify/common.tsx";

export const ADVISOR_KEY = ["advisor"] as const;

const STATUS_TONE: Record<string, Tone> = {
  SENT: "green",
  APPROVED: "green",
  DRAFT: "amber",
  REJECTED: "slate",
  NOT_SENT: "red",
};

export function GroundingBadge({ value }: { value: string }) {
  const enumT = useEnumT();
  const tone: Tone =
    value === "FAILED"
      ? "red"
      : value === "PASSED_ON_RETRY"
        ? "amber"
        : value === "PASSED"
          ? "green"
          : "slate";
  return <Badge tone={tone}>{enumT("grounding", value)}</Badge>;
}

/** One step of a turn: which tools ran, whether they worked and how long they took. */
export function ToolCalls({
  calls,
}: {
  calls: Array<{ name: string; ok: boolean; ms: number; errorCode: string | null }>;
}) {
  const { t } = useTranslation();
  if (!calls.length)
    return <span className="text-xs text-slate-500">{t("advisor.turn.noTools")}</span>;
  return (
    <ul className="flex flex-wrap gap-1" aria-label={t("advisor.turn.tools")}>
      {calls.map((c, i) => (
        <li key={`${c.name}-${i}`}>
          <Badge tone={c.ok ? "blue" : "red"}>
            <code>{c.name}</code> · {t("advisor.turn.ms", { ms: c.ms })}
            {c.errorCode ? ` · ${c.errorCode}` : ""}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/**
 * A transcript message. AI drafts can be approved (optionally edited) or rejected by people
 * with advisor.review; AI replies get thumbs up/down and can become a FAQ.
 */
export function AdvisorMessage({
  message,
  invalidate,
}: {
  message: AdvisorMessageView;
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const { can } = useSession();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(message.text);
  const [faq, setFaq] = useState(false);
  const [question, setQuestion] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(message.feedbackNote ?? "");
  const refresh = async () => {
    await Promise.all(invalidate.map((k) => client.invalidateQueries({ queryKey: k })));
  };
  const decide = useAction(async (decision: "APPROVE" | "REJECT") => {
    await api.post(`/advisor/messages/${message.id}/decision`, {
      decision,
      ...(decision === "APPROVE" && text !== message.text ? { text } : {}),
    });
    setEditing(false);
    await refresh();
  });
  const feedback = useAction(async (value: "UP" | "DOWN", withNote?: string) => {
    await api.post(`/advisor/messages/${message.id}/feedback`, {
      feedback: value,
      ...(withNote?.trim() ? { note: withNote.trim() } : {}),
    });
    setNoteOpen(value === "DOWN" && withNote === undefined);
    await refresh();
  });
  const makeFaq = useAction(async () => {
    await api.post(`/advisor/messages/${message.id}/faq`, { question, answer: message.text });
    setFaq(false);
  });
  const customer = message.role === "CUSTOMER";
  return (
    <li
      className={cn(
        "flex max-w-[90%] flex-col gap-1 rounded-lg px-3 py-2",
        customer
          ? "self-start bg-white shadow-sm dark:bg-slate-800"
          : message.role === "HUMAN"
            ? "self-end bg-emerald-50 dark:bg-emerald-900/30"
            : "self-end bg-brand-50 dark:bg-brand-800/30",
      )}
      data-testid={`advisor-message-${message.role.toLowerCase()}`}
    >
      <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className="font-medium">{enumT("advisorRole", message.role)}</span>
        {fmt.dateTime(message.createdAt)}
        {message.role === "ADVISOR" && (
          <Badge tone={STATUS_TONE[message.status] ?? "slate"}>
            {enumT("advisorMessageStatus", message.status)}
          </Badge>
        )}
      </span>
      {editing ? (
        <TextArea
          label={t("advisor.drafts.edit")}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        <MessageText>{message.text}</MessageText>
      )}
      {message.media && (
        <span className="text-xs">
          {message.media.url ? (
            <a
              className="font-medium underline"
              href={message.media.url}
              target="_blank"
              rel="noreferrer"
            >
              {message.media.name}
            </a>
          ) : (
            message.media.name
          )}
        </span>
      )}
      {(decide.error || feedback.error || makeFaq.error) && (
        <Alert tone="error">{decide.error ?? feedback.error ?? makeFaq.error}</Alert>
      )}
      {message.status === "DRAFT" && can("advisor.review") && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={decide.busy} onClick={() => void decide.run("APPROVE")}>
            {editing ? t("advisor.drafts.sendEdited") : t("advisor.drafts.approve")}
          </Button>
          {!editing && (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              {t("advisor.drafts.editButton")}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void decide.run("REJECT")}>
            {t("advisor.drafts.reject")}
          </Button>
        </div>
      )}
      {message.role === "ADVISOR" && message.status !== "DRAFT" && can("advisor.review") && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            aria-pressed={message.feedback === "UP"}
            aria-label={t("advisor.feedback.up")}
            className="rounded border px-2 py-0.5 aria-pressed:bg-emerald-100 dark:aria-pressed:bg-emerald-900"
            onClick={() => void feedback.run("UP")}
          >
            👍
          </button>
          <button
            type="button"
            aria-pressed={message.feedback === "DOWN"}
            aria-label={t("advisor.feedback.down")}
            className="rounded border px-2 py-0.5 aria-pressed:bg-red-100 dark:aria-pressed:bg-red-900"
            onClick={() => void feedback.run("DOWN")}
          >
            👎
          </button>
          {can("advisor.knowledge.manage") && (
            <button type="button" className="underline" onClick={() => setFaq((f) => !f)}>
              {t("advisor.feedback.makeFaq")}
            </button>
          )}
        </div>
      )}
      {message.feedbackNote && !noteOpen && (
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {t("advisor.feedback.noteShown", { note: message.feedbackNote })}
        </p>
      )}
      {noteOpen && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void feedback.run("DOWN", note);
          }}
        >
          <TextArea
            label={t("advisor.feedback.note")}
            hint={t("advisor.feedback.noteHint")}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div>
            <Button type="submit" size="sm" variant="secondary" loading={feedback.busy}>
              {t("advisor.feedback.saveNote")}
            </Button>
          </div>
        </form>
      )}
      {faq && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void makeFaq.run();
          }}
        >
          <TextArea
            label={t("advisor.feedback.faqQuestion")}
            required
            minLength={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <div>
            <Button type="submit" size="sm" loading={makeFaq.busy}>
              {t("advisor.feedback.saveFaq")}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

/** "₹12.34" style for small AI costs (paise). */
export function useCost() {
  const fmt = useFmt();
  return (minor: string | null | undefined) => fmt.money(minor);
}

export const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export const minuteToTime = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const timeToMinute = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
