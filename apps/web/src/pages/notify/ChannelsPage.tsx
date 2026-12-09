import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CONNECTABLE_CHANNELS,
  CONNECTION_FIELDS,
  type ConnectionField,
  type ConnectionView,
  type MessagingSettingsView,
  PROVIDERS_BY_CHANNEL,
  SIMULATED_FAILURES,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  useToast,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Facts, TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction, useDynamicT } from "../../lib/forms.ts";
import { StatusBadge } from "../../notify/common.tsx";

type Channel = (typeof CONNECTABLE_CHANNELS)[number];
type Values = Record<string, string | number | boolean>;
const CHANNELS_KEY = ["channels"] as const;
const GUIDES: Record<Channel, string> = {
  WHATSAPP: "docs/setup/whatsapp.md",
  SMS: "docs/setup/sms-dlt.md",
  EMAIL: "docs/setup/email.md",
};

function FieldInput({
  field,
  value,
  onChange,
  hint,
}: {
  field: ConnectionField;
  value: string | number | boolean | undefined;
  onChange: (v: string | number | boolean) => void;
  hint?: string;
}) {
  const dt = useDynamicT();
  const enumOptions = useEnumOptions();
  const label = dt(`notify.fields.${field.name}`, field.name);
  if (field.kind === "boolean") {
    return (
      <Checkbox label={label} checked={!!value} onChange={(e) => onChange(e.target.checked)} />
    );
  }
  if (field.name === "simulateFailure") {
    return (
      <Select
        label={label}
        value={String(value ?? "none")}
        onChange={(e) => onChange(e.target.value)}
        options={enumOptions("simulatedFailure", SIMULATED_FAILURES)}
      />
    );
  }
  return (
    <Input
      label={label}
      hint={hint}
      type={
        field.secret
          ? "password"
          : field.kind === "number"
            ? "number"
            : field.kind === "email"
              ? "email"
              : "text"
      }
      autoComplete={field.secret ? "new-password" : "off"}
      required={field.required && !hint}
      value={value === undefined ? "" : String(value)}
      onChange={(e) => onChange(field.kind === "number" ? Number(e.target.value) : e.target.value)}
    />
  );
}

/** Only fields with a value are sent; an empty secret keeps the stored one. */
const clean = (values: Values) =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v !== "" && v !== undefined));

function ConnectForm({
  channel,
  onDone,
  replacingShared = false,
}: {
  channel: Channel;
  onDone: () => void;
  /** Replacing Eigen Estate's shared email sender with the company's own email. */
  replacingShared?: boolean;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const providers = PROVIDERS_BY_CHANNEL[channel].filter((p) => !replacingShared || p !== "EIGEN");
  const [provider, setProvider] = useState(
    providers.find((p) => p !== "FAKE" && p !== "EIGEN") ?? providers[0]!,
  );
  const [name, setName] = useState(enumT("channel", channel));
  const [values, setValues] = useState<Values>({});
  const fields = CONNECTION_FIELDS[channel][provider] ?? [];
  const action = useAction(async () => {
    await api.post("/channels", { channel, provider, name, values: clean(values) });
    onDone();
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
      <Select
        label={t("notify.channels.provider")}
        value={provider}
        onChange={(e) => {
          setProvider(e.target.value as typeof provider);
          setValues({});
        }}
        options={providers.map((p) => ({ value: p, label: enumT("provider", p) }))}
      />
      <Input
        label={t("notify.channels.name")}
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      {fields.map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          value={values[field.name]}
          onChange={(v) => setValues({ ...values, [field.name]: v })}
        />
      ))}
      <p className="text-xs text-ink-muted">{t("notify.channels.secretsNote")}</p>
      <div>
        <Button type="submit" loading={action.busy}>
          {t("notify.channels.connect")}
        </Button>
      </div>
    </form>
  );
}

