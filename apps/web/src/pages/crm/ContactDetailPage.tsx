import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  type ActivityDto,
  type CanContactDto,
  CONSENT_STATUSES,
  CONTACT_CHANNELS,
  CONTACT_PURPOSES,
  type ConsentRecordDto,
  type ContactDto,
  type ContactSummaryDto,
  type DealDto,
  ENQUIRY_PURPOSES,
  type EnquiryDto,
  type Paged,
  FORMS_OF_ADDRESS,
  SUPPORTED_LOCALES,
  type TaskDto,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import {
  RequirementFields,
  requirementFromDraft,
  useRequirementDraft,
} from "../../crm/RequirementForm.tsx";
import {
  Badge,
  Disclosure,
  Facts,
  TextArea,
  TextLink,
  useMemberOptions,
  useRun,
} from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { TasksList, NewTaskForm } from "./TasksPage.tsx";
import { SendMessageCard } from "../../notify/SendMessageCard.tsx";
import { CallWithAi } from "../../voice/CallWithAi.tsx";

/** Which channels may be used right now, and why not. One central check (canContact). */
function ConsentPanel({ contact }: { contact: ContactDto }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const { can } = useSession();
  const run = useRun();
  const id = contact.id;
  const pairs = CONTACT_CHANNELS.flatMap((channel) =>
    CONTACT_PURPOSES.map((purpose) => ({ channel, purpose })),
  );
  const checks = useQueries({
    queries: pairs.map((p) => ({
      queryKey: ["crm", "contact", id, "can-contact", p.channel, p.purpose],
      queryFn: () =>
        api.get<CanContactDto>(
          `/crm/contacts/${id}/can-contact?channel=${p.channel}&purpose=${p.purpose}`,
        ),
    })),
  });
  const history = useQuery({
    queryKey: ["crm", "contact", id, "consents"],
    queryFn: () => api.get<ConsentRecordDto[]>(`/crm/contacts/${id}/consents`),
  });
  const [form, setForm] = useState({
    channel: "WHATSAPP",
    purpose: "MARKETING",
    status: "GRANTED",
    source: "",
    evidence: "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const refresh = [["crm", "contact", id]] as const;
  const decision = (channel: string, purpose: string) => {
    const i = pairs.findIndex((p) => p.channel === channel && p.purpose === purpose);
    const q = checks[i]!;
    if (q.isPending) return <span className="text-ink-muted">…</span>;
    if (q.isError || !q.data) return <span className="text-ink-muted">—</span>;
    return q.data.allowed ? (
      <Badge tone="green">{t("crm.consent.allowed")}</Badge>
    ) : (
      <span className="flex flex-col gap-0.5">
        <Badge tone="red">{t("crm.consent.blocked")}</Badge>
        <span className="text-xs text-ink-muted ">
          {enumT("reason", q.data.reason)}
          {q.data.nextAllowedAt &&
            ` · ${t("crm.consent.nextAllowed", { time: fmt.dateTime(q.data.nextAllowedAt) })}`}
        </span>
      </span>
    );
  };
  return (
    <Card title={t("crm.consent.title")}>
      <p className="mb-3 text-sm text-ink-muted ">{t("crm.consent.intro")}</p>
      {contact.optedOutAll && (
        <Alert tone="warning">
          {t("crm.consent.optedOutAt", { time: fmt.dateTime(contact.optedOutAt) })}
        </Alert>
      )}
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm" data-testid="consent-grid">
          <caption className="sr-only">{t("crm.consent.title")}</caption>
          <thead>
            <tr className="border-b border-border ">
              <th scope="col" className="py-2 pr-4 text-left font-medium">
                {t("crm.consent.channel")}
              </th>
              {CONTACT_PURPOSES.map((p) => (
                <th key={p} scope="col" className="py-2 pr-4 text-left font-medium">
                  {enumT("purpose", p)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CONTACT_CHANNELS.map((c) => (
              <tr key={c} className="border-b border-border ">
                <th scope="row" className="py-2 pr-4 text-left font-medium">
                  {enumT("channel", c)}
                </th>
                {CONTACT_PURPOSES.map((p) => (
                  <td key={p} className="py-2 pr-4">
                    {decision(c, p)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can("crm.consent.record") && (
        <div className="mt-4 flex flex-col gap-3">
          <Disclosure label={t("crm.consent.record")}>
            {(close) => (
              <form
                className="grid grid-cols-1 gap-3 md:grid-cols-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () => api.post(`/crm/contacts/${id}/consents`, form),
                    t("crm.consent.recorded"),
                    refresh,
                  ).then((ok) => ok && close());
                }}
              >
                <Select
                  label={t("crm.consent.channel")}
                  value={form.channel}
                  onChange={set("channel")}
                  options={enumOptions("channel", CONTACT_CHANNELS)}
                />
                <Select
                  label={t("crm.consent.purpose")}
                  value={form.purpose}
                  onChange={set("purpose")}
                  options={enumOptions("purpose", CONTACT_PURPOSES)}
                />
                <Select
                  label={t("crm.consent.status")}
                  value={form.status}
                  onChange={set("status")}
                  options={enumOptions("consentStatus", CONSENT_STATUSES)}
                />
                <Input
                  label={t("crm.consent.source")}
                  placeholder={t("crm.consent.sourceExample")}
                  required
                  minLength={2}
                  value={form.source}
                  onChange={set("source")}
                />
                <div className="md:col-span-2">
                  <Input
                    label={t("crm.consent.evidence")}
                    placeholder={t("crm.consent.evidenceExample")}
                    required
                    minLength={3}
                    value={form.evidence}
                    onChange={set("evidence")}
                  />
                </div>
                <div>
                  <Button type="submit">{t("crm.consent.save")}</Button>
                </div>
              </form>
            )}
          </Disclosure>
          {!contact.optedOutAll && (
            <div>
              <ConfirmButton
                variant="secondary"
                size="sm"
                question={t("crm.consent.optOutConfirm")}
                onConfirm={() =>
                  void run(
                    () =>
                      api.post(`/crm/contacts/${id}/opt-out`, {
                        evidence: t("crm.consent.optOutEvidence"),
                      }),
                    t("crm.consent.optedOut"),
                    refresh,
                  )
                }
              >
                {t("crm.consent.optOut")}
              </ConfirmButton>
            </div>
          )}
        </div>
      )}
      <h3 className="mt-6 mb-2 font-medium">{t("crm.consent.history")}</h3>
      {history.isPending ? (
        <Spinner />
      ) : history.isError ? (
        <ErrorState error={history.error} />
      ) : (
        <Table
          caption={t("crm.consent.history")}
          captionHidden
          rows={history.data}
          rowKey={(r) => r.id}
          empty={t("crm.consent.none")}
          columns={[
            { key: "when", header: t("crm.consent.when"), cell: (r) => fmt.dateTime(r.recordedAt) },
            {
              key: "channel",
              header: t("crm.consent.channel"),
              cell: (r) => enumT("channel", r.channel),
            },
            {
              key: "purpose",
              header: t("crm.consent.purpose"),
              cell: (r) => enumT("purpose", r.purpose),
            },
            {
              key: "status",
              header: t("crm.consent.status"),
              cell: (r) => (
                <Badge tone={r.status === "GRANTED" ? "green" : "red"}>
                  {enumT("consentStatus", r.status)}
                </Badge>
              ),
            },
            {
              key: "how",
              header: t("crm.consent.how"),
              cell: (r) => (
                <span className="text-xs">
                  {r.source} — {r.evidence}
                </span>
              ),
            },
          ]}
        />
      )}
    </Card>
  );
}

export function Timeline({ path, queryKey }: { path: string; queryKey: readonly unknown[] }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const items = useQuery({
    queryKey,
    queryFn: () => api.get<ActivityDto[]>(path),
  });
  if (items.isPending) return <Spinner />;
  if (items.isError) return <ErrorState error={items.error} onRetry={() => void items.refetch()} />;
  if (!items.data.length)
    return <p className="text-sm text-ink-muted">{t("crm.timeline.empty")}</p>;
  return (
    <ol className="flex flex-col gap-3" data-testid="timeline">
      {items.data.map((a) => (
        <li key={a.id} className="border-l-2 border-border pl-3 ">
          <p className="text-xs text-ink-muted">
            {fmt.dateTime(a.occurredAt)} · {enumT("activity", a.type)}
            {a.actorName ? ` · ${a.actorName}` : ""}
          </p>
          {a.body && <p className="text-sm whitespace-pre-wrap">{a.body}</p>}
        </li>
      ))}
    </ol>
  );
}

export function NoteForm({
  target,
  invalidate,
}: {
  target: { contactId?: string; dealId?: string; enquiryId?: string };
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const run = useRun();
  const [type, setType] = useState<"NOTE" | "CALL_LOG">("NOTE");
  const [body, setBody] = useState("");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () => api.post("/crm/activities", { type, body, ...target }),
          t("crm.timeline.added"),
          invalidate,
        ).then((ok) => ok && setBody(""));
      }}
    >
      <Select
        label={t("crm.timeline.kind")}
        value={type}
        onChange={(e) => setType(e.target.value as "NOTE" | "CALL_LOG")}
        options={[
          { value: "NOTE", label: t("crm.enums.activity.NOTE") },
          { value: "CALL_LOG", label: t("crm.enums.activity.CALL_LOG") },
        ]}
      />
      <TextArea
        label={t("crm.timeline.text")}
        hint={t("crm.common.noAadhaar")}
        required
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <div>
        <Button type="submit" size="sm">
          {t("crm.timeline.add")}
        </Button>
      </div>
    </form>
  );
}

export function NewEnquiryForm({
  contactId,
  onCreated,
}: {
  contactId: string;
  onCreated: (e: EnquiryDto) => void;
}) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const [purpose, setPurpose] = useState("BUY_SELF_USE");
  const [draft, setDraft] = useRequirementDraft();
  const action = useAction(async () => {
    const created = await api.post<EnquiryDto>("/crm/enquiries", {
      contactId,
      purpose,
      requirement: requirementFromDraft(draft),
    });
    onCreated(created);
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && <Alert tone="error">{action.error}</Alert>}
      <Select
        label={t("crm.enquiries.purpose")}
        value={purpose}
        onChange={(e) => setPurpose(e.target.value)}
        options={enumOptions("enquiryPurpose", ENQUIRY_PURPOSES)}
      />
      <RequirementFields
        draft={draft}
        onChange={setDraft}
        rent={purpose === "RENT" || purpose === "LET_OUT"}
      />
      <div>
        <Button type="submit" loading={action.busy}>
          {t("crm.enquiries.create")}
        </Button>
      </div>
    </form>
  );
}

function EditContact({ contact, close }: { contact: ContactDto; close: () => void }) {
  const { t } = useTranslation();
  const run = useRun();
  const [form, setForm] = useState({
    name: contact.name,
    city: contact.city ?? "",
    notes: contact.notes ?? "",
    tags: contact.tags.join(", "),
    preferredLocale: contact.preferredLocale,
    formOfAddress: contact.formOfAddress ?? "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.patch(`/crm/contacts/${contact.id}`, {
              name: form.name,
              city: form.city || null,
              notes: form.notes || null,
              preferredLocale: form.preferredLocale,
              formOfAddress: (form.formOfAddress || null) as ContactDto["formOfAddress"],
              tags: form.tags
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean),
            }),
          t("common.saved"),
          [
            ["crm", "contact", contact.id],
            ["crm", "contacts"],
          ],
        ).then((ok) => ok && close());
      }}
    >
      <Input label={t("crm.contacts.name")} required value={form.name} onChange={set("name")} />
      <Input label={t("crm.contacts.city")} value={form.city} onChange={set("city")} />
      <Select
        label={t("crm.contacts.language")}
        value={form.preferredLocale}
        onChange={set("preferredLocale")}
        options={SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName }))}
      />
      <Select
        label={t("crm.contacts.formOfAddress")}
        hint={t("crm.contacts.formOfAddressHint")}
        value={form.formOfAddress}
        onChange={set("formOfAddress")}
        options={[
          { value: "", label: t("crm.enums.formOfAddress.UNKNOWN") },
          ...FORMS_OF_ADDRESS.map((v) => ({ value: v, label: t(`crm.enums.formOfAddress.${v}`) })),
        ]}
      />
      <Input
        label={t("crm.contacts.tags")}
        hint={t("crm.common.commaHint")}
        value={form.tags}
        onChange={set("tags")}
      />
      <div className="md:col-span-2">
        <TextArea
          label={t("crm.contacts.notes")}
          hint={t("crm.common.noAadhaar")}
          value={form.notes}
          onChange={set("notes")}
        />
      </div>
      <div>
        <Button type="submit">{t("common.save")}</Button>
      </div>
    </form>
  );
}

