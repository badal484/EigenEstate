import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  CONTACT_TYPES,
  type ContactDto,
  type ContactSummaryDto,
  LEAD_SOURCES,
  SUPPORTED_LOCALES,
  type Paged,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Disclosure, TextArea, TextLink, useMemberOptions } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

const PAGE = 50;

interface Duplicate {
  contactId: string;
  visible: boolean;
  name: string | null;
}

/** Tells the person about an existing contact with the same phone, without creating a second one. */
function DuplicateNotice({ duplicate }: { duplicate: Duplicate }) {
  const { t } = useTranslation();
  return (
    <Alert tone="warning">
      {duplicate.visible ? (
        <>
          {t("crm.contacts.duplicateVisible", { name: duplicate.name ?? "" })}{" "}
          <TextLink to={`/contacts/${duplicate.contactId}`}>
            {t("crm.contacts.openExisting")}
          </TextLink>
        </>
      ) : (
        t("crm.contacts.duplicateHidden")
      )}
    </Alert>
  );
}

export function NewContactForm({ onCreated }: { onCreated: (c: ContactDto) => void }) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const { session, can } = useSession();
  const owners = useMemberOptions("");
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    preferredLocale: session?.user.locale ?? "en",
    city: "",
    source: "OTHER",
    sourceDetail: "",
    notes: "",
    isNri: false,
    ownerUserId: "",
  });
  const [types, setTypes] = useState<string[]>(["BUYER"]);
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const checkPhone = async () => {
    setDuplicate(null);
    if (form.phone.trim().length < 6) return;
    try {
      const r = await api.get<{ duplicate: Duplicate | null }>(
        `/crm/contacts/duplicate-check?phone=${encodeURIComponent(form.phone)}`,
      );
      setDuplicate(r.duplicate);
    } catch {
      // The save itself checks again.
    }
  };
  const action = useAction(async () => {
    const created = await api.post<ContactDto>("/crm/contacts", {
      name: form.name,
      phones: [{ phone: form.phone, isPrimary: true }],
      emails: form.email ? [{ email: form.email }] : [],
      types,
      preferredLocale: form.preferredLocale,
      city: form.city || null,
      source: form.source,
      sourceDetail: form.sourceDetail || null,
      notes: form.notes || null,
      isNri: form.isNri,
      ...(form.ownerUserId ? { ownerUserId: form.ownerUserId } : {}),
    });
    onCreated(created);
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  const dupFromError =
    action.errorCode === "DUPLICATE_CONTACT" ? (action.details as Duplicate | null) : null;
  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {action.error && !dupFromError && (
        <div className="md:col-span-2">
          <Alert tone="error">{action.error}</Alert>
        </div>
      )}
      {(duplicate ?? dupFromError) && (
        <div className="md:col-span-2">
          <DuplicateNotice duplicate={(duplicate ?? dupFromError)!} />
        </div>
      )}
      <Input label={t("crm.contacts.name")} required value={form.name} onChange={set("name")} />
      <Input
        label={t("crm.contacts.phone")}
        hint={t("crm.contacts.phoneHint")}
        required
        type="tel"
        value={form.phone}
        onChange={set("phone")}
        onBlur={() => void checkPhone()}
      />
      <Input
        label={t("crm.contacts.email")}
        type="email"
        value={form.email}
        onChange={set("email")}
      />
      <Select
        label={t("crm.contacts.language")}
        value={form.preferredLocale}
        onChange={set("preferredLocale")}
        options={SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName }))}
      />
      <Input label={t("crm.contacts.city")} value={form.city} onChange={set("city")} />
      <Select
        label={t("crm.contacts.source")}
        value={form.source}
        onChange={set("source")}
        options={enumOptions("source", LEAD_SOURCES)}
      />
      <Input
        label={t("crm.contacts.sourceDetail")}
        value={form.sourceDetail}
        onChange={set("sourceDetail")}
      />
      {can("crm.assign") && (
        <Select
          label={t("crm.contacts.owner")}
          hint={t("crm.contacts.ownerHint")}
          value={form.ownerUserId}
          onChange={set("ownerUserId")}
          options={owners}
        />
      )}
      <fieldset className="flex flex-col gap-2 md:col-span-2">
        <legend className="text-sm font-medium">{t("crm.contacts.types")}</legend>
        <div className="flex flex-wrap gap-4">
          {CONTACT_TYPES.map((ty) => (
            <Checkbox
              key={ty}
              label={enumOptions("contactType", [ty])[0]!.label}
              checked={types.includes(ty)}
              onChange={(e) =>
                setTypes((cur) => (e.target.checked ? [...cur, ty] : cur.filter((x) => x !== ty)))
              }
            />
          ))}
        </div>
      </fieldset>
      <div className="md:col-span-2">
        <TextArea
          label={t("crm.contacts.notes")}
          hint={t("crm.common.noAadhaar")}
          value={form.notes}
          onChange={set("notes")}
        />
      </div>
      <Checkbox
        label={t("crm.contacts.nri")}
        checked={form.isNri}
        onChange={(e) => setForm((f) => ({ ...f, isNri: e.target.checked }))}
      />
      <div className="md:col-span-2">
        <Button type="submit" loading={action.busy}>
          {t("crm.contacts.create")}
        </Button>
      </div>
    </form>
  );
}

