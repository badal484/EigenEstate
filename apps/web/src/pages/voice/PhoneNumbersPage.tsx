import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ALLOWED_SERIES,
  guessSeries,
  LOCALE_CODES,
  NUMBER_SERIES,
  PHONE_NUMBER_PROVIDERS,
  PHONE_NUMBER_PURPOSES,
  PHONE_NUMBER_STATUSES,
  type connectionSchema,
  type NumberSeries,
  type PhoneNumberPurpose,
  type PhoneNumberView,
} from "@eigen/shared";
import type { z } from "zod";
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
  Table,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { localeName } from "../../notify/common.tsx";
import { VOICE_KEY } from "../../voice/common.tsx";

type Connection = z.infer<typeof connectionSchema>;
const NUMBERS_KEY = [...VOICE_KEY, "numbers"] as const;

interface Draft {
  id: string | null;
  e164: string;
  label: string;
  purpose: PhoneNumberPurpose;
  series: NumberSeries;
  provider: (typeof PHONE_NUMBER_PROVIDERS)[number];
  status: (typeof PHONE_NUMBER_STATUSES)[number];
  greeting: Record<string, string>;
  connectionId: string;
  a2pDeclared: boolean;
}

const blank = (): Draft => ({
  id: null,
  e164: "+91",
  label: "",
  purpose: "INBOUND_ADVISOR",
  series: "MOBILE",
  provider: "PLIVO_PLATFORM",
  status: "ACTIVE",
  greeting: {},
  connectionId: "",
  a2pDeclared: false,
});

/**
 * The company's phone numbers (one home for numbers). The series must fit the purpose:
 * promotional calls only from a 140 number, never from an ordinary mobile number.
 */