function EditForm({ connection, onDone }: { connection: ConnectionView; onDone: () => void }) {
  const { t } = useTranslation();
  const fields = CONNECTION_FIELDS[connection.channel][connection.provider] ?? [];
  const [values, setValues] = useState<Values>(
    Object.fromEntries(
      Object.entries(connection.settings).filter(
        (e): e is [string, string | number | boolean] => e[1] !== null,
      ),
    ),
  );
  const action = useAction(async () => {
    await api.put(`/channels/${connection.id}`, { values: clean(values) });
    onDone();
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
      {fields.map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          value={values[field.name]}
          onChange={(v) => setValues({ ...values, [field.name]: v })}
          hint={
            field.secret && connection.secretHints[field.name]
              ? t("notify.channels.keepSecret", { hint: connection.secretHints[field.name] })
              : undefined
          }
        />
      ))}
      <div className="flex gap-2">
        <Button type="submit" loading={action.busy}>
          {t("common.save")}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

function ConnectionCard({
  channel,
  connection,
}: {
  channel: Channel;
  connection?: ConnectionView;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const dt = useDynamicT();
  const fmt = useFmt();
  const run = useRun();
  const client = useQueryClient();
  const [mode, setMode] = useState<"view" | "connect" | "edit">("view");
  const refresh = () => {
    setMode("view");
    void client.invalidateQueries({ queryKey: CHANNELS_KEY });
    void client.invalidateQueries({ queryKey: ["organization"] });
  };
  return (
    <Card
      title={enumT("channel", channel)}
      actions={
        connection ? <StatusBadge group="connectionStatus" value={connection.status} /> : undefined
      }
    >
      <div className="flex flex-col gap-3" data-testid={`channel-${channel}`}>
        {!connection && mode !== "connect" && (
          <>
            <p className="text-sm text-ink-muted ">{t(`notify.channels.intro${channel}`)}</p>
            <p className="text-xs text-ink-muted">
              {t("notify.channels.guide", { file: GUIDES[channel] })}
            </p>
            <div>
              <Button onClick={() => setMode("connect")}>
                {t("notify.channels.connectX", { channel: enumT("channel", channel) })}
              </Button>
            </div>
          </>
        )}
        {mode === "connect" && (
          <ConnectForm
            channel={channel}
            onDone={refresh}
            replacingShared={connection?.provider === "EIGEN"}
          />
        )}
        {connection && mode === "edit" && <EditForm connection={connection} onDone={refresh} />}
        {connection && mode === "view" && (
          <>
            <Facts
              items={[
                [t("notify.channels.name"), connection.name],
                [t("notify.channels.provider"), enumT("provider", connection.provider)],
                ...Object.entries(connection.settings)
                  .filter(([, v]) => v !== null && v !== "")
                  .map(([k, v]): [string, string] => [dt(`notify.fields.${k}`, k), String(v)]),
                ...Object.entries(connection.secretHints).map(([k, v]): [string, string] => [
                  dt(`notify.fields.${k}`, k),
                  v,
                ]),
                [
                  t("notify.channels.webhook"),
                  <code key="w" className="text-xs break-all">
                    {connection.webhookUrl}
                  </code>,
                ],
                ...(connection.qualityRating
                  ? [[t("notify.channels.quality"), connection.qualityRating] as [string, string]]
                  : []),
              ]}
            />
            {connection.circuitState !== "CLOSED" && (
              <Alert tone="error">
                {t("notify.channels.circuitOpen", {
                  until: connection.pausedUntil ? fmt.dateTime(connection.pausedUntil) : "—",
                })}
              </Alert>
            )}
            {connection.lastError && (
              <p className="text-sm text-danger ">
                {t("notify.channels.lastError", {
                  error: connection.lastError,
                  at: fmt.dateTime(connection.lastErrorAt),
                })}
              </p>
            )}
            {connection.provider === "FAKE" && (
              <Badge tone="amber">{t("notify.channels.fakeNote")}</Badge>
            )}
            {connection.provider === "EIGEN" && (
              <>
                <p className="text-sm text-ink-muted" data-testid="shared-email-note">
                  {t("notify.channels.sharedNote")}
                </p>
                <div>
                  <Button size="sm" onClick={() => setMode("connect")}>
                    {t("notify.channels.connectOwnEmail")}
                  </Button>
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setMode("edit")}>
                {t("notify.channels.change")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  void run(
                    () =>
                      api.put(`/channels/${connection.id}`, {
                        status: connection.status === "ACTIVE" ? "PAUSED" : "ACTIVE",
                      }),
                    t("common.saved"),
                    [CHANNELS_KEY],
                  )
                }
              >
                {connection.status === "ACTIVE"
                  ? t("notify.channels.pause")
                  : t("notify.channels.resume")}
              </Button>
              <ConfirmButton
                size="sm"
                variant="danger"
                question={t("notify.channels.disconnectConfirm")}
                onConfirm={() =>
                  void run(
                    () => api.delete(`/channels/${connection.id}`),
                    t("notify.channels.disconnected"),
                    [CHANNELS_KEY, ["organization"]],
                  )
                }
              >
                {t("notify.channels.disconnect")}
              </ConfirmButton>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function DomainCheck() {
  const { t } = useTranslation();
  const [domain, setDomain] = useState("");
  const [result, setResult] = useState<{
    domain: string;
    spf: { found: boolean; record: string | null };
    dmarc: { found: boolean; record: string | null };
    dkim: { found: boolean; selector: string | null };
  } | null>(null);
  const action = useAction(async () => {
    setResult(await api.post("/channels/domain-check", { domain }));
  });
  const row = (label: string, ok: boolean, detail: string | null) => (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <Badge tone={ok ? "green" : "red"}>
        {ok ? t("notify.domain.found") : t("notify.domain.missing")}
      </Badge>
      <span className="font-medium">{label}</span>
      {detail && <code className="text-xs break-all text-ink-muted">{detail}</code>}
    </li>
  );
  return (
    <Card title={t("notify.domain.title")}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run();
        }}
      >
        <Input
          label={t("notify.domain.domain")}

          value={domain}
          onChange={(e) => setDomain(e.target.value)}
        />
        <Button type="submit" variant="secondary" loading={action.busy}>
          {t("notify.domain.check")}
        </Button>
      </form>
      <p className="mt-2 text-xs text-ink-muted">{t("notify.domain.intro")}</p>
      {action.error && <Alert tone="error">{action.error}</Alert>}
      {result && (
        <ul className="mt-3 flex flex-col gap-2" data-testid="domain-result">
          {row("SPF", result.spf.found, result.spf.record)}
          {row("DKIM", result.dkim.found, result.dkim.selector)}
          {row("DMARC", result.dmarc.found, result.dmarc.record)}
        </ul>
      )}
    </Card>
  );
}

function MessagingSettings() {
  const q = useQuery({
    queryKey: ["messaging", "settings"],
    queryFn: () => api.get<MessagingSettingsView>("/messaging/settings"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <MessagingSettingsForm initial={q.data} />;
}

function MessagingSettingsForm({ initial }: { initial: MessagingSettingsView }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [draft, setDraft] = useState<MessagingSettingsView>(initial);
  const save = useAction(async () => {
    await api.put("/messaging/settings", draft);
    toast.show(t("common.saved"), "success");
  });
  return (
    <Card title={t("notify.settings.title")}>
      <form
        className="flex max-w-xl flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save.run();
        }}
      >
        {save.error && <Alert tone="error">{save.error}</Alert>}
        <Checkbox
          label={t("notify.settings.fallback")}
          checked={draft.fallbackEnabled}
          onChange={(e) => setDraft({ ...draft, fallbackEnabled: e.target.checked })}
        />
        <Checkbox
          label={t("notify.settings.urgent")}
          checked={draft.allowUrgentInQuietHours}
          onChange={(e) => setDraft({ ...draft, allowUrgentInQuietHours: e.target.checked })}
        />
        <Input
          label={t("notify.settings.retention")}
          hint={t("notify.settings.retentionHint")}
          type="number"
          min={30}
          max={3650}
          value={draft.retentionDays}
          onChange={(e) => setDraft({ ...draft, retentionDays: Number(e.target.value) })}
        />
        <p className="text-sm text-ink-muted ">
          {t("notify.settings.quietNote")}{" "}
          <TextLink to="/settings/crm">{t("notify.settings.quietLink")}</TextLink>
        </p>
        <div>
          <Button type="submit" loading={save.busy}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Connect the company's own WhatsApp number, SMS sender and email sender. */
export function ChannelsPage() {
  const { t } = useTranslation();
  const list = useQuery({
    queryKey: CHANNELS_KEY,
    queryFn: () => api.get<ConnectionView[]>("/channels"),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("notify.channels.title")} intro={t("notify.channels.intro")} />
      {list.isPending ? (
        <Spinner />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        CONNECTABLE_CHANNELS.map((channel) => (
          <ConnectionCard
            key={channel}
            channel={channel}
            connection={list.data.find((c) => c.channel === channel)}
          />
        ))
      )}
      <DomainCheck />
      <MessagingSettings />
    </div>
  );
}
