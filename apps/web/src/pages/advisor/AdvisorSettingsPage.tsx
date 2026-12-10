import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ADVISOR_REPLY_MODES,
  ADVISOR_TONES,
  type AdvisorSettings,
  type LeadCaptureKeyDto,
  LOCALE_CODES,
  type visitSlotsSchema,
} from "@eigen/shared";
import type { z } from "zod";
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
} from "../../components/ui/index.ts";
import { ADVISOR_KEY, DAY_KEYS, minuteToTime, timeToMinute } from "../../advisor/common.tsx";
import { paiseToRupees, rupeesToPaise, useEnumOptions } from "../../crm/format.ts";
import { Badge, TextArea, TextLink, useMemberOptions, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { localeName } from "../../notify/common.tsx";

type VisitSlots = z.infer<typeof visitSlotsSchema>;
const SETTINGS_KEY = [...ADVISOR_KEY, "settings"] as const;

function Days({
  value,
  onChange,
  disabled,
}: {
  value: number[];
  onChange: (v: number[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-sm font-medium">{t("advisor.settings.days")}</legend>
      <div className="flex flex-wrap gap-3">
        {DAY_KEYS.map((key, day) => (
          <Checkbox
            key={key}
            label={t(`advisor.days.${key}`)}
            disabled={disabled}
            checked={value.includes(day)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, day].sort() : value.filter((d) => d !== day))
            }
          />
        ))}
      </div>
    </fieldset>
  );
}

function SettingsForm({ s }: { s: AdvisorSettings }) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const { can } = useSession();
  const run = useRun();
  const readOnly = !can("advisor.manage");
  const [form, setForm] = useState({
    ...s,
    greetingEn: s.greeting.en ?? "",
    greetingHi: s.greeting.hi ?? "",
    budget: paiseToRupees(s.monthlyBudgetMinor),
    perConversation: paiseToRupees(s.maxCostPerConversationMinor),
    handoverValue: paiseToRupees(s.handoverValueMinor),
    topics: s.topicsToAvoid.join("\n"),
    cities: s.serviceCities.join("\n"),
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const save = () =>
    run(
      () =>
        api.put("/advisor/settings", {
          advisorName: form.advisorName,
          tone: form.tone,
          greeting: {
            ...s.greeting,
            en: form.greetingEn.trim(),
            hi: form.greetingHi.trim(),
          },
          languages: form.languages,
          workingDays: form.workingDays,
          workStartMinute: form.workStartMinute,
          workEndMinute: form.workEndMinute,
          humanReplyMinutes: form.humanReplyMinutes,
          whatsappMode: form.whatsappMode,
          webChatMode: form.webChatMode,
          voiceMode: form.voiceMode,
          handoverValueMinor: rupeesToPaise(form.handoverValue),
          monthlyBudgetMinor: rupeesToPaise(form.budget) ?? "0",
          maxTurnsPerHour: form.maxTurnsPerHour,
          maxCostPerConversationMinor: rupeesToPaise(form.perConversation) ?? "0",
          topicsToAvoid: form.topics
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
          serviceCities: form.cities
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
          privacyUrl: form.privacyUrl?.trim() || null,
        }),
      t("common.saved"),
      [SETTINGS_KEY],
    );
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {s.usingFakeModel && <Alert tone="warning">{t("advisor.settings.fakeModel")}</Alert>}
      <Card title={t("advisor.settings.behaviour")}>
        <fieldset disabled={readOnly} className="grid gap-4 md:grid-cols-2">
          <Input
            label={t("advisor.settings.name")}
            required
            maxLength={40}
            value={form.advisorName}
            onChange={(e) => set("advisorName", e.target.value)}
          />
          <Select
            label={t("advisor.settings.tone")}
            value={form.tone}
            onChange={(e) => set("tone", e.target.value as typeof form.tone)}
            options={enumOptions("advisorTone", ADVISOR_TONES)}
          />
          <TextArea
            label={t("advisor.settings.greetingEn")}
            hint={t("advisor.settings.greetingHint")}
            maxLength={200}
            value={form.greetingEn}
            onChange={(e) => set("greetingEn", e.target.value)}
          />
          <TextArea
            label={t("advisor.settings.greetingHi")}
            maxLength={200}
            value={form.greetingHi}
            onChange={(e) => set("greetingHi", e.target.value)}
          />
          <fieldset className="flex flex-col gap-1 md:col-span-2">
            <legend className="text-sm font-medium">{t("advisor.settings.languages")}</legend>
            <div className="flex flex-wrap gap-3">
              {LOCALE_CODES.map((code) => (
                <Checkbox
                  key={code}
                  label={localeName(code)}
                  checked={form.languages.includes(code)}
                  onChange={(e) =>
                    set(
                      "languages",
                      e.target.checked
                        ? [...form.languages, code]
                        : form.languages.filter((c) => c !== code),
                    )
                  }
                />
              ))}
            </div>
          </fieldset>
          <TextArea
            label={t("advisor.settings.topics")}
            hint={t("advisor.settings.topicsHint")}
            value={form.topics}
            onChange={(e) => set("topics", e.target.value)}
          />
          <TextArea
            label={t("advisor.settings.cities")}
            hint={t("advisor.settings.citiesHint")}
            value={form.cities}
            onChange={(e) => set("cities", e.target.value)}
          />
          <Input
            label={t("advisor.settings.privacyUrl")}
            type="url"
            value={form.privacyUrl ?? ""}
            onChange={(e) => set("privacyUrl", e.target.value)}
          />
        </fieldset>
        <p className="mt-3 text-xs text-ink-muted">{t("advisor.settings.safetyFixed")}</p>
      </Card>
      <Card title={t("advisor.settings.channels")}>
        <fieldset disabled={readOnly} className="grid gap-4 md:grid-cols-3">
          {(["whatsappMode", "webChatMode", "voiceMode"] as const).map((key) => (
            <Select
              key={key}
              label={t(`advisor.settings.${key}`)}
              value={form[key]}
              onChange={(e) => set(key, e.target.value as (typeof form)[typeof key])}
              options={enumOptions("advisorMode", ADVISOR_REPLY_MODES)}
            />
          ))}
        </fieldset>
        <p className="mt-3 text-xs text-ink-muted">{t("advisor.settings.modesHint")}</p>
      </Card>
      <Card title={t("advisor.settings.hours")}>
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <Days value={form.workingDays} onChange={(v) => set("workingDays", v)} />
          <div className="grid gap-4 md:grid-cols-3">
            <Input
              label={t("advisor.settings.start")}
              type="time"
              value={minuteToTime(form.workStartMinute)}
              onChange={(e) => set("workStartMinute", timeToMinute(e.target.value))}
            />
            <Input
              label={t("advisor.settings.end")}
              type="time"
              value={minuteToTime(form.workEndMinute)}
              onChange={(e) => set("workEndMinute", timeToMinute(e.target.value))}
            />
            <Input
              label={t("advisor.settings.replyMinutes")}
              type="number"
              min={5}
              max={1440}
              value={form.humanReplyMinutes}
              onChange={(e) => set("humanReplyMinutes", Number(e.target.value))}
            />
          </div>
        </fieldset>
      </Card>
      <Card title={t("advisor.settings.limits")}>
        <fieldset disabled={readOnly} className="grid gap-4 md:grid-cols-2">
          <Input
            label={t("advisor.settings.budget")}
            hint={t("advisor.settings.budgetHint")}
            inputMode="decimal"
            required
            value={form.budget}
            onChange={(e) => set("budget", e.target.value)}
          />
          <Input
            label={t("advisor.settings.perConversation")}
            inputMode="decimal"
            required
            value={form.perConversation}
            onChange={(e) => set("perConversation", e.target.value)}
          />
          <Input
            label={t("advisor.settings.turnsPerHour")}
            type="number"
            min={1}
            max={500}
            value={form.maxTurnsPerHour}
            onChange={(e) => set("maxTurnsPerHour", Number(e.target.value))}
          />
          <Input
            label={t("advisor.settings.handoverValue")}
            hint={t("advisor.settings.handoverValueHint")}
            inputMode="decimal"
            value={form.handoverValue}
            onChange={(e) => set("handoverValue", e.target.value)}
          />
        </fieldset>
        <p className="mt-3 text-xs text-ink-muted">
          {t("advisor.settings.modelInfo", { model: s.model, prompt: s.promptVersion })}
        </p>
      </Card>
      {!readOnly && (
        <div>
          <Button type="submit">{t("common.save")}</Button>
        </div>
      )}
    </form>
  );
}

function WidgetCard({ s }: { s: AdvisorSettings }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const run = useRun();
  const [color, setColor] = useState(s.widgetColor);
  const [logo, setLogo] = useState(s.widgetLogoUrl ?? "");
  const [keyId, setKeyId] = useState(s.widgetSiteKeyId ?? "");
  const keys = useQuery({
    queryKey: ["crm", "lead-capture-keys"],
    queryFn: () => api.get<LeadCaptureKeyDto[]>("/crm/lead-capture-keys"),
    enabled: can("crm.settings.manage"),
  });
  const snippet = useQuery({
    queryKey: [...SETTINGS_KEY, "snippet", s.widgetSiteKeyId],
    queryFn: () => api.get<{ html: string; siteKey: string | null }>("/advisor/widget/snippet"),
  });
  const [preview, setPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = useAction(async () => {
    await navigator.clipboard.writeText(snippet.data?.html ?? "");
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  });
  return (
    <Card title={t("advisor.widget.title")}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () =>
              api.put("/advisor/settings", {
                widgetColor: color,
                widgetLogoUrl: logo.trim() || null,
                widgetSiteKeyId: keyId || null,
              }),
            t("common.saved"),
            [SETTINGS_KEY],
          );
        }}
      >
        <p className="text-sm text-ink-muted ">{t("advisor.widget.intro")}</p>
        <div className="grid gap-4 md:grid-cols-3">
          <Select
            label={t("advisor.widget.siteKey")}
            hint={t("advisor.widget.siteKeyHint")}
            value={keyId}
            onChange={(e) => setKeyId(e.target.value)}
            options={[
              { value: "", label: t("advisor.widget.noKey") },
              ...(keys.data ?? [])
                .filter((k) => !k.revokedAt)
                .map((k) => ({ value: k.id, label: `${k.name} (${k.allowedDomains.join(", ")})` })),
            ]}
          />
          <Input
            label={t("advisor.widget.color")}
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
          <Input
            label={t("advisor.widget.logo")}
            type="url"
            value={logo}
            onChange={(e) => setLogo(e.target.value)}
          />
        </div>
        <div>
          <Button type="submit" variant="secondary">
            {t("advisor.widget.save")}
          </Button>
        </div>
      </form>
      <div className="mt-4 flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t("advisor.widget.snippet")}</h3>
        {snippet.data?.html ? (
          <>
            <pre
              tabIndex={0}
              className="overflow-x-auto rounded bg-surface-200 p-3 text-xs focus-visible:outline-2 focus-visible:outline-focus-ring"
              data-testid="widget-snippet"
            >
              {snippet.data.html}
            </pre>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" onClick={() => void copy.run()}>
                {copied ? t("advisor.widget.copied") : t("advisor.widget.copy")}
              </Button>
              {copy.error && <span className="text-sm text-danger">{copy.error}</span>}
              <Button
                size="sm"
                variant="secondary"
                aria-pressed={preview}
                onClick={() => setPreview((p) => !p)}
              >
                {preview ? t("advisor.widget.hidePreview") : t("advisor.widget.preview")}
              </Button>
            </div>
            {preview && (
              <>
                <p className="text-xs text-ink-muted">
                  {t("advisor.widget.previewHint", { domain: window.location.hostname })}
                </p>
                {/* No sandbox: the frame holds only our own script tag, built by our server, and
                    it must run on this site's address, or the site-key domain check refuses it.
                    A sandbox with scripts and same-origin protects nothing and makes Chrome warn. */}
                <iframe
                  title={t("advisor.widget.preview")}
                  className="h-[36rem] w-full rounded border border-border bg-surface-100 "
                  srcDoc={`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:sans-serif;margin:16px;color:#334155">${snippet.data.html}</body></html>`}
                />
              </>
            )}
          </>
        ) : (
          <p className="text-sm text-ink-muted">
            {t("advisor.widget.needKey")}{" "}
            <TextLink to="/settings/crm">{t("advisor.widget.keysLink")}</TextLink>
          </p>
        )}
      </div>
    </Card>
  );
}