export function ContactsPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const { can } = useSession();
  const navigate = useNavigate();
  const owners = useMemberOptions(t("crm.common.anyone"));
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [owner, setOwner] = useState("");
  const [offset, setOffset] = useState(0);
  const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
  if (search) params.set("q", search);
  if (type) params.set("type", type);
  if (owner) params.set("ownerUserId", owner);
  const list = useQuery({
    queryKey: ["crm", "contacts", params.toString()],
    queryFn: () => api.get<Paged<ContactSummaryDto>>(`/crm/contacts?${params}`),
  });
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title={t("crm.contacts.title")}
        intro={t("crm.contacts.intro")}
        actions={
          can("crm.export") ? (
            <TextLink to="/data">{t("crm.contacts.importExport")}</TextLink>
          ) : undefined
        }
      />
      {can("crm.contacts.edit") && (
        <Card>
          <Disclosure label={t("crm.contacts.new")}>
            {() => <NewContactForm onCreated={(c) => void navigate(`/contacts/${c.id}`)} />}
          </Disclosure>
        </Card>
      )}
      <Card>
        <form
          role="search"
          className="mb-4 grid grid-cols-1 items-end gap-3 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            setOffset(0);
            setSearch(q.trim());
          }}
        >
          <Input
            label={t("crm.contacts.search")}
            placeholder={t("crm.contacts.searchHint")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Select
            label={t("crm.contacts.type")}
            value={type}
            onChange={(e) => {
              setOffset(0);
              setType(e.target.value);
            }}
            options={enumOptions("contactType", CONTACT_TYPES, t("crm.common.all"))}
          />
          {can("crm.records.view_all") && (
            <Select
              label={t("crm.contacts.owner")}
              value={owner}
              onChange={(e) => {
                setOffset(0);
                setOwner(e.target.value);
              }}
              options={owners}
            />
          )}
          <div>
            <Button type="submit" variant="secondary">
              {t("crm.common.searchButton")}
            </Button>
          </div>
        </form>
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <>
            <Table
              caption={t("crm.contacts.title")}
              captionHidden
              rows={list.data.items}
              rowKey={(c) => c.id}
              empty={t("crm.contacts.empty")}
              columns={[
                {
                  key: "name",
                  header: t("crm.contacts.name"),
                  cell: (c) => (
                    <div className="flex flex-col">
                      <TextLink to={`/contacts/${c.id}`}>{c.name}</TextLink>
                      {c.optedOutAll && <Badge tone="red">{t("crm.contacts.optedOut")}</Badge>}
                    </div>
                  ),
                },
                {
                  key: "phone",
                  header: t("crm.contacts.phone"),
                  cell: (c) => c.primaryPhone ?? "—",
                },
                { key: "city", header: t("crm.contacts.city"), cell: (c) => c.city ?? "—" },
                {
                  key: "types",
                  header: t("crm.contacts.types"),
                  cell: (c) => c.types.map((x) => enumT("contactType", x)).join(", ") || "—",
                },
                { key: "owner", header: t("crm.contacts.owner"), cell: (c) => c.ownerName ?? "—" },
                {
                  key: "source",
                  header: t("crm.contacts.source"),
                  cell: (c) => enumT("source", c.source),
                },
                {
                  key: "created",
                  header: t("crm.common.created"),
                  cell: (c) => fmt.dateTime(c.createdAt),
                },
              ]}
            />
            <Pager total={list.data.total} offset={offset} pageSize={PAGE} onChange={setOffset} />
          </>
        )}
      </Card>
    </div>
  );
}

export function Pager({
  total,
  offset,
  pageSize,
  onChange,
}: {
  total: number;
  offset: number;
  pageSize: number;
  onChange: (offset: number) => void;
}) {
  const { t } = useTranslation();
  if (total <= pageSize) return null;
  return (
    <nav aria-label={t("crm.common.pages")} className="mt-3 flex items-center gap-3 text-sm">
      <Button
        size="sm"
        variant="secondary"
        disabled={offset === 0}
        onClick={() => onChange(Math.max(0, offset - pageSize))}
      >
        {t("crm.common.previous")}
      </Button>
      <span>
        {t("crm.common.showing", {
          from: offset + 1,
          to: Math.min(total, offset + pageSize),
          total,
        })}
      </span>
      <Button
        size="sm"
        variant="secondary"
        disabled={offset + pageSize >= total}
        onClick={() => onChange(offset + pageSize)}
      >
        {t("crm.common.next")}
      </Button>
    </nav>
  );
}
