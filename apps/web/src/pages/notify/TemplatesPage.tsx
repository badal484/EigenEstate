import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  DLT_CONTENT_TYPES,
  LOCALE_CODES,
  type TemplateVersionView,
  type TemplateView,
  VARIABLE_TYPES,
  WHATSAPP_CATEGORIES,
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
import { Badge, Disclosure, TextArea, TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { localeName, MessageText, StatusBadge } from "../../notify/common.tsx";

type EditChannel = "EMAIL" | "WHATSAPP" | "SMS";
const EDIT_CHANNELS: EditChannel[] = ["WHATSAPP", "SMS", "EMAIL"];
const TEMPLATES_KEY = ["templates"] as const;

interface Preview {
  subject: string | null;
  text: string;
  whatsappText: string | null;
  dltText: string | null;
  smsParts: number | null;
  error: string | null;
}

function NewTemplateForm() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const navigate = useNavigate();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState<"SERVICE" | "MARKETING">("SERVICE");
  const [channels, setChannels] = useState<EditChannel[]>(["WHATSAPP", "SMS", "EMAIL"]);
  const action = useAction(async () => {
    const created = await api.post<TemplateView>("/templates", {
      key,
      name,
      purpose,
      defaultChannels: channels,
      allowFallback: true,
    });
    void navigate(`/settings/templates/${created.id}`);
  });
  return (
    <form
      className="flex max-w-xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && <Alert tone="error">{action.error}</Alert>}
      <Input
        label={t("notify.templates.key")}
        hint={t("notify.templates.keyHint")}
        required
        pattern="[a-z][a-z0-9_]*"
        value={key}
        onChange={(e) => setKey(e.target.value.toLowerCase())}
      />
      <Input
        label={t("notify.templates.name")}
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Select
        label={t("notify.templates.purpose")}
        value={purpose}
        onChange={(e) => setPurpose(e.target.value as "SERVICE" | "MARKETING")}
        options={(["SERVICE", "MARKETING"] as const).map((p) => ({
          value: p,
          label: enumT("purpose", p),
        }))}
      />
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">{t("notify.templates.channels")}</legend>
        {EDIT_CHANNELS.map((c) => (
          <Checkbox
            key={c}
            label={enumT("channel", c)}
            checked={channels.includes(c)}
            onChange={(e) =>
              setChannels(e.target.checked ? [...channels, c] : channels.filter((x) => x !== c))
            }
          />
        ))}
      </fieldset>
      <div>
        <Button type="submit" loading={action.busy} disabled={!channels.length}>
          {t("notify.templates.create")}
        </Button>
      </div>
    </form>
  );
}

