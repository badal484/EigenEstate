import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import type { z } from "zod";
import {
  ALERT_TITLES,
  formatDateTime,
  HELP_CATEGORIES,
  type cannedReplySchema,
  type platformDashboardSchema,
  type platformHelpArticleSchema,
  STAFF_QUEUES,
  type staffTicketDetailSchema,
  type staffTicketRowSchema,
  SUPPORT_PRIORITIES,
} from "@eigen/shared";
import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
  useToast,
} from "../../components/ui/index.ts";
import { Badge, Tabs, TextArea } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";

type Row = z.infer<typeof staffTicketRowSchema>;
type Detail = z.infer<typeof staffTicketDetailSchema>;
type Canned = z.infer<typeof cannedReplySchema>;
type Article = z.infer<typeof platformHelpArticleSchema>;
type Dashboard = z.infer<typeof platformDashboardSchema>;
type Queue = (typeof STAFF_QUEUES)[number];

const when = (iso: string | null) => (iso ? formatDateTime(iso, { locale: currentLocale() }) : "—");
const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** The staff queues: mine, unassigned, about to be late, all open. */
export function PlatformSupportPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [queue, setQueue] = useState<Queue>("all");
  const [available, setAvailable] = useState(false);
  const q = useQuery({
    queryKey: ["platform", "support", queue],
    queryFn: () => api.get<{ items: Row[] }>(`/platform/support/tickets?queue=${queue}`),
    refetchInterval: 60_000,
  });
  const presence = useMutation({
    mutationFn: (v: boolean) => api.post("/platform/support/presence", { available: v }),
    onError: (e) => toast.show(errText(e, t("errors.network")), "error"),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("platformSupport.title")} intro={t("platformSupport.intro")} />
      <Checkbox
        label={t("platformSupport.available")}
        checked={available}
        onChange={(e) => {
          setAvailable(e.target.checked);
          presence.mutate(e.target.checked);
        }}
      />
      <Card>
        <div className="flex flex-col gap-4">
          <Tabs<Queue>
            label={t("platformSupport.title")}
            value={queue}
            onChange={setQueue}
            tabs={STAFF_QUEUES.map((k) => ({ key: k, label: t(`platformSupport.queue.${k}`) }))}
          />
          {q.isPending ? (
            <Spinner />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : (
            <Table
              caption={t("platformSupport.title")}
              captionHidden
              rows={q.data.items}
              rowKey={(r) => r.id}
              empty={<EmptyState>{t("support.tickets.none")}</EmptyState>}
              columns={[
                {
                  key: "n",
                  header: t("support.tickets.number"),
                  cell: (r) => (
                    <Link
                      to={`/platform/support/${r.id}`}
                      className="font-medium text-brand-marigold underline "
                    >
                      {r.number}
                    </Link>
                  ),
                },
                {
                  key: "company",
                  header: t("platformSupport.company"),
                  cell: (r) => r.companyName,
                },
                { key: "plan", header: t("platformSupport.plan"), cell: (r) => r.planCode ?? "—" },
                { key: "subject", header: t("support.tickets.subject"), cell: (r) => r.subject },
                {
                  key: "priority",
                  header: t("support.tickets.priority"),
                  cell: (r) => (
                    <Badge
                      tone={
                        r.priority === "URGENT" ? "red" : r.priority === "HIGH" ? "amber" : "slate"
                      }
                    >
                      {t(`support.priority.${r.priority}`)}
                    </Badge>
                  ),
                },
                {
                  key: "status",
                  header: t("support.tickets.status"),
                  cell: (r) => t(`support.status.${r.status}`),
                },
                {
                  key: "left",
                  header: t("platformSupport.minutesLeft"),
                  numeric: true,
                  cell: (r) =>
                    r.minutesLeft === null ? (
                      "—"
                    ) : (
                      <span className={r.minutesLeft < 60 ? "font-semibold text-danger" : ""}>
                        {r.minutesLeft}
                      </span>
                    ),
                },
                {
                  key: "assignee",
                  header: t("platformSupport.assignee"),
                  cell: (r) => r.assigneeName ?? "—",
                },
              ]}
            />
          )}
        </div>
      </Card>
    </div>
  );
}

