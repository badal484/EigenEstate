import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CONVERSATION_STATUSES,
  type ConversationDetail,
  type ConversationView,
  type TemplateView,
} from "@eigen/shared";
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
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, TextArea, TextLink, useMemberOptions, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { MessageText, newIdempotencyKey, Reasons, StatusBadge } from "../../notify/common.tsx";
import { InboxAdvisorPanel } from "../../advisor/InboxAdvisorPanel.tsx";

const INBOX_KEY = ["inbox"] as const;

function ReplyBox({ conversation }: { conversation: ConversationDetail }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const client = useQueryClient();
  const windowOpen =
    conversation.channel !== "WHATSAPP" ||
    (!!conversation.windowEndsAt && new Date(conversation.windowEndsAt) > new Date());
  const [text, setText] = useState("");
  const [templateKey, setTemplateKey] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const templates = useQuery({
    queryKey: ["templates"],
    queryFn: () => api.get<TemplateView[]>("/templates"),
    enabled: !windowOpen || conversation.channel === "SMS",
  });
  const usable = (templates.data ?? []).filter(
    (tpl) =>
      !tpl.archived &&
      tpl.versions.some((v) => v.channel === conversation.channel && v.status === "APPROVED"),
  );
  const chosen = usable.find((tpl) => tpl.key === templateKey);
  const variables = (
    chosen?.versions.find((v) => v.channel === conversation.channel)?.variables ?? []
  ).filter((v) => !["name", "company"].includes(v.name));
  // SMS needs a registered (DLT) template; free text only on WhatsApp inside 24 hours and email.
  const freeText = windowOpen && conversation.channel !== "SMS";
  const [result, setResult] = useState<{
    status: string;
    reasons: ConversationDetail["messages"][number]["reasons"];
  } | null>(null);
  const send = useAction(async () => {
    const sent = await api.post<ConversationDetail["messages"][number]>(
      `/inbox/conversations/${conversation.id}/reply`,
      freeText
        ? { text, idempotencyKey: newIdempotencyKey() }
        : { templateKey, variables: values, idempotencyKey: newIdempotencyKey() },
    );
    setResult({ status: sent.status, reasons: sent.reasons });
    setText("");
    await client.invalidateQueries({ queryKey: INBOX_KEY });
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void send.run();
      }}
    >
      {send.error && <Alert tone="error">{send.error}</Alert>}
      {result && ["BLOCKED", "SKIPPED"].includes(result.status) && (
        <Alert tone="error">
          {t("notify.inbox.notSent")}
          <Reasons reasons={result.reasons} />
        </Alert>
      )}
      {freeText ? (
        <TextArea
          label={t("notify.inbox.reply")}
          hint={
            conversation.channel === "WHATSAPP"
              ? t("notify.inbox.windowOpen", { until: fmt.dateTime(conversation.windowEndsAt) })
              : undefined
          }
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        <>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {conversation.channel === "SMS"
              ? t("notify.inbox.smsTemplateOnly")
              : t("notify.inbox.windowClosed")}
          </p>
          <Select
            label={t("notify.inbox.template")}
            value={templateKey}
            required
            onChange={(e) => {
              setTemplateKey(e.target.value);
              setValues({});
            }}
            options={[
              { value: "", label: t("notify.inbox.chooseTemplate") },
              ...usable.map((tpl) => ({ value: tpl.key, label: tpl.name })),
            ]}
          />
          {variables.map((v) => (
            <Input
              key={v.name}
              label={v.name}
              required
              value={values[v.name] ?? ""}
              onChange={(e) => setValues({ ...values, [v.name]: e.target.value })}
            />
          ))}
        </>
      )}
      <div>
        <Button type="submit" loading={send.busy}>
          {t("notify.inbox.send")}
        </Button>
      </div>
    </form>
  );
}

