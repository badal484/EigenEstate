import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  API_PREFIX,
  MESSAGE_CHANNELS,
  MESSAGE_STATUSES,
  type MessageDetail,
  type MessageSummary,
} from "@eigen/shared";
import {
  Button,
  Card,
  ErrorState,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Facts, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { localeName, MessageText, Reasons, StatusBadge } from "../../notify/common.tsx";

const PAGE = 50;

/** Every message in and out, newest first, with filters. */
export function MessagesPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState("");
  const [direction, setDirection] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const params = new URLSearchParams({ limit: String(limit) });
  if (status) params.set("status", status);
  if (channel) params.set("channel", channel);
  if (direction) params.set("direction", direction);
  const list = useQuery({
    queryKey: ["messages", params.toString()],
    queryFn: () => api.get<{ items: MessageSummary[]; total: number }>(`/messages?${params}`),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("notify.messages.title")} intro={t("notify.messages.intro")} />
      <Card>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Select
            label={t("notify.messages.status")}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={enumOptions("messageStatus", MESSAGE_STATUSES, t("notify.messages.any"))}
          />
          <Select
            label={t("notify.messages.channel")}
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            options={enumOptions("channel", MESSAGE_CHANNELS, t("notify.messages.any"))}
          />
          <Select
            label={t("notify.messages.direction")}
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            options={enumOptions("direction", ["OUTBOUND", "INBOUND"], t("notify.messages.any"))}
          />
        </div>
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <>
            <Table
              caption={t("notify.messages.caption", { count: list.data.total })}
              rows={list.data.items}
              rowKey={(m) => m.id}
              empty={t("notify.messages.empty")}
              columns={[
                {
                  key: "when",
                  header: t("notify.messages.when"),
                  cell: (m) => (
                    <TextLink to={`/messages/${m.id}`}>{fmt.dateTime(m.createdAt)}</TextLink>
                  ),
                },
                {
                  key: "who",
                  header: t("notify.messages.who"),
                  cell: (m) => (
                    <span className="flex flex-col">
                      <span>{m.contactName ?? enumT("recipientType", m.recipientType)}</span>
                      <span className="text-xs text-slate-500">{m.toAddress ?? ""}</span>
                    </span>
                  ),
                },
                {
                  key: "channel",
                  header: t("notify.messages.channel"),
                  cell: (m) => (
                    <span className="flex flex-col">
                      <span>
                        {m.direction === "INBOUND" ? "← " : "→ "}
                        {enumT("channel", m.channel)}
                      </span>
                      <span className="text-xs text-slate-500">{m.templateKey ?? ""}</span>
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: t("notify.messages.status"),
                  cell: (m) => <StatusBadge group="messageStatus" value={m.status} />,
                },
                {
                  key: "preview",
                  header: t("notify.messages.preview"),
                  cell: (m) => (
                    <span className="line-clamp-2 max-w-md text-slate-600 dark:text-slate-400">
                      {m.preview ?? ""}
                    </span>
                  ),
                },
              ]}
            />
            {list.data.total > list.data.items.length && (
              <Button
                variant="secondary"
                className="mt-3"
                onClick={() => setLimit((l) => l + PAGE)}
              >
                {t("notify.messages.more")}
              </Button>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

/** One message: what was sent, to whom, why, and every status change. */
export function MessageDetailPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ["messages", "detail", id],
    queryFn: () => api.get<MessageDetail>(`/messages/${id}`),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const m = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("notify.detail.title")}
        actions={<StatusBadge group="messageStatus" value={m.status} />}
      />
      <Card>
        <Facts
          items={[
            [
              t("notify.messages.who"),
              m.contactId ? (
                <TextLink to={`/contacts/${m.contactId}`}>{m.contactName ?? m.contactId}</TextLink>
              ) : (
                enumT("recipientType", m.recipientType)
              ),
            ],
            [t("notify.detail.address"), m.toAddress],
            [t("notify.messages.channel"), enumT("channel", m.channel)],
            [t("notify.messages.direction"), enumT("direction", m.direction)],
            [t("notify.detail.purpose"), enumT("purpose", m.purpose)],
            [t("notify.detail.template"), m.templateKey],
            [
              t("notify.detail.language"),
              m.languageFallbackFrom
                ? t("notify.detail.languageFallback", {
                    used: localeName(m.locale),
                    wanted: localeName(m.languageFallbackFrom),
                  })
                : localeName(m.locale),
            ],
            [t("notify.detail.cost"), fmt.money(m.costEstimateMinor)],
            [t("notify.detail.scheduledFor"), m.scheduledFor ? fmt.dateTime(m.scheduledFor) : null],
            [t("notify.detail.attempts"), String(m.attempts)],
            [t("notify.detail.provider"), m.provider ? enumT("provider", m.provider) : null],
          ]}
        />
      </Card>
      {m.reasons.length > 0 && (
        <Card title={t("notify.detail.reasons")}>
          <Reasons reasons={m.reasons} />
        </Card>
      )}
      <Card title={t("notify.detail.content")}>
        {m.hasSecret ? (
          <p className="text-sm text-slate-500">{t("notify.detail.secret")}</p>
        ) : m.contentDeleted ? (
          <p className="text-sm text-slate-500">{t("notify.detail.deleted")}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {m.subject && <p className="font-medium">{m.subject}</p>}
            <MessageText>{m.bodyText ?? ""}</MessageText>
            {m.hasMedia && (
              <a
                className="text-sm font-medium text-brand-700 underline"
                href={`${API_PREFIX}/messages/${m.id}/media`}
              >
                {t("notify.detail.download")}
              </a>
            )}
          </div>
        )}
      </Card>
      <Card title={t("notify.detail.history")}>
        <ol className="flex flex-col gap-2" data-testid="history">
          {m.history.map((h, i) => (
            <li key={i} className="flex flex-wrap items-start gap-3 text-sm">
              <span className="w-40 shrink-0 text-slate-500">{fmt.dateTime(h.occurredAt)}</span>
              <StatusBadge group="messageStatus" value={h.status} />
              {!h.applied && (
                <span className="text-xs text-slate-500">{t("notify.detail.notApplied")}</span>
              )}
              <span className="min-w-0 flex-1 break-words text-slate-700 dark:text-slate-300">
                {h.detail}
              </span>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
