import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { formatDateTime, SUPPORT_PRIORITIES, TICKET_CATEGORIES } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
  useToast,
} from "../../components/ui/index.ts";
import { Badge, TextArea } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { type TicketDetail, useTicket, useTickets } from "../../support/api.ts";

const when = (iso: string | null) => (iso ? formatDateTime(iso, { locale: currentLocale() }) : "—");

/** Your company's support tickets. */
export function TicketsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const q = useTickets();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("support.tickets.title")}
        intro={t("support.tickets.intro")}
        actions={
          can("support.tickets.create") ? (
            <Link
              to="/support/new"
              className="rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white"
            >
              {t("support.tickets.new")}
            </Link>
          ) : null
        }
      />
      <Card>
        {q.isPending ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <Table
            caption={t("support.tickets.caption")}
            captionHidden
            rows={q.data.items}
            rowKey={(r) => r.id}
            empty={<EmptyState>{t("support.tickets.none")}</EmptyState>}
            columns={[
              {
                key: "number",
                header: t("support.tickets.number"),
                cell: (r) => (
                  <Link
                    to={`/support/${r.id}`}
                    className="font-medium text-brand-700 underline dark:text-brand-400"
                  >
                    #{r.number}
                  </Link>
                ),
              },
              { key: "subject", header: t("support.tickets.subject"), cell: (r) => r.subject },
              {
                key: "status",
                header: t("support.tickets.status"),
                cell: (r) => <Badge>{t(`support.status.${r.status}`)}</Badge>,
              },
              {
                key: "priority",
                header: t("support.tickets.priority"),
                cell: (r) => t(`support.priority.${r.priority}`),
              },
              {
                key: "due",
                header: t("support.tickets.promised"),
                cell: (r) => (
                  <span>
                    {when(r.dueAt)}{" "}
                    {r.breached && <Badge tone="red">{t("support.tickets.breached")}</Badge>}
                  </span>
                ),
              },
              {
                key: "updated",
                header: t("support.tickets.updated"),
                cell: (r) => when(r.updatedAt),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}

/** Open a ticket from the form. */
export function NewTicketPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState({
    subject: "",
    body: "",
    category: "OTHER",
    priority: "NORMAL",
  });
  const create = useMutation({
    mutationFn: () => api.post<TicketDetail>("/support/tickets", form),
    onSuccess: (d) => {
      toast.show(t("support.tickets.created"), "success");
      void navigate(`/support/${d.id}`);
    },
    onError: (e) => toast.show(e instanceof Error ? e.message : t("errors.network"), "error"),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader title={t("support.tickets.new")} />
      <Card>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Input
            label={t("support.tickets.subject")}
            value={form.subject}
            onChange={set("subject")}
            required
            maxLength={200}
          />
          <TextArea
            label={t("support.tickets.body")}
            hint={t("support.tickets.bodyHint")}
            value={form.body}
            onChange={set("body")}
            required
            rows={6}
          />
          <Select
            label={t("support.tickets.category")}
            value={form.category}
            onChange={set("category")}
            options={TICKET_CATEGORIES.map((c) => ({
              value: c,
              label: t(`support.category.${c}`),
            }))}
          />
          <Select
            label={t("support.tickets.priority")}
            hint={t("support.tickets.urgentHint")}
            value={form.priority}
            onChange={set("priority")}
            options={SUPPORT_PRIORITIES.map((p) => ({
              value: p,
              label: t(`support.priority.${p}`),
            }))}
          />
          <Button type="submit" disabled={create.isPending} className="self-start">
            {t("support.tickets.create")}
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** One ticket: the conversation, replies, rating, call back, access requests, files. */
export function TicketDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useTicket(id);
  const [reply, setReply] = useState("");
  const [phone, setPhone] = useState("");
  const [slot, setSlot] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: ["support"] });
  const fail = (e: unknown) =>
    toast.show(e instanceof Error ? e.message : t("errors.network"), "error");
  const send = useMutation({
    mutationFn: (liveChat: boolean) =>
      api.post(`/support/tickets/${id}/messages`, { body: reply, liveChat }),
    onSuccess: () => {
      setReply("");
      refresh();
    },
    onError: fail,
  });
  const resolve = useMutation({
    mutationFn: () => api.post(`/support/tickets/${id}/resolve`),
    onSuccess: refresh,
    onError: fail,
  });
  const rate = useMutation({
    mutationFn: (score: number) => api.post(`/support/tickets/${id}/csat`, { score }),
    onSuccess: () => {
      toast.show(t("support.tickets.rated"), "success");
      refresh();
    },
    onError: fail,
  });
  const callback = useMutation({
    mutationFn: () =>
      api.post(`/support/tickets/${id}/callback`, {
        phone,
        slotAt: slot ? new Date(slot).toISOString() : undefined,
      }),
    onSuccess: () => {
      toast.show(t("support.tickets.callbackAsked"), "success");
      refresh();
    },
    onError: fail,
  });
  const decide = useMutation({
    mutationFn: (v: { requestId: string; grant: boolean }) =>
      api.post(`/support/tickets/${id}/access-requests/${v.requestId}`, { grant: v.grant }),
    onSuccess: refresh,
    onError: fail,
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return api.upload(`/support/tickets/${id}/attachments`, form);
    },
    onSuccess: () => toast.show(t("support.tickets.uploaded"), "success"),
    onError: fail,
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const open = !["CLOSED", "MERGED"].includes(d.status);
  const writer = can("support.tickets.create");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`#${d.number} ${d.subject}`}
        intro={`${t(`support.status.${d.status}`)} · ${t(`support.priority.${d.priority}`)} · ${t("support.tickets.promised")}: ${when(d.dueAt)}`}
      />
      {d.accessRequests
        .filter((a) => a.status === "REQUESTED")
        .map((a) => (
          <Alert key={a.id} tone="warning">
            <p className="font-medium">{t("support.tickets.accessTitle")}</p>
            <p>{t("support.tickets.accessText", { hours: a.hours, reason: a.reason })}</p>
            {can("support_access.manage") && (
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => decide.mutate({ requestId: a.id, grant: true })}>
                  {t("support.tickets.allow")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => decide.mutate({ requestId: a.id, grant: false })}
                >
                  {t("support.tickets.refuse")}
                </Button>
              </div>
            )}
          </Alert>
        ))}
      <Card title={t("support.tickets.messages")}>
        <ol className="flex flex-col gap-3">
          {d.messages.map((m) => (
            <li
              key={m.id}
              className="rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800"
            >
              <p className="text-xs text-slate-500">
                {m.author === "STAFF"
                  ? t("support.tickets.staff")
                  : m.author === "CUSTOMER"
                    ? (m.authorName ?? t("support.tickets.you"))
                    : t("support.tickets.system")}{" "}
                · {when(m.createdAt)}
              </p>
              <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
        {open && writer && (
          <form
            className="mt-4 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (reply.trim()) send.mutate(false);
            }}
          >
            <TextArea
              label={t("support.tickets.reply")}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={4}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={send.isPending}>
                {t("support.tickets.send")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={send.isPending || !reply.trim()}
                onClick={() => send.mutate(true)}
              >
                {t("support.tickets.liveChat")}
              </Button>
              {d.status !== "RESOLVED" && (
                <Button type="button" size="sm" variant="ghost" onClick={() => resolve.mutate()}>
                  {t("support.tickets.resolve")}
                </Button>
              )}
            </div>
          </form>
        )}
      </Card>
      {writer && ["RESOLVED", "CLOSED"].includes(d.status) && d.csatScore === null && (
        <Card title={t("support.tickets.rate")}>
          <div className="flex gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <Button key={n} size="sm" variant="secondary" onClick={() => rate.mutate(n)}>
                {n}
              </Button>
            ))}
          </div>
        </Card>
      )}
      {open && writer && (
        <div className="grid gap-6 md:grid-cols-2">
          <Card title={t("support.tickets.callback")}>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                callback.mutate();
              }}
            >
              <Input
                label={t("support.tickets.callbackPhone")}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
              <Input
                label={t("support.tickets.callbackSlot")}
                type="datetime-local"
                value={slot}
                onChange={(e) => setSlot(e.target.value)}
              />
              <Button type="submit" size="sm" className="self-start" disabled={callback.isPending}>
                {t("support.tickets.callback")}
              </Button>
            </form>
            {d.callbacks.length > 0 && (
              <ul className="mt-3 text-sm">
                {d.callbacks.map((c) => (
                  <li key={c.id}>
                    {when(c.slotAt)} · {c.status} {c.outcome ? `· ${c.outcome}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t("support.tickets.attachments")}>
            <Input
              label={t("support.tickets.attachments")}
              hint={t("support.tickets.attachHint")}
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp,text/plain"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload.mutate(f);
              }}
            />
          </Card>
        </div>
      )}
      {d.diagnosis !== null && d.diagnosis !== undefined && (
        <Card title={t("support.tickets.diagnosis")}>
          <pre className="max-h-64 overflow-auto text-xs whitespace-pre-wrap">
            {JSON.stringify(d.diagnosis, null, 2)}
          </pre>
          {d.requestIds.length > 0 && (
            <p className="mt-2 text-xs text-slate-500">
              {t("support.tickets.requestIds")}: {d.requestIds.join(", ")}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