/** Assign to another person (reason required) or share with a colleague. */
export function AssignForm({
  path,
  invalidate,
  allowShare,
}: {
  path: string;
  invalidate: ReadonlyArray<readonly unknown[]>;
  allowShare?: boolean;
}) {
  const { t } = useTranslation();
  const run = useRun();
  const options = useMemberOptions("");
  const [owner, setOwner] = useState("");
  const [reason, setReason] = useState("");
  const [shareWith, setShareWith] = useState("");
  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => api.post(`${path}/assign`, { ownerUserId: owner || null, reason }),
            t("crm.assign.done"),
            invalidate,
          ).then((ok) => ok && setReason(""));
        }}
      >
        <Select
          label={t("crm.assign.to")}
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          options={options}
        />
        <Input
          label={t("crm.assign.reason")}
          required
          minLength={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div>
          <Button type="submit" size="sm">
            {t("crm.assign.submit")}
          </Button>
        </div>
      </form>
      {allowShare && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!shareWith) return;
            void run(
              () => api.post(`${path}/share`, { userId: shareWith }),
              t("crm.assign.shared"),
              invalidate,
            );
          }}
        >
          <Select
            label={t("crm.assign.shareWith")}
            value={shareWith}
            onChange={(e) => setShareWith(e.target.value)}
            options={options}
          />
          <div>
            <Button type="submit" size="sm" variant="secondary">
              {t("crm.assign.share")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function MergeForm({ contact }: { contact: ContactDto }) {
  const { t } = useTranslation();
  const run = useRun();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const results = useQuery({
    queryKey: ["crm", "contacts", "merge-search", search],
    queryFn: () =>
      api.get<Paged<ContactSummaryDto>>(`/crm/contacts?limit=10&q=${encodeURIComponent(search)}`),
    enabled: search.length >= 2,
  });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-muted ">{t("crm.merge.intro")}</p>
      <form
        role="search"
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q.trim());
        }}
      >
        <Input label={t("crm.merge.find")} value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" variant="secondary" size="sm">
          {t("crm.common.searchButton")}
        </Button>
      </form>
      {results.data && (
        <ul className="flex flex-col gap-2">
          {results.data.items
            .filter((c) => c.id !== contact.id)
            .map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {c.name} · {c.primaryPhone ?? "—"}
                </span>
                <ConfirmButton
                  size="sm"
                  variant="secondary"
                  question={t("crm.merge.confirm", { other: c.name, kept: contact.name })}
                  onConfirm={() =>
                    void run(
                      () => api.post(`/crm/contacts/${contact.id}/merge`, { mergeContactId: c.id }),
                      t("crm.merge.done"),
                      [
                        ["crm", "contact", contact.id],
                        ["crm", "contacts"],
                      ],
                    )
                  }
                >
                  {t("crm.merge.button")}
                </ConfirmButton>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Local testing only (ENABLE_TEST_CONTACT_DELETE, never in production): an owner deletes the
 * person and all their history, so one test number starts again as a new lead.
 */
function TestDeleteCard({ contact }: { contact: ContactDto }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const on = useQuery({
    queryKey: ["crm", "testing", "contact-delete"],
    queryFn: () => api.get<{ enabled: boolean }>("/crm/testing/contact-delete"),
    staleTime: 60_000,
  });
  const remove = useAction(async () => {
    await api.delete(`/crm/contacts/${contact.id}/testing`);
    // The person is gone: drop their page's data instead of asking for it again (404s).
    queryClient.removeQueries({ queryKey: ["crm", "contact", contact.id] });
    void navigate("/contacts");
    await queryClient.invalidateQueries({ queryKey: ["crm"] });
  });
  if (!on.data?.enabled) return null;
  return (
    <Card title={t("crm.testDelete.title")}>
      <p className="mb-4 text-sm">{t("crm.testDelete.intro")}</p>
      {remove.error && (
        <div className="mb-4">
          <Alert tone="error">{remove.error}</Alert>
        </div>
      )}
      <ConfirmButton
        variant="danger"
        loading={remove.busy}
        question={t("crm.testDelete.confirm", { name: contact.name })}
        onConfirm={() => remove.run()}
      >
        {t("crm.testDelete.button")}
      </ConfirmButton>
    </Card>
  );
}

export function ContactDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const { can } = useSession();
  const contact = useQuery({
    queryKey: ["crm", "contact", id],
    queryFn: () => api.get<ContactDto>(`/crm/contacts/${id}`),
  });
  const enquiries = useQuery({
    queryKey: ["crm", "contact", id, "enquiries"],
    queryFn: () => api.get<Paged<EnquiryDto>>(`/crm/enquiries?contactId=${id}&limit=50`),
  });
  const deals = useQuery({
    queryKey: ["crm", "contact", id, "deals"],
    queryFn: () => api.get<Paged<DealDto>>(`/crm/deals?contactId=${id}&limit=50`),
    enabled: can("crm.deals.view"),
  });
  const tasks = useQuery({
    queryKey: ["crm", "contact", id, "tasks"],
    queryFn: () => api.get<TaskDto[]>(`/crm/tasks?scope=ALL_OPEN&contactId=${id}`),
  });
  if (contact.isPending) return <Spinner />;
  if (contact.isError)
    return <ErrorState error={contact.error} onRetry={() => void contact.refetch()} />;
  const c = contact.data;
  const refresh = [["crm", "contact", id]] as const;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={c.name} intro={t("crm.contacts.detailIntro")} />
      {c.mergedIntoId && (
        <Alert tone="warning">
          {t("crm.contacts.mergedInto")}{" "}
          <TextLink to={`/contacts/${c.mergedIntoId}`}>{t("crm.contacts.openKept")}</TextLink>
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title={t("crm.contacts.details")}>
            <Facts
              items={[
                [t("crm.contacts.phones"), c.phones.map((p) => p.e164).join(", ")],
                [t("crm.contacts.emails"), c.emails.map((e) => e.email).join(", ") || "—"],
                [
                  t("crm.contacts.language"),
                  SUPPORTED_LOCALES.find((l) => l.code === c.preferredLocale)?.nativeName ??
                    c.preferredLocale,
                ],
                [
                  t("crm.contacts.formOfAddress"),
                  t(`crm.enums.formOfAddress.${c.formOfAddress ?? "UNKNOWN"}`),
                ],
                [t("crm.contacts.city"), c.city ?? "—"],
                [
                  t("crm.contacts.types"),
                  c.types.map((x) => enumT("contactType", x)).join(", ") || "—",
                ],
                [t("crm.contacts.tags"), c.tags.join(", ") || "—"],
                [
                  t("crm.contacts.source"),
                  `${enumT("source", c.source)}${c.sourceDetail ? ` · ${c.sourceDetail}` : ""}`,
                ],
                [t("crm.contacts.owner"), c.ownerName ?? t("crm.common.nobody")],
                [
                  t("crm.contacts.nri"),
                  c.isNri ? `${t("common.yes")} ${c.country ?? ""}` : t("common.no"),
                ],
                [t("crm.common.created"), fmt.dateTime(c.createdAt)],
              ]}
            />
            {c.notes && <p className="mt-3 text-sm whitespace-pre-wrap">{c.notes}</p>}
            {can("crm.contacts.edit") && !c.mergedIntoId && (
              <div className="mt-4">
                <Disclosure label={t("crm.contacts.edit")}>
                  {(close) => <EditContact contact={c} close={close} />}
                </Disclosure>
              </div>
            )}
          </Card>
          <ConsentPanel contact={c} />
          {can("messages.send") && !c.mergedIntoId && <SendMessageCard contactId={c.id} />}
          {can("voice.call") && !c.mergedIntoId && <CallWithAi contactId={c.id} />}
          <Card title={t("crm.enquiries.title")}>
            {enquiries.data && (
              <Table
                caption={t("crm.enquiries.title")}
                captionHidden
                rows={enquiries.data.items}
                rowKey={(e) => e.id}
                empty={t("crm.enquiries.empty")}
                columns={[
                  {
                    key: "purpose",
                    header: t("crm.enquiries.purpose"),
                    cell: (e) => (
                      <TextLink to={`/enquiries/${e.id}`}>
                        {enumT("enquiryPurpose", e.purpose)}
                      </TextLink>
                    ),
                  },
                  {
                    key: "status",
                    header: t("crm.enquiries.status"),
                    cell: (e) => <Badge>{enumT("enquiryStatus", e.status)}</Badge>,
                  },
                  {
                    key: "budget",
                    header: t("crm.enquiries.budget"),
                    cell: (e) =>
                      `${fmt.words(e.requirement.budgetMinMinor)} – ${fmt.words(e.requirement.budgetMaxMinor)}`,
                  },
                  {
                    key: "created",
                    header: t("crm.common.created"),
                    cell: (e) => fmt.date(e.createdAt.slice(0, 10)),
                  },
                ]}
              />
            )}
            {can("crm.contacts.edit") && !c.mergedIntoId && (
              <div className="mt-4">
                <Disclosure label={t("crm.enquiries.new")}>
                  {(close) => (
                    <NewEnquiryForm
                      contactId={c.id}
                      onCreated={() => {
                        close();
                        void enquiries.refetch();
                      }}
                    />
                  )}
                </Disclosure>
              </div>
            )}
          </Card>
          {can("crm.deals.view") && (
            <Card title={t("crm.deals.title")}>
              {deals.data && (
                <Table
                  caption={t("crm.deals.title")}
                  captionHidden
                  rows={deals.data.items}
                  rowKey={(d) => d.id}
                  empty={t("crm.deals.empty")}
                  columns={[
                    {
                      key: "title",
                      header: t("crm.deals.dealTitle"),
                      cell: (d) => <TextLink to={`/deals/${d.id}`}>{d.title}</TextLink>,
                    },
                    {
                      key: "value",
                      header: t("crm.deals.value"),
                      cell: (d) => fmt.words(d.valueMinor),
                    },
                    { key: "unit", header: t("crm.deals.unit"), cell: (d) => d.unitLabel ?? "—" },
                  ]}
                />
              )}
            </Card>
          )}
        </div>
        <div className="flex flex-col gap-6">
          <TestDeleteCard contact={c} />
          {can("crm.assign") && !c.mergedIntoId && (
            <Card title={t("crm.assign.title")}>
              <AssignForm path={`/crm/contacts/${c.id}`} invalidate={refresh} allowShare />
            </Card>
          )}
          <Card title={t("crm.tasks.title")}>
            {tasks.data && (
              <TasksList tasks={tasks.data} invalidate={[["crm", "contact", id, "tasks"]]} />
            )}
            {can("crm.contacts.edit") && (
              <div className="mt-3">
                <Disclosure label={t("crm.tasks.new")}>
                  {(close) => (
                    <NewTaskForm
                      target={{ contactId: c.id }}
                      onDone={() => {
                        close();
                        void tasks.refetch();
                      }}
                    />
                  )}
                </Disclosure>
              </div>
            )}
          </Card>
          <Card title={t("crm.timeline.title")}>
            {can("crm.contacts.edit") && (
              <div className="mb-4">
                <NoteForm
                  target={{ contactId: c.id }}
                  invalidate={[["crm", "contact", id, "timeline"]]}
                />
              </div>
            )}
            <Timeline
              path={`/crm/contacts/${id}/timeline`}
              queryKey={["crm", "contact", id, "timeline"]}
            />
          </Card>
          {can("crm.contacts.merge") && !c.mergedIntoId && (
            <Card title={t("crm.merge.title")}>
              <MergeForm contact={c} />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