/** One ticket for staff: internal notes, company summary, replies, merge, access request. */
export function PlatformTicketPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["platform", "support", "ticket", id],
    queryFn: () => api.get<Detail>(`/platform/support/tickets/${id}`),
  });
  const canned = useQuery({
    queryKey: ["platform", "canned"],
    queryFn: () => api.get<{ items: Canned[] }>("/platform/support/canned-replies"),
  });
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [mergeId, setMergeId] = useState("");
  const [access, setAccess] = useState({ hours: 24, reason: "" });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["platform", "support"] });
  const fail = (e: unknown) => toast.show(errText(e, t("errors.network")), "error");
  const send = useMutation({
    mutationFn: () => api.post(`/platform/support/tickets/${id}/messages`, { body, internal }),
    onSuccess: () => {
      setBody("");
      refresh();
    },
    onError: fail,
  });
  const patch = useMutation({
    mutationFn: (b: Record<string, unknown>) => api.patch(`/platform/support/tickets/${id}`, b),
    onSuccess: refresh,
    onError: fail,
  });
  const merge = useMutation({
    mutationFn: () => api.post(`/platform/support/tickets/${id}/merge`, { intoTicketId: mergeId }),
    onSuccess: refresh,
    onError: fail,
  });
  const ask = useMutation({
    mutationFn: () => api.post(`/platform/support/tickets/${id}/access-requests`, access),
    onSuccess: refresh,
    onError: fail,
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const hi = currentLocale() === "hi";
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`${d.number} · ${d.subject}`}
        intro={`${d.companyName} · ${d.planCode ?? "—"} · ${t(`support.status.${d.status}`)}`}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title={t("support.tickets.messages")}>
            <ol className="flex flex-col gap-3">
              {d.messages.map((m) => (
                <li
                  key={m.id}
                  className={`rounded-md border p-3 text-sm ${m.internal ? "border-warning bg-warning-soft " : "border-border "}`}
                >
                  <p className="text-xs text-ink-muted">
                    {m.authorName ?? m.author} · {when(m.createdAt)}{" "}
                    {m.internal && `· ${t("platformSupport.internalNote")}`}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
                </li>
              ))}
            </ol>
            <form
              className="mt-4 flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (body.trim()) send.mutate();
              }}
            >
              {canned.data && canned.data.items.length > 0 && (
                <Select
                  label={t("platformSupport.canned")}
                  value=""
                  onChange={(e) =>
                    setBody(canned.data!.items.find((c) => c.id === e.target.value)?.body ?? body)
                  }
                  options={[
                    { value: "", label: "—" },
                    ...canned.data.items.map((c) => ({
                      value: c.id,
                      label: `${c.title} (${c.locale})`,
                    })),
                  ]}
                />
              )}
              <TextArea
                label={t("platformSupport.reply")}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={5}
              />
              <Checkbox
                label={t("platformSupport.internalNote")}
                checked={internal}
                onChange={(e) => setInternal(e.target.checked)}
              />
              <Button type="submit" size="sm" className="self-start" disabled={send.isPending}>
                {t("support.tickets.send")}
              </Button>
            </form>
          </Card>
          {d.diagnosis !== null && d.diagnosis !== undefined && (
            <Card title={t("support.tickets.diagnosis")}>
              <pre className="max-h-72 overflow-auto text-xs whitespace-pre-wrap">
                {JSON.stringify(d.diagnosis, null, 2)}
              </pre>
              <p className="mt-2 text-xs text-ink-muted">
                {t("support.tickets.requestIds")}: {d.requestIds.join(", ")}
              </p>
            </Card>
          )}
        </div>
        <div className="flex flex-col gap-6">
          <Card title={t("platformSupport.summary")}>
            <p className="text-sm">
              {t("platformSupport.billing")}: {d.company.billingStatus ?? "—"}
            </p>
            <p className="text-sm">
              {d.company.hasAccessGrant ? t("platformSupport.grant") : t("platformSupport.noGrant")}
            </p>
            <h3 className="mt-2 text-sm font-semibold">{t("platformSupport.openAlerts")}</h3>
            <ul className="text-sm">
              {d.company.openAlerts.map((a) => (
                <li key={a.id}>{hi ? ALERT_TITLES[a.kind].hi : ALERT_TITLES[a.kind].en}</li>
              ))}
            </ul>
            {d.minutesLeft !== null && (
              <p className="mt-2 text-sm">
                {t("platformSupport.minutesLeft")}: {d.minutesLeft}
              </p>
            )}
          </Card>
          <Card>
            <div className="flex flex-col gap-3">
              <Select
                label={t("support.tickets.status")}
                value={
                  ["OPEN", "WAITING_ON_CUSTOMER", "RESOLVED", "CLOSED"].includes(d.status)
                    ? d.status
                    : ""
                }
                onChange={(e) => e.target.value && patch.mutate({ status: e.target.value })}
                options={[
                  { value: "", label: "—" },
                  ...(["OPEN", "WAITING_ON_CUSTOMER", "RESOLVED", "CLOSED"] as const).map((s) => ({
                    value: s,
                    label: t(`support.status.${s}`),
                  })),
                ]}
              />
              <Select
                label={t("support.tickets.priority")}
                value={d.priority}
                onChange={(e) => patch.mutate({ priority: e.target.value })}
                options={SUPPORT_PRIORITIES.map((p) => ({
                  value: p,
                  label: t(`support.priority.${p}`),
                }))}
              />
              <Input
                label={t("platformSupport.merge")}
                value={mergeId}
                onChange={(e) => setMergeId(e.target.value)}
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={!mergeId}
                onClick={() => merge.mutate()}
              >
                {t("platformSupport.mergeDo")}
              </Button>
            </div>
          </Card>
          <Card title={t("platformSupport.requestAccess")}>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                ask.mutate();
              }}
            >
              <Input
                label={t("platformSupport.hours")}
                type="number"
                min={1}
                max={72}
                value={String(access.hours)}
                onChange={(e) => setAccess({ ...access, hours: Number(e.target.value) })}
              />
              <Input
                label={t("platformSupport.reason")}
                value={access.reason}
                onChange={(e) => setAccess({ ...access, reason: e.target.value })}
                required
              />
              <Button type="submit" size="sm" className="self-start" disabled={ask.isPending}>
                {t("platformSupport.requestAccess")}
              </Button>
            </form>
          </Card>
        </div>
      </div>
    </div>
  );
}

