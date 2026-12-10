import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  callVoices,
  isKoyalVoice,
  LOCALE_CODES,
  type OrganizationResponse,
  resolveVoice,
  type TransferTarget,
  type VoiceSettings,
  voicesForLocale,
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
} from "../../components/ui/index.ts";
import { DAY_KEYS, minuteToTime, timeToMinute } from "../../advisor/common.tsx";
import { Badge, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { localeName } from "../../notify/common.tsx";
import { sampleUrl, VOICE_KEY } from "../../voice/common.tsx";

type Form = Omit<VoiceSettings, "usingFakeSpeech" | "liveKitConfigured" | "fillers">;
const SETTINGS_KEY = [...VOICE_KEY, "settings"] as const;

const emptyTarget = (): TransferTarget => ({
  name: "",
  phone: "+91",
  userId: null,
  teamId: null,
  locales: [],
  hours: null,
});

/** Voice per language, opening line, recording, call limits, pronunciations and transfers. */
export function VoiceSettingsPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const org = useQuery({
    queryKey: ["organization"],
    queryFn: () => api.get<OrganizationResponse>("/organization"),
  });
  const settings = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api.get<VoiceSettings>("/voice/settings"),
  });
  // Edits start from the loaded settings; nothing is copied into state until the first change.
  const [edits, setEdits] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  let initial: Form | null = null;
  if (settings.data) {
    const { usingFakeSpeech: _f, liveKitConfigured: _l, fillers: _x, ...rest } = settings.data;
    initial = rest;
  }
  const form = edits ?? initial;
  const save = useAction(async () => {
    if (!form) return;
    setSaved(false);
    const next = await api.put<VoiceSettings>("/voice/settings", form);
    client.setQueryData(SETTINGS_KEY, next);
    setSaved(true);
  });
  if (settings.isPending || (!form && !settings.isError)) return <Spinner />;
  if (settings.isError)
    return <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />;
  if (!form) return <Spinner />;
  const s = settings.data;
  // The company's languages (Settings > Company); English and Hindi until they load.
  const companyLanguages: string[] = org.data?.languages.length ? org.data.languages : ["en", "hi"];
  const languages = LOCALE_CODES.filter((l) => companyLanguages.includes(l));
  // What a call that starts in the company's default language really uses (one person per call).
  const startLocale = org.data?.defaultLocale ?? "en";
  const onCall = callVoices(startLocale, form.voices);
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setEdits((f) => {
      const base = f ?? initial;
      return base ? { ...base, [key]: value } : base;
    });
  const play = (locale: string) => {
    const voice = resolveVoice(locale, form.voices[locale as keyof Form["voices"]]);
    setPlaying(locale);
    const audio = new Audio(sampleUrl(locale, voice));
    audio.onended = () => setPlaying(null);
    audio.onerror = () => setPlaying(null);
    void audio.play().catch(() => setPlaying(null));
  };
  const targets = form.transferList;
  const setTarget = (i: number, patch: Partial<TransferTarget>) =>
    set(
      "transferList",
      targets.map((x, j) => (j === i ? { ...x, ...patch } : x)),
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("voice.settings.title")} intro={t("voice.settings.intro")} />
      <Card title={t("voice.settings.status")}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={s.liveKitConfigured ? "green" : "amber"}>
            {s.liveKitConfigured ? t("voice.settings.liveKitOn") : t("voice.settings.liveKitOff")}
          </Badge>
          <Badge tone={s.usingFakeSpeech ? "amber" : "green"}>
            {s.usingFakeSpeech ? t("voice.settings.fakeSpeech") : t("voice.settings.realSpeech")}
          </Badge>
          <TextLink to="/settings/advisor">{t("voice.settings.modeLink")}</TextLink>
          <TextLink to="/settings/voice/numbers">{t("voice.settings.numbersLink")}</TextLink>
        </div>
      </Card>

      <Card title={t("voice.settings.voices")}>
        <p className="mb-3 text-sm text-ink-muted ">{t("voice.settings.voicesHint")}</p>
        <div className="flex flex-col gap-3">
          {languages.map((locale) => (
            <div key={locale} className="flex flex-wrap items-end gap-3">
              <div className="min-w-48">
                <Select
                  label={localeName(locale)}
                  value={resolveVoice(locale, form.voices[locale])}
                  onChange={(e) => set("voices", { ...form.voices, [locale]: e.target.value })}
                  options={voicesForLocale(locale).map((v) => ({
                    value: v,
                    label: isKoyalVoice(v) ? `${v} (Plivo Koyal)` : `${v} (Sarvam)`,
                  }))}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => play(locale)}
                loading={playing === locale}
                aria-label={t("voice.settings.playFor", { language: localeName(locale) })}
              >
                {t("voice.settings.play")}
              </Button>
              {onCall[locale] !== resolveVoice(locale, form.voices[locale]) && (
                <p className="w-full text-xs text-ink-muted">
                  {t("voice.settings.onCallUses", {
                    language: localeName(startLocale),
                    voice: onCall[locale],
                  })}
                </p>
              )}
            </div>
          ))}
        </div>
        {s.usingFakeSpeech && (
          <p className="mt-2 text-xs text-ink-muted">{t("voice.settings.sampleFake")}</p>
        )}
      </Card>

      <Card title={t("voice.settings.opening")}>
        <p className="mb-3 text-sm text-ink-muted ">{t("voice.settings.openingHint")}</p>
        <div className="flex flex-col gap-3">
          {languages.map((locale) => (
            <Input
              key={locale}
              label={localeName(locale)}
              value={form.openingLine[locale] ?? ""}
              maxLength={300}
              placeholder={t("voice.settings.openingPlaceholder")}
              onChange={(e) =>
                set("openingLine", { ...form.openingLine, [locale]: e.target.value })
              }
            />
          ))}
        </div>
      </Card>

      <Card title={t("voice.settings.callScope")}>
        <Checkbox
          label={t("voice.settings.propertyTalk")}
          checked={form.propertyTalk ?? false}
          onChange={(e) => set("propertyTalk", e.target.checked)}
        />
        <p className="mt-2 text-xs text-ink-muted">{t("voice.settings.propertyTalkHint")}</p>
      </Card>

      <Card title={t("voice.settings.recordingAndLimits")}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Checkbox
            label={t("voice.settings.recording")}
            checked={form.recordingEnabled}
            onChange={(e) => set("recordingEnabled", e.target.checked)}
          />
          <div>
            <Checkbox
              label={t("voice.settings.recordingNotice")}
              checked={form.recordingNotice ?? true}
              disabled={!form.recordingEnabled}
              onChange={(e) => set("recordingNotice", e.target.checked)}
            />
            <p className="mt-2 text-xs text-ink-muted">{t("voice.settings.recordingNoticeHint")}</p>
          </div>
          <Input
            type="number"
            min={1}
            max={3650}
            label={t("voice.settings.retention")}
            hint={t("voice.settings.retentionHint")}
            value={form.recordingRetentionDays}
            disabled={!form.recordingEnabled}
            onChange={(e) => set("recordingRetentionDays", Number(e.target.value))}
          />
          <Input
            type="number"
            min={2}
            max={60}
            label={t("voice.settings.maxMinutes")}
            hint={t("voice.settings.maxMinutesHint")}
            value={form.maxCallMinutes}
            onChange={(e) => set("maxCallMinutes", Number(e.target.value))}
          />
          <Input
            type="number"
            min={3}
            max={30}
            label={t("voice.settings.silenceSeconds")}
            value={form.silencePromptSeconds}
            onChange={(e) => set("silencePromptSeconds", Number(e.target.value))}
          />
          <Input
            type="number"
            min={1}
            max={5}
            label={t("voice.settings.silencePrompts")}
            hint={t("voice.settings.silencePromptsHint")}
            value={form.silenceMaxPrompts}
            onChange={(e) => set("silenceMaxPrompts", Number(e.target.value))}
          />
          <Input
            type="number"
            min={0.75}
            max={1.3}
            step={0.05}
            label={t("voice.settings.speechSpeed")}
            value={form.speechSpeed ?? 1.0}
            onChange={(e) => set("speechSpeed", Number(e.target.value))}
          />
          <Select
            label={t("voice.settings.speechWarmth")}
            value={form.speechWarmth ?? "warm"}
            onChange={(e) => set("speechWarmth", e.target.value as Form["speechWarmth"])}
            options={[
              { value: "calm", label: t("voice.settings.warmthCalm") },
              { value: "warm", label: t("voice.settings.warmthWarm") },
              { value: "energetic", label: t("voice.settings.warmthEnergetic") },
            ]}
          />
          <Select
            label={t("voice.settings.vadSensitivity")}
            value={form.vadSensitivity ?? "normal"}
            onChange={(e) => set("vadSensitivity", e.target.value as Form["vadSensitivity"])}
            options={[
              { value: "low", label: t("voice.settings.vadLow") },
              { value: "normal", label: t("voice.settings.vadNormal") },
              { value: "high", label: t("voice.settings.vadHigh") },
            ]}
          />
          <Select
            label={t("voice.settings.noiseProfile")}
            value={form.noiseProfile ?? "phone"}
            onChange={(e) => set("noiseProfile", e.target.value as Form["noiseProfile"])}
            options={[
              { value: "quiet", label: t("voice.settings.noiseQuiet") },
              { value: "phone", label: t("voice.settings.noisePhone") },
              { value: "noisy", label: t("voice.settings.noiseNoisy") },
            ]}
          />
        </div>
      </Card>

      <Card title={t("voice.settings.fillers")}>
        <p className="mb-3 text-sm text-ink-muted ">{t("voice.settings.fillersHint")}</p>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {languages.map((locale) => (
            <div key={locale}>
              <dt className="text-sm font-medium">{localeName(locale)}</dt>
              <dd className="text-sm text-ink-muted ">
                {(s.fillers[locale] ?? []).join(" · ") || "—"}
              </dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card title={t("voice.settings.pronunciations")}>
        <p className="mb-3 text-sm text-ink-muted ">{t("voice.settings.pronunciationsHint")}</p>
        <ul className="flex flex-col gap-2">
          {form.pronunciations.map((p, i) => (
            <li key={i} className="flex flex-wrap items-end gap-2">
              <Input
                label={t("voice.settings.term")}
                value={p.term}
                maxLength={80}
                onChange={(e) =>
                  set(
                    "pronunciations",
                    form.pronunciations.map((x, j) =>
                      j === i ? { ...x, term: e.target.value } : x,
                    ),
                  )
                }
              />
              <Input
                label={t("voice.settings.say")}
                value={p.say}
                maxLength={120}
                onChange={(e) =>
                  set(
                    "pronunciations",
                    form.pronunciations.map((x, j) =>
                      j === i ? { ...x, say: e.target.value } : x,
                    ),
                  )
                }
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  set(
                    "pronunciations",
                    form.pronunciations.filter((_, j) => j !== i),
                  )
                }
              >
                {t("voice.settings.remove")}
              </Button>
            </li>
          ))}
        </ul>
        <Button
          className="mt-2"
          variant="secondary"
          size="sm"
          onClick={() => set("pronunciations", [...form.pronunciations, { term: "", say: "" }])}
        >
          {t("voice.settings.addPronunciation")}
        </Button>
      </Card>

      <Card title={t("voice.settings.transfers")}>
        <p className="mb-3 text-sm text-ink-muted ">{t("voice.settings.transfersHint")}</p>
        <ul className="flex flex-col gap-4">
          {targets.map((target, i) => (
            <li key={i} className="flex flex-col gap-3 rounded-md border border-border p-3 ">
              <div className="flex flex-wrap items-end gap-3">
                <Input
                  label={t("voice.settings.targetName")}
                  value={target.name}
                  maxLength={80}
                  onChange={(e) => setTarget(i, { name: e.target.value })}
                />
                <Input
                  label={t("voice.settings.targetPhone")}
                  hint={t("voice.settings.targetPhoneHint")}
                  value={target.phone}
                  inputMode="tel"
                  onChange={(e) => setTarget(i, { phone: e.target.value.trim() })}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    set(
                      "transferList",
                      targets.filter((_, j) => j !== i),
                    )
                  }
                >
                  {t("voice.settings.remove")}
                </Button>
              </div>
              <fieldset className="flex flex-col gap-1">
                <legend className="text-sm font-medium">
                  {t("voice.settings.targetLanguages")}
                </legend>
                <div className="flex flex-wrap gap-3">
                  {languages.map((locale) => (
                    <Checkbox
                      key={locale}
                      label={localeName(locale)}
                      checked={target.locales.includes(locale)}
                      onChange={(e) =>
                        setTarget(i, {
                          locales: e.target.checked
                            ? [...target.locales, locale]
                            : target.locales.filter((l) => l !== locale),
                        })
                      }
                    />
                  ))}
                </div>
              </fieldset>
              <Checkbox
                label={t("voice.settings.ownHours")}
                checked={target.hours !== null}
                onChange={(e) =>
                  setTarget(i, {
                    hours: e.target.checked
                      ? { days: [1, 2, 3, 4, 5, 6], startMinute: 600, endMinute: 1140 }
                      : null,
                  })
                }
              />
              {target.hours && (
                <div className="flex flex-wrap items-end gap-3">
                  <fieldset className="flex flex-col gap-1">
                    <legend className="text-sm font-medium">{t("voice.settings.days")}</legend>
                    <div className="flex flex-wrap gap-3">
                      {DAY_KEYS.map((key, day) => (
                        <Checkbox
                          key={key}
                          label={t(`advisor.days.${key}`)}
                          checked={target.hours!.days.includes(day)}
                          onChange={(e) =>
                            setTarget(i, {
                              hours: {
                                ...target.hours!,
                                days: e.target.checked
                                  ? [...target.hours!.days, day].sort()
                                  : target.hours!.days.filter((d) => d !== day),
                              },
                            })
                          }
                        />
                      ))}
                    </div>
                  </fieldset>
                  <Input
                    type="time"
                    label={t("voice.settings.from")}
                    value={minuteToTime(target.hours.startMinute)}
                    onChange={(e) =>
                      setTarget(i, {
                        hours: { ...target.hours!, startMinute: timeToMinute(e.target.value) },
                      })
                    }
                  />
                  <Input
                    type="time"
                    label={t("voice.settings.to")}
                    value={minuteToTime(target.hours.endMinute)}
                    onChange={(e) =>
                      setTarget(i, {
                        hours: { ...target.hours!, endMinute: timeToMinute(e.target.value) },
                      })
                    }
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
        <Button
          className="mt-2"
          variant="secondary"
          size="sm"
          onClick={() => set("transferList", [...targets, emptyTarget()])}
        >
          {t("voice.settings.addTarget")}
        </Button>
        <p className="mt-2 text-xs text-ink-muted">{t("voice.settings.outsideHoursNote")}</p>
      </Card>

      {save.error && <Alert tone="error">{save.error}</Alert>}
      {saved && <Alert tone="success">{t("voice.settings.saved")}</Alert>}
      <div>
        <Button onClick={() => void save.run()} loading={save.busy}>
          {t("voice.settings.save")}
        </Button>
      </div>
    </div>
  );
}