/** The company's message templates (starter set plus their own). */
export function TemplatesPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const { can } = useSession();
  const list = useQuery({
    queryKey: TEMPLATES_KEY,
    queryFn: () => api.get<TemplateView[]>("/templates"),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("notify.templates.title")} intro={t("notify.templates.intro")} />
      {can("templates.manage") && (
        <Card>
          <Disclosure label={t("notify.templates.new")}>{() => <NewTemplateForm />}</Disclosure>
        </Card>
      )}
      <Card>
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <Table
            caption={t("notify.templates.title")}
            captionHidden
            rows={list.data}
            rowKey={(r) => r.id}
            empty={t("notify.templates.empty")}
            columns={[
              {
                key: "name",
                header: t("notify.templates.name"),
                cell: (r) => (
                  <span className="flex flex-col">
                    <TextLink to={`/settings/templates/${r.id}`}>{r.name}</TextLink>
                    <span className="text-xs text-slate-500">{r.key}</span>
                  </span>
                ),
              },
              {
                key: "purpose",
                header: t("notify.templates.purpose"),
                cell: (r) => enumT("purpose", r.purpose),
              },
              {
                key: "status",
                header: t("notify.templates.approval"),
                cell: (r) => (
                  <span className="flex flex-wrap gap-1">
                    {r.archived && <Badge tone="slate">{t("notify.templates.archived")}</Badge>}
                    {EDIT_CHANNELS.filter((c) => r.defaultChannels.includes(c)).map((c) => {
                      const versions = r.versions.filter((v) => v.channel === c);
                      const approved = versions.filter((v) => v.status === "APPROVED").length;
                      return (
                        <Badge
                          key={c}
                          tone={
                            approved ? (approved === versions.length ? "green" : "amber") : "slate"
                          }
                        >
                          {t("notify.templates.channelCount", {
                            channel: enumT("channel", c),
                            approved,
                            total: versions.length,
                          })}
                        </Badge>
                      );
                    })}
                  </span>
                ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}

function VersionEditor({
  template,
  start,
  onDone,
}: {
  template: TemplateView;
  start: Partial<TemplateVersionView> & { channel: EditChannel; locale: string };
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const [channel, setChannel] = useState<EditChannel>(start.channel);
  const [locale, setLocale] = useState(start.locale);
  const [subject, setSubject] = useState(start.subject ?? "");
  const [body, setBody] = useState(start.body ?? "");
  const [variables, setVariables] = useState(
    start.variables ?? [{ name: "name", type: "text" as const }],
  );
  const [waCategory, setWaCategory] = useState(
    start.waCategory ?? (template.purpose === "MARKETING" ? "MARKETING" : "UTILITY"),
  );
  const [dltTemplateId, setDltTemplateId] = useState(start.dltTemplateId ?? "");
  const [dltHeader, setDltHeader] = useState(start.dltHeader ?? "");
  const [dltContentType, setDltContentType] = useState(
    start.dltContentType ?? (template.purpose === "MARKETING" ? "PROMOTIONAL" : "SERVICE_IMPLICIT"),
  );
  const [dltText, setDltText] = useState(start.dltText ?? "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const showPreview = useAction(async () => {
    setPreview(
      await api.post<Preview>("/templates/preview", {
        channel,
        locale,
        subject: channel === "EMAIL" ? subject : null,
        body,
        variables,
      }),
    );
  });
  const save = useAction(async () => {
    await api.post(`/templates/${template.id}/versions`, {
      channel,
      locale,
      body,
      variables,
      subject: channel === "EMAIL" ? subject : null,
      ...(channel === "WHATSAPP" ? { waCategory } : {}),
      ...(channel === "SMS"
        ? {
            dltTemplateId: dltTemplateId || null,
            dltHeader: dltHeader || null,
            dltContentType,
            dltText: dltText || null,
          }
        : {}),
    });
    onDone();
  });
  return (
    <form
      className="flex flex-col gap-3"
      data-testid="version-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save.run();
      }}
    >
      {save.error && <Alert tone="error">{save.error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label={t("notify.templates.channel")}
          value={channel}
          onChange={(e) => setChannel(e.target.value as EditChannel)}
          options={EDIT_CHANNELS.map((c) => ({ value: c, label: enumT("channel", c) }))}
        />
        <Select
          label={t("notify.templates.language")}
          value={locale}
          onChange={(e) => setLocale(e.target.value)}
          options={LOCALE_CODES.map((l) => ({ value: l, label: localeName(l) }))}
        />
      </div>
      {channel === "EMAIL" && (
        <Input
          label={t("notify.templates.subject")}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        />
      )}
      <TextArea
        label={t("notify.templates.body")}
        hint={t("notify.templates.bodyHint")}
        rows={6}
        required
        lang={locale}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">{t("notify.templates.variables")}</legend>
        {variables.map((v, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <Input
              label={t("notify.templates.variableName")}
              value={v.name}
              pattern="[a-zA-Z][a-zA-Z0-9_]*"
              onChange={(e) =>
                setVariables(
                  variables.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                )
              }
            />
            <Select
              label={t("notify.templates.variableType")}
              value={v.type}
              onChange={(e) =>
                setVariables(
                  variables.map((x, j) =>
                    j === i ? { ...x, type: e.target.value as (typeof VARIABLE_TYPES)[number] } : x,
                  ),
                )
              }
              options={enumOptions("variableType", VARIABLE_TYPES)}
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setVariables(variables.filter((_, j) => j !== i))}
            >
              {t("notify.templates.removeVariable")}
            </Button>
          </div>
        ))}
        <div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setVariables([...variables, { name: "", type: "text" }])}
          >
            {t("notify.templates.addVariable")}
          </Button>
        </div>
      </fieldset>
      {channel === "WHATSAPP" && (
        <Select
          label={t("notify.templates.waCategory")}
          hint={t("notify.templates.waCategoryHint")}
          value={waCategory}
          onChange={(e) => setWaCategory(e.target.value as typeof waCategory)}
          options={enumOptions("waCategory", WHATSAPP_CATEGORIES)}
        />
      )}
      {channel === "SMS" && (
        <div className="flex flex-col gap-3 rounded-md border border-slate-200 p-3 dark:border-slate-700">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t("notify.templates.dltIntro")}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input
              label={t("notify.templates.dltTemplateId")}
              inputMode="numeric"
              value={dltTemplateId}
              onChange={(e) => setDltTemplateId(e.target.value.trim())}
            />
            <Input
              label={t("notify.templates.dltHeader")}
              value={dltHeader}
              onChange={(e) => setDltHeader(e.target.value.toUpperCase())}
            />
            <Select
              label={t("notify.templates.dltContentType")}
              value={dltContentType}
              onChange={(e) => setDltContentType(e.target.value as typeof dltContentType)}
              options={enumOptions("dltContentType", DLT_CONTENT_TYPES)}
            />
          </div>
          <TextArea
            label={t("notify.templates.dltText")}
            hint={t("notify.templates.dltTextHint")}
            value={dltText}
            onChange={(e) => setDltText(e.target.value)}
          />
        </div>
      )}
      {showPreview.error && <Alert tone="error">{showPreview.error}</Alert>}
      {preview && (
        <div
          className="rounded-md bg-slate-50 p-3 dark:bg-slate-800"
          data-testid="preview"
          lang={locale}
        >
          <p className="mb-1 text-xs font-semibold text-slate-500 uppercase">
            {t("notify.templates.preview")}
          </p>
          {preview.error ? (
            <Alert tone="error">
              {t("notify.templates.previewError", { error: preview.error })}
            </Alert>
          ) : (
            <>
              {preview.subject && <p className="font-medium">{preview.subject}</p>}
              <MessageText>{preview.text}</MessageText>
              {preview.dltText && (
                <p className="mt-2 text-xs text-slate-500">
                  {t("notify.templates.dltForm", { text: preview.dltText })}
                </p>
              )}
              {preview.smsParts !== null && (
                <p className="text-xs text-slate-500">
                  {t("notify.templates.smsParts", { count: preview.smsParts })}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          loading={showPreview.busy}
          onClick={() => void showPreview.run()}
        >
          {t("notify.templates.showPreview")}
        </Button>
        <Button type="submit" loading={save.busy}>
          {t("notify.templates.saveVersion")}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

function VersionCard({
  template,
  version,
  onEdit,
  refresh,
}: {
  template: TemplateView;
  version: TemplateVersionView;
  onEdit: () => void;
  refresh: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const run = useRun();
  const { can } = useSession();
  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-slate-200 p-3 dark:border-slate-700"
      data-testid="version"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{enumT("channel", version.channel)}</span>
        <span className="text-sm text-slate-500">
          {t("notify.templates.versionN", { n: version.version })} ·{" "}
          {fmt.dateTime(version.createdAt)}
        </span>
        <StatusBadge group="templateStatus" value={version.status} />
        {version.dltMatch && version.dltMatch !== "OK" && (
          <Badge tone="red">{enumT("dltMatch", version.dltMatch)}</Badge>
        )}
      </div>
      {version.subject && <p className="font-medium">{version.subject}</p>}
      <div lang={version.locale}>
        <MessageText>{version.body}</MessageText>
      </div>
      {version.rejectionReason && (
        <Alert tone="error">
          {t("notify.templates.rejected", { reason: version.rejectionReason })}
        </Alert>
      )}
      {version.channel === "SMS" && (
        <p className="text-xs text-slate-500">
          {t("notify.templates.dltSummary", {
            id: version.dltTemplateId ?? "—",
            header: version.dltHeader ?? "—",
          })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {can("templates.manage") && (
          <Button size="sm" variant="secondary" onClick={onEdit}>
            {t("notify.templates.edit")}
          </Button>
        )}
        {can("templates.approve") && ["DRAFT", "REJECTED"].includes(version.status) && (
          <Button
            size="sm"
            onClick={() =>
              void run(
                () => api.post(`/templates/versions/${version.id}/approve`),
                version.channel === "WHATSAPP"
                  ? t("notify.templates.submitted")
                  : t("notify.templates.approved"),
                refresh,
              )
            }
          >
            {version.channel === "WHATSAPP"
              ? t("notify.templates.submit")
              : t("notify.templates.approve")}
          </Button>
        )}
        {can("templates.manage") && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void run(
                () => api.post(`/templates/versions/${version.id}/test`),
                t("notify.templates.testSent"),
              )
            }
          >
            {t("notify.templates.test")}
          </Button>
        )}
      </div>
      {template.archived && (
        <p className="text-xs text-slate-500">{t("notify.templates.archivedNote")}</p>
      )}
    </div>
  );
}

/** One template: its text per channel and language, approvals, and a live preview. */
export function TemplateDetailPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const enumT = useEnumT();
  const run = useRun();
  const client = useQueryClient();
  const { can } = useSession();
  const key = [...TEMPLATES_KEY, id] as const;
  const q = useQuery({ queryKey: key, queryFn: () => api.get<TemplateView>(`/templates/${id}`) });
  const [locale, setLocale] = useState("en");
  const [editing, setEditing] = useState<{
    channel: EditChannel;
    version?: TemplateVersionView;
  } | null>(null);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const tpl = q.data;
  const locales = [...new Set(["en", "hi", ...tpl.versions.map((v) => v.locale)])];
  const refresh = [key, TEMPLATES_KEY];
  const done = () => {
    setEditing(null);
    void Promise.all(refresh.map((k) => client.invalidateQueries({ queryKey: k })));
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={tpl.name}
        intro={`${tpl.key} · ${enumT("purpose", tpl.purpose)}`}
        actions={
          can("templates.manage") ? (
            <Button
              variant="secondary"
              onClick={() =>
                void run(
                  () => api.post(`/templates/${tpl.id}/archive`, { archived: !tpl.archived }),
                  t("common.saved"),
                  refresh,
                )
              }
            >
              {tpl.archived ? t("notify.templates.restore") : t("notify.templates.archive")}
            </Button>
          ) : undefined
        }
      />
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-56">
            <Select
              label={t("notify.templates.language")}
              value={locale}
              onChange={(e) => {
                setLocale(e.target.value);
                setEditing(null);
              }}
              options={LOCALE_CODES.map((l) => ({
                value: l,
                label: locales.includes(l)
                  ? localeName(l)
                  : `${localeName(l)} ${t("notify.templates.noText")}`,
              }))}
            />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t("notify.templates.fallbackNote")}
          </p>
        </div>
      </Card>
      {EDIT_CHANNELS.filter((c) => tpl.defaultChannels.includes(c)).map((channel) => {
        const version = tpl.versions.find((v) => v.channel === channel && v.locale === locale);
        const isEditing = editing?.channel === channel;
        return (
          <Card key={channel} title={enumT("channel", channel)}>
            {isEditing ? (
              <VersionEditor
                template={tpl}
                start={{ ...(editing.version ?? {}), channel, locale }}
                onDone={done}
              />
            ) : version ? (
              <VersionCard
                template={tpl}
                version={version}
                onEdit={() => setEditing({ channel, version })}
                refresh={refresh}
              />
            ) : (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-slate-500">{t("notify.templates.noVersion")}</p>
                {can("templates.manage") && (
                  <div>
                    <Button
                      size="sm"
                      onClick={() =>
                        setEditing({
                          channel,
                          version: tpl.versions.find(
                            (v) => v.channel === channel && v.locale === "en",
                          ),
                        })
                      }
                    >
                      {t("notify.templates.write")}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