const emptyArticle = {
  slug: "",
  category: "GETTING_STARTED",
  status: "DRAFT",
  screens: "",
  titleEn: "",
  bodyEn: "",
  titleHi: "",
  bodyHi: "",
};

/** Help centre articles (staff with platform.helpcentre.manage), English and Hindi. */
export function PlatformHelpPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["platform", "help"],
    queryFn: () => api.get<{ items: Article[] }>("/platform/help/articles"),
  });
  const [form, setForm] = useState(emptyArticle);
  const edit = (a: Article) => {
    const en = a.translations.find((x) => x.locale === "en");
    const hi = a.translations.find((x) => x.locale === "hi");
    setForm({
      slug: a.slug,
      category: a.category,
      status: a.status,
      screens: a.screens.join(", "),
      titleEn: en?.title ?? "",
      bodyEn: en?.bodyMd ?? "",
      titleHi: hi?.title ?? "",
      bodyHi: hi?.bodyMd ?? "",
    });
  };
  const save = useMutation({
    mutationFn: () =>
      api.put("/platform/help/articles", {
        slug: form.slug,
        category: form.category,
        status: form.status,
        screens: form.screens
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        translations: [
          { locale: "en", title: form.titleEn, bodyMd: form.bodyEn },
          ...(form.titleHi && form.bodyHi
            ? [{ locale: "hi", title: form.titleHi, bodyMd: form.bodyHi }]
            : []),
        ],
      }),
    onSuccess: () => {
      toast.show(t("platformSupport.help.saved"), "success");
      void qc.invalidateQueries({ queryKey: ["platform", "help"] });
    },
    onError: (e) => toast.show(errText(e, t("errors.network")), "error"),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("platformSupport.help.title")} />
      <Card>
        {q.isPending ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <ul className="flex flex-col gap-2">
            {q.data.items.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <strong>{a.translations.find((x) => x.locale === "en")?.title ?? a.slug}</strong>{" "}
                  · {a.category} · {a.status} ·{" "}
                  <span className="text-xs text-ink-muted">
                    {t("platformSupport.help.votes", { up: a.helpful, down: a.notHelpful })}
                  </span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => edit(a)}>
                  {t("platformSupport.help.edit")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={form.slug || t("platformSupport.help.new")}>
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Input
            label={t("platformSupport.help.slug")}
            value={form.slug}
            onChange={set("slug")}
            required
            pattern="[a-z0-9-]{3,80}"
          />
          <Select
            label={t("platformSupport.help.category")}
            value={form.category}
            onChange={set("category")}
            options={HELP_CATEGORIES.map((c) => ({ value: c, label: c }))}
          />
          <Select
            label={t("platformSupport.help.status")}
            value={form.status}
            onChange={set("status")}
            options={["DRAFT", "PUBLISHED", "ARCHIVED"].map((s) => ({ value: s, label: s }))}
          />
          <Input
            label={t("platformSupport.help.screens")}
            value={form.screens}
            onChange={set("screens")}
          />
          <Input
            label={t("platformSupport.help.titleEn")}
            value={form.titleEn}
            onChange={set("titleEn")}
            required
          />
          <Input
            label={t("platformSupport.help.titleHi")}
            value={form.titleHi}
            onChange={set("titleHi")}
          />
          <TextArea
            label={t("platformSupport.help.bodyEn")}
            value={form.bodyEn}
            onChange={set("bodyEn")}
            rows={10}
            required
          />
          <TextArea
            label={t("platformSupport.help.bodyHi")}
            value={form.bodyHi}
            onChange={set("bodyHi")}
            rows={10}
          />
          <Button type="submit" className="self-start" disabled={save.isPending}>
            {t("platformSupport.help.save")}
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** The incident banner and the platform numbers. */
export function PlatformIncidentPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [msg, setMsg] = useState({ en: "", hi: "", severity: "WARNING" });
  const [days, setDays] = useState(30);
  const dash = useQuery({
    queryKey: ["platform", "dashboard", days],
    queryFn: () => api.get<Dashboard>(`/platform/support/dashboard?days=${days}`),
  });
  const fail = (e: unknown) => toast.show(errText(e, t("errors.network")), "error");
  const start = useMutation({
    mutationFn: () =>
      api.post("/platform/incidents", {
        message: { en: msg.en, hi: msg.hi },
        severity: msg.severity,
      }),
    onSuccess: () => toast.show(t("platformSupport.incident.started"), "success"),
    onError: fail,
  });
  const end = useMutation({
    mutationFn: () => api.delete("/platform/incidents/active"),
    onSuccess: () => toast.show(t("platformSupport.incident.ended"), "success"),
    onError: fail,
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("platformSupport.incident.title")} />
      <Card>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate();
          }}
        >
          <TextArea
            label={t("platformSupport.incident.en")}
            value={msg.en}
            onChange={(e) => setMsg({ ...msg, en: e.target.value })}
            required
            maxLength={500}
            rows={3}
          />
          <TextArea
            label={t("platformSupport.incident.hi")}
            value={msg.hi}
            onChange={(e) => setMsg({ ...msg, hi: e.target.value })}
            required
            maxLength={500}
            rows={3}
          />
          <Select
            label={t("platformSupport.incident.severity")}
            value={msg.severity}
            onChange={(e) => setMsg({ ...msg, severity: e.target.value })}
            options={(["INFO", "WARNING", "SERIOUS"] as const).map((s) => ({
              value: s,
              label: t(`platformSupport.incident.severities.${s}`),
            }))}
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={start.isPending}>
              {t("platformSupport.incident.start")}
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => end.mutate()}>
              {t("platformSupport.incident.end")}
            </Button>
          </div>
        </form>
      </Card>
      <Card title={t("platformSupport.dashboard.title")}>
        <Input
          label={t("platformSupport.dashboard.days")}
          type="number"
          min={1}
          max={90}
          value={String(days)}
          onChange={(e) => setDays(Number(e.target.value) || 30)}
        />
        {dash.data && (
          <Table
            caption={t("platformSupport.dashboard.title")}
            captionHidden
            rows={dash.data.rows}
            rowKey={(r) => `${r.metric}:${r.dimension}`}
            columns={[
              { key: "m", header: t("platformSupport.dashboard.metric"), cell: (r) => r.metric },
              {
                key: "d",
                header: t("platformSupport.dashboard.dimension"),
                cell: (r) => r.dimension,
              },
              {
                key: "v",
                header: t("platformSupport.dashboard.value"),
                numeric: true,
                cell: (r) => r.value,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
