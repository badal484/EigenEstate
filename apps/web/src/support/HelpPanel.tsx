import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { HelpCircle } from "lucide-react";
import { formatDateTime } from "@eigen/shared";
import { Alert, Button, Input, Spinner } from "../components/ui/index.ts";
import { TextArea } from "../crm/ui.tsx";
import { currentLocale } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import {
  type AssistantReply,
  type HelpArticle,
  type TicketDetail,
  useHelpSearch,
  usePresence,
} from "./api.ts";

type Turn = { question: string; reply?: AssistantReply; error?: boolean };

function ArticleView({ slug, onBack }: { slug: string; onBack: () => void }) {
  const { t } = useTranslation();
  const [voted, setVoted] = useState(false);
  const q = useQuery({
    queryKey: ["help", "article", slug],
    queryFn: () => api.get<HelpArticle>(`/help/articles/${slug}`),
  });
  const vote = useMutation({
    mutationFn: (helpful: boolean) =>
      api.post(`/help/articles/${q.data!.id}/feedback`, { helpful }),
    onSuccess: () => setVoted(true),
  });
  return (
    <div className="flex flex-col gap-3">
      <Button variant="ghost" size="sm" onClick={onBack} className="self-start">
        {t("support.help.back")}
      </Button>
      {q.isPending ? (
        <Spinner />
      ) : q.data ? (
        <article className="flex flex-col gap-2">
          <h3 className="text-lg font-semibold">{q.data.title}</h3>
          <div className="text-sm whitespace-pre-wrap">{q.data.bodyMd}</div>
          {q.data.lastReviewedOn && (
            <p className="text-xs text-ink-muted">
              {t("support.help.reviewed", { date: q.data.lastReviewedOn })}
            </p>
          )}
          {voted ? (
            <p className="text-sm text-ink-muted">{t("support.help.thanks")}</p>
          ) : (
            <div className="flex items-center gap-2 text-sm">
              <span>{t("support.help.helpful")}</span>
              <Button size="sm" variant="secondary" onClick={() => vote.mutate(true)}>
                {t("common.yes")}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => vote.mutate(false)}>
                {t("common.no")}
              </Button>
            </div>
          )}
        </article>
      ) : null}
    </div>
  );
}

