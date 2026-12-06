import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import type { z } from "zod";
import {
  formatDateTime,
  type refundContextSchema,
  SERVICE_CATEGORIES,
  SERVICE_STATUSES,
  type serviceDeskSettingsSchema,
  type serviceRequestDetailSchema,
  type serviceRequestRowSchema,
  SNAG_CATEGORIES,
  SNAG_ROOMS,
  SNAG_STATUSES,
} from "@eigen/shared";
import {
  Alert,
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
import { useFmt } from "../../crm/format.ts";
import { Badge, TextArea } from "../../crm/ui.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { qs } from "../../support/api.ts";

type Row = z.infer<typeof serviceRequestRowSchema>;
type Detail = z.infer<typeof serviceRequestDetailSchema>;
type Refund = z.infer<typeof refundContextSchema>;
type Settings = z.infer<typeof serviceDeskSettingsSchema>;

const when = (iso: string | null) => (iso ? formatDateTime(iso, { locale: currentLocale() }) : "—");

/** The service desk list, with filters (also the complaints register: "only serious"). */
export function ServiceListPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const params = new URLSearchParams(window.location.search);
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [category, setCategory] = useState("");
  const [flagged, setFlagged] = useState(params.get("flagged") === "1");
  const [late, setLate] = useState(params.get("breached") === "1");
  const [form, setForm] = useState({
    contactId: "",
    category: "GENERAL",
    subject: "",
    description: "",
  });
  const q = useQuery({
    queryKey: ["service", status, category, flagged, late],
    queryFn: () =>
      api.get<{ items: Row[] }>(
        `/service/requests${qs({ status, category, flagged: flagged && "true", breached: late && "true" })}`,
      ),
  });
  const create = useMutation({
    mutationFn: () => api.post<Detail>("/service/requests", form),
    onSuccess: () => {
      toast.show(t("service.created"), "success");
      setForm({ contactId: "", category: "GENERAL", subject: "", description: "" });
      void qc.invalidateQueries({ queryKey: ["service"] });
    },
    onError: (e) => toast.show(e instanceof Error ? e.message : t("errors.network"), "error"),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("service.title")} intro={t("service.intro")} />
      <Card title={t("service.filters")}>
        <div className="grid gap-3 md:grid-cols-4">
          <Select
            label={t("service.status")}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: "", label: t("service.allStatuses") },
              ...SERVICE_STATUSES.map((s) => ({ value: s, label: t(`service.statusValue.${s}`) })),
            ]}
          />
          <Select
            label={t("service.category")}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            options={[
              { value: "", label: t("service.allCategories") },
              ...SERVICE_CATEGORIES.map((c) => ({
                value: c,
                label: t(`service.categoryValue.${c}`),
              })),
            ]}
          />
          <Checkbox
            label={t("service.onlyFlagged")}
            checked={flagged}
            onChange={(e) => setFlagged(e.target.checked)}
          />
          <Checkbox
            label={t("service.onlyLate")}
            checked={late}
            onChange={(e) => setLate(e.target.checked)}
          />
        </div>
      </Card>
      <Card>
        {q.isPending ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <Table
            caption={t("service.caption")}
            captionHidden
            rows={q.data.items}
            rowKey={(r) => r.id}
            empty={<EmptyState>{t("service.none")}</EmptyState>}
            columns={[
              {
                key: "ref",
                header: t("service.reference"),
                cell: (r) => (
                  <Link
                    to={`/service/${r.id}`}
                    className="font-medium text-brand-700 underline dark:text-brand-400"
                  >
                    {r.reference}
                  </Link>
                ),
              },
              { key: "buyer", header: t("service.buyer"), cell: (r) => r.contactName },
              {
                key: "category",
                header: t("service.category"),
                cell: (r) => t(`service.categoryValue.${r.category}`),
              },
              { key: "subject", header: t("service.subject"), cell: (r) => r.subject },
              {
                key: "status",
                header: t("service.status"),
                cell: (r) => (
                  <span className="flex flex-wrap gap-1">
                    <Badge>{t(`service.statusValue.${r.status}`)}</Badge>
                    {r.flagged && <Badge tone="red">{t("service.flagged")}</Badge>}
                    {r.breached && <Badge tone="amber">{t("service.late")}</Badge>}
                  </span>
                ),
              },
              { key: "due", header: t("service.promised"), cell: (r) => when(r.dueAt) },
              {
                key: "assignee",
                header: t("service.assignee"),
                cell: (r) => r.assigneeName ?? "—",
              },
            ]}
          />
        )}
      </Card>
      {can("service_desk.manage") && (
        <Card title={t("service.new")}>
          <form
            className="grid gap-3 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Input
              label={t("service.contactId")}
              value={form.contactId}
              onChange={(e) => setForm({ ...form, contactId: e.target.value })}
              required
            />
            <Select
              label={t("service.category")}
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              options={SERVICE_CATEGORIES.map((c) => ({
                value: c,
                label: t(`service.categoryValue.${c}`),
              }))}
            />
            <Input
              label={t("service.subject")}
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
              required
            />
            <TextArea
              label={t("service.description")}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
            <Button type="submit" size="sm" className="self-start" disabled={create.isPending}>
              {t("service.create")}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}

function RefundCard({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ["service", "refund", id],
    queryFn: () => api.get<Refund>(`/service/requests/${id}/refund-context`),
  });
  if (!q.data) return null;
  const r = q.data;
  return (
    <Card title={t("service.refund.title")}>
      <Alert tone="warning">{t("service.refund.note")}</Alert>
      {r.booking && (
        <p className="mt-3 text-sm">
          {t("service.refund.booking")}: {r.booking.unitLabel ?? "—"} · {r.booking.status} ·{" "}
          {when(r.booking.bookedAt)}
        </p>
      )}
      <h3 className="mt-3 text-sm font-semibold">{t("service.refund.terms")}</h3>
      {r.cancellationTerms.length ? (
        <ul className="text-sm">
          {r.cancellationTerms.map((c, i) => (
            <li key={i} className="mt-1">
              <q>{c.quote}</q>{" "}
              <span className="text-xs text-slate-500">
                ({t("service.refund.page", { page: c.page })})
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">{t("service.refund.noTerms")}</p>
      )}
      <h3 className="mt-3 text-sm font-semibold">{t("service.refund.payments")}</h3>
      <ul className="text-sm">
        {r.payments.map((p, i) => (
          <li key={i}>
            {p.paidOn} · {fmt.money(p.amountMinor)} · {p.reference ?? ""}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** One request: the conversation, status, snags (with the PDF report) and refund facts. */
export function ServiceDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["service", "request", id],
    queryFn: () => api.get<Detail>(`/service/requests/${id}`),
  });
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [snag, setSnag] = useState({ room: "KITCHEN", category: "PLUMBING", description: "" });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["service"] });
  const fail = (e: unknown) =>
    toast.show(e instanceof Error ? e.message : t("errors.network"), "error");
  const send = useMutation({
    mutationFn: () =>
      api.post(`/service/requests/${id}/messages`, { body, internal, waitingOnBuyer: waiting }),
    onSuccess: () => {
      setBody("");
      toast.show(t("service.sent"), "success");
      refresh();
    },
    onError: fail,
  });
  const patch = useMutation({
    mutationFn: (status: string) => api.patch(`/service/requests/${id}`, { status }),
    onSuccess: refresh,
    onError: fail,
  });
  const rate = useMutation({
    mutationFn: (score: number) => api.post(`/service/requests/${id}/csat`, { score }),
    onSuccess: refresh,
    onError: fail,
  });
  const addSnag = useMutation({
    mutationFn: () => api.post(`/service/requests/${id}/snags`, snag),
    onSuccess: () => {
      setSnag({ ...snag, description: "" });
      toast.show(t("service.snagAdded"), "success");
      refresh();
    },
    onError: fail,
  });
  const setSnagStatus = useMutation({
    mutationFn: (v: { id: string; status: string }) =>
      api.patch(`/service/snags/${v.id}`, { status: v.status }),
    onSuccess: refresh,
    onError: fail,
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const manage = can("service_desk.manage");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`${d.reference} · ${d.subject}`}
        intro={`${d.contactName} · ${t(`service.categoryValue.${d.category}`)} · ${t(`service.statusValue.${d.status}`)} · ${t("service.promised")}: ${when(d.dueAt)}`}
      />
      {d.flagged && (
        <Alert tone="error">{t("service.complaintNote", { terms: d.flagTerms.join(", ") })}</Alert>
      )}
      {d.description && (
        <Card>
          <p className="text-sm whitespace-pre-wrap">{d.description}</p>
        </Card>
      )}
      <Card title={t("service.messages")}>
        <ol className="flex flex-col gap-3">
          {d.messages.map((m) => (
            <li
              key={m.id}
              className={`rounded-md border p-3 text-sm ${m.internal ? "border-amber-300 bg-amber-50 dark:bg-amber-900/20" : "border-slate-200 dark:border-slate-800"}`}
            >
              <p className="text-xs text-slate-500">
                {m.authorName ?? m.author} · {when(m.createdAt)}
                {m.deliveryStatus && ` · ${t("service.delivery", { status: m.deliveryStatus })}`}
              </p>
              <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
        {manage && (
          <form
            className="mt-4 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (body.trim()) send.mutate();
            }}
          >
            <TextArea
              label={t("service.reply")}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
              maxLength={4000}
            />
            <Checkbox
              label={t("service.internal")}
              checked={internal}
              onChange={(e) => setInternal(e.target.checked)}
            />
            <Checkbox
              label={t("service.waiting")}
              checked={waiting}
              disabled={internal}
              onChange={(e) => setWaiting(e.target.checked)}
            />
            <Button type="submit" size="sm" className="self-start" disabled={send.isPending}>
              {t("service.send")}
            </Button>
          </form>
        )}
      </Card>
      {manage && (
        <Card title={t("service.setStatus")}>
          <div className="flex flex-wrap gap-2">
            {(["OPEN", "WAITING_ON_BUYER", "RESOLVED", "CLOSED"] as const).map((s) => (
              <Button
                key={s}
                size="sm"
                variant={d.status === s ? "primary" : "secondary"}
                onClick={() => patch.mutate(s)}
              >
                {t(`service.statusValue.${s}`)}
              </Button>
            ))}
          </div>
          {d.csatScore !== null ? (
            <p className="mt-3 text-sm">{t("service.rating", { score: d.csatScore })}</p>
          ) : (
            ["RESOLVED", "CLOSED"].includes(d.status) && (
              <div className="mt-3 flex items-center gap-2 text-sm">
                <span>{t("service.recordRating")}</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Button key={n} size="sm" variant="ghost" onClick={() => rate.mutate(n)}>
                    {n}
                  </Button>
                ))}
              </div>
            )
          )}
        </Card>
      )}
      <Card
        title={t("service.snags")}
        actions={
          <a
            href={`/api/v1/service/requests/${id}/snags.pdf`}
            className="text-sm font-medium text-brand-700 underline dark:text-brand-400"
            target="_blank"
            rel="noreferrer"
          >
            {t("service.snagPdf")}
          </a>
        }
      >
        {d.snags.length === 0 ? (
          <p className="text-sm text-slate-500">{t("service.noSnags")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {d.snags.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 p-2 text-sm dark:border-slate-800"
              >
                <span>
                  <strong>{t(`service.roomValue.${s.room as (typeof SNAG_ROOMS)[number]}`)}</strong>{" "}
                  ·{" "}
                  {t(`service.snagCategoryValue.${s.category as (typeof SNAG_CATEGORIES)[number]}`)}{" "}
                  · {s.description}{" "}
                  <span className="text-xs text-slate-500">
                    {t("service.photos", {
                      before: s.beforeDocumentIds.length,
                      after: s.afterDocumentIds.length,
                    })}
                  </span>
                </span>
                {can("snags.manage") ? (
                  <Select
                    label={t("service.status")}
                    value={s.status}
                    onChange={(e) => setSnagStatus.mutate({ id: s.id, status: e.target.value })}
                    options={SNAG_STATUSES.map((x) => ({
                      value: x,
                      label: t(`service.snagStatus.${x}`),
                    }))}
                  />
                ) : (
                  <Badge>{t(`service.snagStatus.${s.status}`)}</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
        {can("snags.manage") && (
          <form
            className="mt-4 grid gap-3 md:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              addSnag.mutate();
            }}
          >
            <Select
              label={t("service.room")}
              value={snag.room}
              onChange={(e) => setSnag({ ...snag, room: e.target.value })}
              options={SNAG_ROOMS.map((r) => ({ value: r, label: t(`service.roomValue.${r}`) }))}
            />
            <Select
              label={t("service.snagCategory")}
              value={snag.category}
              onChange={(e) => setSnag({ ...snag, category: e.target.value })}
              options={SNAG_CATEGORIES.map((c) => ({
                value: c,
                label: t(`service.snagCategoryValue.${c}`),
              }))}
            />
            <Input
              label={t("service.snagDescription")}
              value={snag.description}
              onChange={(e) => setSnag({ ...snag, description: e.target.value })}
              required
            />
            <Button type="submit" size="sm" className="self-start" disabled={addSnag.isPending}>
              {t("service.addSnag")}
            </Button>
          </form>
        )}
      </Card>
      {manage && d.category === "CANCELLATION_OR_REFUND_REQUEST" && <RefundCard id={id} />}
    </div>
  );
}

/** Reply targets, hours, handover rule, service email and reference letters. */
export function ServiceSettingsPage() {
  const q = useQuery({
    queryKey: ["service", "settings"],
    queryFn: () => api.get<Settings>("/service/settings"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <ServiceSettingsForm initial={q.data} />;
}

function ServiceSettingsForm({ initial }: { initial: Settings }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const toast = useToast();
  const [s, setS] = useState<Settings>(initial);
  const [holidays, setHolidays] = useState(initial.holidays.join("\n"));
  const save = useMutation({
    mutationFn: () =>
      api.put("/service/settings", {
        ...s,
        holidays: holidays.split(/\s+/).filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h)),
      }),
    onSuccess: () => toast.show(t("common.saved"), "success"),
    onError: (e) => toast.show(e instanceof Error ? e.message : t("errors.network"), "error"),
  });
  const edit = can("service_desk.manage");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={t("service.settings.title")} intro={t("service.settings.intro")} />
      <Card>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <fieldset className="grid gap-3 md:grid-cols-2" disabled={!edit}>
            <legend className="mb-2 text-sm font-semibold">{t("service.settings.targets")}</legend>
            {SERVICE_CATEGORIES.map((c) => (
              <Input
                key={c}
                label={t(`service.categoryValue.${c}`)}
                type="number"
                min={1}
                max={720}
                value={String(s.targets[c] ?? "")}
                onChange={(e) =>
                  setS({ ...s, targets: { ...s.targets, [c]: Number(e.target.value) } })
                }
              />
            ))}
          </fieldset>
          <Checkbox
            label={t("service.settings.blockHandover")}
            checked={s.blockHandoverOnSnags}
            disabled={!edit}
            onChange={(e) => setS({ ...s, blockHandoverOnSnags: e.target.checked })}
          />
          <Input
            label={t("service.settings.serviceEmail")}
            type="email"
            value={s.serviceEmail ?? ""}
            disabled={!edit}
            onChange={(e) => setS({ ...s, serviceEmail: e.target.value || null })}
          />
          <Input
            label={t("service.settings.prefix")}
            hint={t("service.settings.prefixHint")}
            value={s.referencePrefix}
            disabled={!edit}
            maxLength={3}
            onChange={(e) => setS({ ...s, referencePrefix: e.target.value.toUpperCase() })}
          />
          <TextArea
            label={t("service.settings.holidays")}
            value={holidays}
            disabled={!edit}
            onChange={(e) => setHolidays(e.target.value)}
            rows={4}
          />
          {edit && (
            <Button type="submit" className="self-start" disabled={save.isPending}>
              {t("common.save")}
            </Button>
          )}
        </form>
      </Card>
    </div>
  );
}