function SlotRow({ slot }: { slot: VisitSlots }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const run = useRun();
  const hosts = useMemberOptions();
  const [v, setV] = useState(slot);
  const readOnly = !can("advisor.manage");
  return (
    <form
      className="flex flex-col gap-3 border-b border-border pb-4 "
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.put(`/advisor/visit-slots/${slot.projectId}`, {
              days: v.days,
              startMinute: v.startMinute,
              endMinute: v.endMinute,
              slotMinutes: v.slotMinutes,
              maxPerSlot: v.maxPerSlot,
              hostUserIds: v.hostUserIds,
              isActive: v.isActive,
            }),
          t("common.saved"),
          [[...ADVISOR_KEY, "slots"]],
        );
      }}
    >
      <div className="flex items-center gap-2">
        <h3 className="font-medium">{slot.projectName}</h3>
        <Badge tone={slot.isActive ? "green" : "slate"}>
          {slot.isActive ? t("advisor.slots.active") : t("advisor.slots.inactive")}
        </Badge>
      </div>
      <fieldset disabled={readOnly} className="flex flex-col gap-3">
        <Checkbox
          label={t("advisor.slots.enable")}
          checked={v.isActive}
          onChange={(e) => setV({ ...v, isActive: e.target.checked })}
        />
        <Days value={v.days} onChange={(days) => setV({ ...v, days })} />
        <div className="grid gap-3 md:grid-cols-4">
          <Input
            label={t("advisor.settings.start")}
            type="time"
            value={minuteToTime(v.startMinute)}
            onChange={(e) => setV({ ...v, startMinute: timeToMinute(e.target.value) })}
          />
          <Input
            label={t("advisor.settings.end")}
            type="time"
            value={minuteToTime(v.endMinute)}
            onChange={(e) => setV({ ...v, endMinute: timeToMinute(e.target.value) })}
          />
          <Input
            label={t("advisor.slots.length")}
            type="number"
            min={15}
            max={240}
            value={v.slotMinutes}
            onChange={(e) => setV({ ...v, slotMinutes: Number(e.target.value) })}
          />
          <Input
            label={t("advisor.slots.perSlot")}
            type="number"
            min={1}
            max={50}
            value={v.maxPerSlot}
            onChange={(e) => setV({ ...v, maxPerSlot: Number(e.target.value) })}
          />
        </div>
        {hosts.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium">{t("advisor.slots.hosts")}</legend>
            <div className="flex flex-wrap gap-3">
              {hosts.map((h) => (
                <Checkbox
                  key={h.value}
                  label={h.label}
                  checked={v.hostUserIds.includes(h.value)}
                  onChange={(e) =>
                    setV({
                      ...v,
                      hostUserIds: e.target.checked
                        ? [...v.hostUserIds, h.value]
                        : v.hostUserIds.filter((x) => x !== h.value),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
        )}
      </fieldset>
      {!readOnly && (
        <div>
          <Button type="submit" size="sm" variant="secondary">
            {t("advisor.slots.save")}
          </Button>
        </div>
      )}
    </form>
  );
}

function VisitSlotsCard() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: [...ADVISOR_KEY, "slots"],
    queryFn: () => api.get<{ items: VisitSlots[] }>("/advisor/visit-slots"),
  });
  return (
    <Card title={t("advisor.slots.title")}>
      <p className="mb-3 text-sm text-ink-muted ">{t("advisor.slots.intro")}</p>
      {q.isPending ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t("advisor.slots.noProjects")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {q.data.items.map((slot) => (
            <SlotRow key={slot.projectId} slot={slot} />
          ))}
        </div>
      )}
    </Card>
  );
}

/** How the AI advisor behaves, where it answers, and what it may spend. */
export function AdvisorSettingsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const q = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api.get<AdvisorSettings>("/advisor/settings"),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("advisor.settings.title")} intro={t("advisor.settings.intro")} />
      {q.isPending ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <SettingsForm key={JSON.stringify(q.data)} s={q.data} />
          {can("advisor.manage") && <WidgetCard s={q.data} />}
          <VisitSlotsCard />
        </>
      )}
    </div>
  );
}