function Assistant() {
  const { t } = useTranslation();
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [ticket, setTicket] = useState<number | null>(null);
  const ask = useMutation({
    mutationFn: (message: string) =>
      api.post<AssistantReply>("/support/assistant", { sessionId, message }),
    onSuccess: (reply) => {
      setSessionId(reply.sessionId);
      setTurns((all) => all.map((x, i) => (i === all.length - 1 ? { ...x, reply } : x)));
    },
    onError: () =>
      setTurns((all) => all.map((x, i) => (i === all.length - 1 ? { ...x, error: true } : x))),
  });
  const open = useMutation({
    mutationFn: () =>
      api.post<TicketDetail>("/support/tickets", {
        subject: turns[0]?.question.slice(0, 200) ?? "",
        body: turns.map((x) => x.question).join("\n\n"),
        assistantSessionId: sessionId,
      }),
    onSuccess: (d) => setTicket(d.number),
  });
  const last = turns[turns.length - 1];
  return (
    <section aria-label={t("support.assistant.title")} className="flex flex-col gap-3">
      <h3 className="font-semibold">{t("support.assistant.title")}</h3>
      <p className="text-xs text-ink-muted">{t("support.assistant.aiLabel")}</p>
      <ol className="flex flex-col gap-2" aria-live="polite">
        {turns.map((x, i) => (
          <li key={i} className="flex flex-col gap-1 text-sm">
            <p className="self-end rounded-md bg-brand-marigold-soft px-3 py-2 ">{x.question}</p>
            {x.reply ? (
              <div className="rounded-md bg-surface-200 px-3 py-2 ">
                <p className="whitespace-pre-wrap">{x.reply.answer}</p>
                {x.reply.links.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {x.reply.links.map((l) => (
                      <li key={l.href}>
                        <Link
                          to={l.href}
                          className="rounded border border-brand-marigold px-2 py-1 text-xs font-medium text-brand-marigold "
                        >
                          {l.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : x.error ? (
              <Alert tone="error">{t("errors.network")}</Alert>
            ) : (
              <Spinner label={t("support.assistant.thinking")} />
            )}
          </li>
        ))}
      </ol>
      {last?.reply?.offerPerson && ticket === null && (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm ">
          <p>{t("support.assistant.offerPerson")}</p>
          <Button size="sm" onClick={() => open.mutate()} disabled={open.isPending}>
            {t("support.assistant.talkToPerson")}
          </Button>
        </div>
      )}
      {ticket !== null && (
        <Alert tone="success">{t("support.assistant.ticketOpened", { number: ticket })}</Alert>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const message = text.trim();
          if (!message || ask.isPending) return;
          setTurns((all) => [...all, { question: message }]);
          setText("");
          ask.mutate(message);
        }}
      >
        <TextArea
          label={t("support.assistant.title")}
          placeholder={t("support.assistant.placeholder")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={2000}
        />
        <Button
          type="submit"
          size="sm"
          disabled={ask.isPending || !text.trim()}
          className="self-end"
        >
          {t("support.assistant.ask")}
        </Button>
      </form>
    </section>
  );
}

/** The "?" button in the header and its side panel: help articles, the assistant, live chat. */
export function HelpButton() {
  const { t } = useTranslation();
  const { session, can } = useSession();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const screen = location.pathname.split("/").filter(Boolean)[0] ?? "home";
  const inCompany = Boolean(session?.activeOrganization);
  const search = useHelpSearch(q.trim(), q.trim() ? undefined : screen, open && inCompany);
  const presence = usePresence(open && inCompany);
  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!inCompany) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="min-h-control-md min-w-control-md md:min-h-control-sm md:min-w-control-sm px-2"
        aria-label={t("support.help.open")}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <HelpCircle className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
      </Button>
      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t("support.help.title")}
          data-testid="help-panel"
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col gap-4 overflow-y-auto border-l border-border bg-surface-100 p-4 shadow-xl "
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">{t("support.help.title")}</h2>
            <Button ref={closeRef} variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t("support.help.close")}
            </Button>
          </div>
          {slug ? (
            <ArticleView slug={slug} onBack={() => setSlug(null)} />
          ) : (
            <section className="flex flex-col gap-2">
              <Input
                label={t("support.help.search")}
                hint={t("support.help.searchHint")}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <h3 className="text-sm font-semibold">
                {q.trim() ? t("support.help.results") : t("support.help.forThisPage")}
              </h3>
              {search.isPending ? (
                <Spinner />
              ) : search.data?.items.length ? (
                <ul className="flex flex-col gap-1">
                  {search.data.items.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        className="w-full rounded-md p-2 text-left text-sm hover:bg-surface-200 "
                        onClick={() => setSlug(a.slug)}
                      >
                        <span className="font-medium">{a.title}</span>
                        <span className="block text-xs text-ink-muted">{a.excerpt}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-muted">{t("support.help.none")}</p>
              )}
            </section>
          )}
          {can("support.tickets.view") && <Assistant />}
          {presence.data && (
            <p className="text-xs text-ink-muted ">
              {presence.data.staffAvailable
                ? t("support.live.open")
                : presence.data.inBusinessHours
                  ? t("support.live.noOne")
                  : t("support.live.closed", {
                      time: presence.data.nextOpenAt
                        ? formatDateTime(presence.data.nextOpenAt, { locale: currentLocale() })
                        : "",
                    })}
            </p>
          )}
          {can("support.tickets.view") && (
            <Link
              to="/support"
              className="text-sm font-medium text-brand-marigold underline "
              onClick={() => setOpen(false)}
            >
              {t("nav.supportTickets")}
            </Link>
          )}
        </div>
      )}
    </>
  );
}