export function PhoneNumbersPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const client = useQueryClient();
  const { can } = useSession();
  const numbers = useQuery({
    queryKey: NUMBERS_KEY,
    queryFn: () => api.get<{ items: PhoneNumberView[] }>("/voice/numbers"),
  });
  const connections = useQuery({
    queryKey: ["notify", "channels"],
    queryFn: () => api.get<Connection[]>("/channels"),
    enabled: can("channels.manage"),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const plivo = (connections.data ?? []).filter((c) => c.provider === "PLIVO");
  const save = useAction(async () => {
    if (!draft) return;
    const body = {
      e164: draft.e164,
      label: draft.label || null,
      purpose: draft.purpose,
      series: draft.series,
      provider: draft.provider,
      status: draft.status,
      greeting: Object.fromEntries(Object.entries(draft.greeting).filter(([, v]) => v.trim())),
      workingHours: null,
      a2pDeclared: draft.a2pDeclared,
      connectionId: draft.provider === "PLIVO_COMPANY" ? draft.connectionId || null : null,
    };
    if (draft.id) await api.put(`/voice/numbers/${draft.id}`, body);
    else await api.post("/voice/numbers", body);
    setDraft(null);
    await client.invalidateQueries({ queryKey: NUMBERS_KEY });
  });
  const remove = useAction(async (id: string) => {
    await api.delete(`/voice/numbers/${id}`);
    await client.invalidateQueries({ queryKey: NUMBERS_KEY });
  });
  const fits = draft ? ALLOWED_SERIES[draft.purpose].includes(draft.series) : true;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("voice.numbers.title")}
        intro={t("voice.numbers.intro")}
        actions={
          <div className="flex items-center gap-3">
            <TextLink to="/settings/voice">{t("voice.numbers.settingsLink")}</TextLink>
            <Button onClick={() => setDraft(blank())}>{t("voice.numbers.add")}</Button>
          </div>
        }
      />
      <Alert tone="info">
        {t("voice.numbers.seriesRule")}{" "}
        <span className="text-xs">{t("voice.numbers.lawyerNote")}</span>
      </Alert>
      {draft && (
        <Card title={draft.id ? t("voice.numbers.edit") : t("voice.numbers.add")}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label={t("voice.numbers.number")}
              hint={t("voice.numbers.numberHint")}
              value={draft.e164}
              inputMode="tel"
              disabled={!!draft.id}
              onChange={(e) => {
                const e164 = e.target.value.trim();
                setDraft({ ...draft, e164, series: guessSeries(e164) ?? draft.series });
              }}
            />
            <Input
              label={t("voice.numbers.label")}
              value={draft.label}
              maxLength={60}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
            <Select
              label={t("voice.numbers.purpose")}
              value={draft.purpose}
              onChange={(e) =>
                setDraft({ ...draft, purpose: e.target.value as PhoneNumberPurpose })
              }
              options={enumOptions("phonePurpose", PHONE_NUMBER_PURPOSES)}
            />
            <Select
              label={t("voice.numbers.series")}
              value={draft.series}
              error={fits ? undefined : t("voice.numbers.seriesMismatch")}
              onChange={(e) => setDraft({ ...draft, series: e.target.value as NumberSeries })}
              options={enumOptions("numberSeries", NUMBER_SERIES)}
            />
            <Select
              label={t("voice.numbers.provider")}
              value={draft.provider}
              onChange={(e) =>
                setDraft({ ...draft, provider: e.target.value as Draft["provider"] })
              }
              options={enumOptions("phoneProvider", PHONE_NUMBER_PROVIDERS)}
            />
            {draft.provider === "PLIVO_COMPANY" && (
              <Select
                label={t("voice.numbers.connection")}
                hint={t("voice.numbers.connectionHint")}
                value={draft.connectionId}
                onChange={(e) => setDraft({ ...draft, connectionId: e.target.value })}
                options={[
                  { value: "", label: t("voice.numbers.chooseConnection") },
                  ...plivo.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            )}
            <Select
              label={t("voice.numbers.status")}
              value={draft.status}
              onChange={(e) => setDraft({ ...draft, status: e.target.value as Draft["status"] })}
              options={enumOptions("phoneStatus", PHONE_NUMBER_STATUSES)}
            />
          </div>
          {draft.purpose !== "INBOUND_ADVISOR" && (
            <div className="mt-4 flex flex-col gap-1">
              <Checkbox
                label={t("voice.numbers.a2pDeclared")}
                checked={draft.a2pDeclared}
                onChange={(e) => setDraft({ ...draft, a2pDeclared: e.target.checked })}
              />
              <p className="text-xs text-slate-500">{t("voice.numbers.a2pHint")}</p>
            </div>
          )}
          {draft.purpose === "INBOUND_ADVISOR" && (
            <fieldset className="mt-4 flex flex-col gap-2">
              <legend className="text-sm font-medium">{t("voice.numbers.greeting")}</legend>
              <p className="text-xs text-slate-500">{t("voice.numbers.greetingHint")}</p>
              {LOCALE_CODES.filter(
                (l) => l === "en" || l === "hi" || draft.greeting[l] !== undefined,
              ).map((locale) => (
                <Input
                  key={locale}
                  label={localeName(locale)}
                  value={draft.greeting[locale] ?? ""}
                  maxLength={300}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      greeting: { ...draft.greeting, [locale]: e.target.value },
                    })
                  }
                />
              ))}
            </fieldset>
          )}
          {save.error && (
            <div className="mt-3">
              <Alert tone="error">{save.error}</Alert>
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <Button onClick={() => void save.run()} loading={save.busy} disabled={!fits}>
              {t("voice.numbers.save")}
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t("voice.numbers.cancel")}
            </Button>
          </div>
        </Card>
      )}
      <Card>
        {numbers.isPending ? (
          <Spinner />
        ) : numbers.isError ? (
          <ErrorState error={numbers.error} onRetry={() => void numbers.refetch()} />
        ) : (
          <Table<PhoneNumberView>
            caption={t("voice.numbers.caption")}
            rowKey={(n) => n.id}
            rows={numbers.data.items}
            empty={t("voice.numbers.empty")}
            columns={[
              {
                key: "number",
                header: t("voice.numbers.number"),
                cell: (n) => (
                  <span className="flex flex-col">
                    <span className="font-medium tabular-nums">{n.e164}</span>
                    {n.label && <span className="text-xs text-slate-500">{n.label}</span>}
                  </span>
                ),
              },
              {
                key: "purpose",
                header: t("voice.numbers.purpose"),
                cell: (n) => enumT("phonePurpose", n.purpose),
              },
              {
                key: "series",
                header: t("voice.numbers.series"),
                cell: (n) => enumT("numberSeries", n.series),
              },
              {
                key: "provider",
                header: t("voice.numbers.provider"),
                cell: (n) => enumT("phoneProvider", n.provider),
              },
              {
                key: "status",
                header: t("voice.numbers.status"),
                cell: (n) => (
                  <span className="flex flex-wrap gap-1">
                    <Badge tone={n.status === "ACTIVE" ? "green" : "slate"}>
                      {enumT("phoneStatus", n.status)}
                    </Badge>
                    {n.purpose !== "INBOUND_ADVISOR" && (
                      <Badge tone={n.a2pDeclared ? "blue" : "amber"}>
                        {n.a2pDeclared ? t("voice.numbers.a2pYes") : t("voice.numbers.a2pNo")}
                      </Badge>
                    )}
                  </span>
                ),
              },
              {
                key: "health",
                header: t("voice.numbers.health"),
                cell: (n) => (
                  <span className="flex flex-col text-xs">
                    <span>
                      {t("voice.numbers.healthCalls", {
                        calls: n.health.calls,
                        failed: n.health.failed,
                      })}
                    </span>
                    <span className="text-slate-500">
                      {n.health.lastCallAt
                        ? t("voice.numbers.lastCall", { when: fmt.dateTime(n.health.lastCallAt) })
                        : t("voice.numbers.noCalls")}
                    </span>
                  </span>
                ),
              },
              {
                key: "actions",
                header: t("voice.numbers.actions"),
                cell: (n) => (
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setDraft({
                          id: n.id,
                          e164: n.e164,
                          label: n.label ?? "",
                          purpose: n.purpose,
                          series: n.series,
                          provider: n.provider,
                          status: n.status,
                          greeting: n.greeting as Record<string, string>,
                          connectionId: "",
                          a2pDeclared: n.a2pDeclared,
                        })
                      }
                    >
                      {t("voice.numbers.edit")}
                    </Button>
                    <ConfirmButton
                      size="sm"
                      variant="danger"
                      question={t("voice.numbers.confirmRemove")}
                      onConfirm={() => remove.run(n.id)}
                    >
                      {t("voice.numbers.remove")}
                    </ConfirmButton>
                  </span>
                ),
              },
            ]}
          />
        )}
        {remove.error && <Alert tone="error">{remove.error}</Alert>}
      </Card>
    </div>
  );
}