function ConversationPanel({ id }: { id: string }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const run = useRun();
  const { can } = useSession();
  const members = useMemberOptions(t("notify.inbox.unassigned"));
  const [note, setNote] = useState("");
  const q = useQuery({
    queryKey: [...INBOX_KEY, "conversation", id],
    queryFn: () => api.get<ConversationDetail>(`/inbox/conversations/${id}`),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const c = q.data;
  const refresh = [INBOX_KEY];
  return (
    <div className="flex flex-col gap-4" data-testid="conversation">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col">
          <TextLink to={`/contacts/${c.contactId}`}>{c.contactName}</TextLink>
          <span className="text-xs text-slate-500">
            {enumT("channel", c.channel)} · {c.address}
          </span>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {can("inbox.assign") && (
            <Select
              label={t("notify.inbox.assignedTo")}
              value={c.assignedUserId ?? ""}
              onChange={(e) =>
                void run(
                  () =>
                    api.post(`/inbox/conversations/${c.id}/assign`, {
                      userId: e.target.value || null,
                    }),
                  t("common.saved"),
                  refresh,
                )
              }
              options={members}
            />
          )}
          {can("inbox.reply") && (
            <Select
              label={t("notify.inbox.status")}
              value={c.status}
              onChange={(e) =>
                void run(
                  () => api.post(`/inbox/conversations/${c.id}/status`, { status: e.target.value }),
                  t("common.saved"),
                  refresh,
                )
              }
              options={enumOptions("conversationStatus", CONVERSATION_STATUSES)}
            />
          )}
        </div>
      </div>
      <ol
        className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto rounded-md bg-slate-50 p-3 dark:bg-slate-900"
        data-testid="thread"
      >
        {c.messages.map((m) => (
          <li
            key={m.id}
            className={cn(
              "max-w-[85%] rounded-lg px-3 py-2",
              m.direction === "INBOUND"
                ? "self-start bg-white shadow-sm dark:bg-slate-800"
                : "self-end bg-brand-50 dark:bg-brand-800/30",
            )}
          >
            <MessageText>
              {m.contentDeleted ? t("notify.detail.deleted") : (m.bodyText ?? m.preview ?? "")}
            </MessageText>
            {m.hasMedia && (
              <a className="text-xs font-medium underline" href={`/api/v1/messages/${m.id}/media`}>
                {t("notify.detail.download")}
              </a>
            )}
            <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {fmt.dateTime(m.createdAt)}
              {m.direction === "OUTBOUND" && <StatusBadge group="messageStatus" value={m.status} />}
            </span>
          </li>
        ))}
      </ol>
      {c.channel === "WHATSAPP" && <InboxAdvisorPanel conversationId={c.id} invalidate={refresh} />}
      {can("inbox.reply") && <ReplyBox conversation={c} />}
      <div className="flex flex-col gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
        <h3 className="text-sm font-semibold">{t("notify.inbox.notes")}</h3>
        {c.notes.map((n) => (
          <p key={n.id} className="rounded bg-amber-50 p-2 text-sm dark:bg-amber-900/30">
            <span className="font-medium">{n.authorName ?? "—"}</span> · {fmt.dateTime(n.createdAt)}
            <br />
            {n.body}
          </p>
        ))}
        {can("inbox.reply") && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () => api.post(`/inbox/conversations/${c.id}/notes`, { body: note }),
                t("notify.inbox.noteAdded"),
                refresh,
              ).then((ok) => ok && setNote(""));
            }}
          >
            <TextArea
              label={t("notify.inbox.note")}
              hint={t("notify.inbox.noteHint")}
              value={note}
              required
              onChange={(e) => setNote(e.target.value)}
            />
            <div>
              <Button type="submit" size="sm" variant="secondary">
                {t("notify.inbox.addNote")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** One place for customer WhatsApp and SMS conversations, with assignment and notes. */
export function InboxPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const [status, setStatus] = useState("OPEN");
  const [assigned, setAssigned] = useState("any");
  const [selected, setSelected] = useState<string | null>(null);
  const params = new URLSearchParams({ assigned, limit: "100" });
  if (status) params.set("status", status);
  const list = useQuery({
    queryKey: [...INBOX_KEY, "list", params.toString()],
    queryFn: () =>
      api.get<{ items: ConversationView[]; total: number }>(`/inbox/conversations?${params}`),
    refetchInterval: 30_000,
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("notify.inbox.title")} intro={t("notify.inbox.intro")} />
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <Card>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Select
              label={t("notify.inbox.status")}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={enumOptions(
                "conversationStatus",
                CONVERSATION_STATUSES,
                t("notify.messages.any"),
              )}
            />
            <Select
              label={t("notify.inbox.show")}
              value={assigned}
              onChange={(e) => setAssigned(e.target.value)}
              options={[
                { value: "any", label: t("notify.inbox.everyone") },
                { value: "me", label: t("notify.inbox.mine") },
                { value: "unassigned", label: t("notify.inbox.unassigned") },
              ]}
            />
          </div>
          {list.isPending ? (
            <Spinner />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : list.data.items.length === 0 ? (
            <p className="text-sm text-slate-500">{t("notify.inbox.empty")}</p>
          ) : (
            <ul
              className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800"
              data-testid="conversations"
            >
              {list.data.items.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-pressed={selected === c.id}
                    onClick={() => setSelected(c.id)}
                    className={cn(
                      "flex w-full flex-col items-start gap-0.5 px-2 py-2 text-left text-sm hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-600 dark:hover:bg-slate-800",
                      selected === c.id && "bg-brand-50 dark:bg-brand-800/30",
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className={cn(c.unreadCount > 0 && "font-semibold")}>
                        {c.contactName}
                      </span>
                      {c.unreadCount > 0 && <Badge tone="red">{c.unreadCount}</Badge>}
                    </span>
                    <span className="line-clamp-1 text-slate-600 dark:text-slate-400">
                      {c.lastPreview ?? ""}
                    </span>
                    <span className="text-xs text-slate-500">
                      {enumT("channel", c.channel)} · {fmt.dateTime(c.lastMessageAt)}
                      {c.assignedName ? ` · ${c.assignedName}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          {selected ? (
            <ConversationPanel key={selected} id={selected} />
          ) : (
            <p className="text-sm text-slate-500">{t("notify.inbox.pick")}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
