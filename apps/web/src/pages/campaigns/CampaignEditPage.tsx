import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";
import {
  CAMPAIGN_CHANNELS,
  type CampaignBody,
  type CampaignView,
  VOICE_GOAL_PURPOSE,
  VOICE_GOALS,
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
import {
  CAMPAIGNS_KEY,
  useAudiences,
  useCampaignT,
  useDayNames,
  useTemplateOptions,
} from "../../campaigns/common.tsx";
import { EligibilityCard } from "../../campaigns/EligibilityCard.tsx";
import {
  isoToLocalInput,
  localInputToIso,
  paiseToRupees,
  rupeesToPaise,
} from "../../crm/format.ts";
import { TextArea } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";

type Channel = (typeof CAMPAIGN_CHANNELS)[number];
type Variant = { key: "A" | "B" | "C"; templateKey: string; percent: number };

const inAnHour = () => {
  const d = new Date(Date.now() + 3_600_000);
  d.setMinutes(0, 0, 0);
  return d.toISOString();
};

const EMPTY: CampaignBody = {
  name: "",
  purpose: "SERVICE",
  serviceReason: "",
  channels: ["WHATSAPP"],
  variants: [{ key: "A", templateKey: "", percent: 100 }],
  templateValues: {},
  voiceGoal: null,
  voiceContext: "",
  audienceId: "",
  startAt: inAnHour(),
  endAt: null,
  allowedDays: [1, 2, 3, 4, 5, 6],
  perMinute: 20,
  budgetMinor: null,
};

const fromView = (c: CampaignView): CampaignBody => ({
  name: c.name,
  purpose: c.purpose,
  serviceReason: c.serviceReason ?? "",
  channels: c.channels,
  variants: c.variants,
  templateValues: c.templateValues,
  voiceGoal: c.voiceGoal,
  voiceContext: c.voiceContext ?? "",
  audienceId: c.audienceId,
  startAt: c.startAt,
  endAt: c.endAt,
  allowedDays: c.allowedDays,
  perMinute: c.perMinute,
  budgetMinor: c.budgetMinor,
});

/** Builds or changes a campaign (draft). Approval and launch are on the campaign page. */
export function CampaignEditPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const ct = useCampaignT();
  const days = useDayNames();
  const audiences = useAudiences();
  const templates = useTemplateOptions();
  const existing = useQuery({
    queryKey: [...CAMPAIGNS_KEY, id],
    queryFn: () => api.get<CampaignView>(`/campaigns/${id}`),
    enabled: Boolean(id),
  });
  const [edits, setEdits] = useState<CampaignBody | null>(null);
  const [budgetEdit, setBudget] = useState<string | null>(null);
  const [valuesEdit, setValues] = useState<Array<[string, string]> | null>(null);
  const loaded = existing.data;
  const form = edits ?? (loaded ? fromView(loaded) : EMPTY);
  const budget = budgetEdit ?? (loaded?.budgetMinor ? paiseToRupees(loaded.budgetMinor) : "");
  const values = valuesEdit ?? Object.entries(loaded?.templateValues ?? {});
  const set = <K extends keyof CampaignBody>(k: K, v: CampaignBody[K]) =>
    setEdits((f) => ({ ...(f ?? form), [k]: v }));
  const voice = (form.channels ?? []).includes("VOICE");
  const channels = form.channels ?? [];
  const variants = (form.variants ?? []) as Variant[];

  const save = useAction(async () => {
    const body: CampaignBody = {
      ...form,
      serviceReason: form.purpose === "SERVICE" ? form.serviceReason || null : null,
      voiceContext: voice ? form.voiceContext || null : null,
      voiceGoal: voice ? form.voiceGoal : null,
      variants: voice ? [] : variants,
      templateValues: Object.fromEntries(values.filter(([k]) => k.trim())),
      budgetMinor: budget.trim() ? rupeesToPaise(budget) : null,
    };
    const saved = id
      ? await api.put<CampaignView>(`/campaigns/${id}`, body)
      : await api.post<CampaignView>("/campaigns", body);
    await client.invalidateQueries({ queryKey: [...CAMPAIGNS_KEY] });
    void navigate(`/campaigns/${saved.id}`);
  });
  const problems = Array.isArray(save.details)
    ? (save.details as Array<{ path: string; message: string }>)
    : [];

  if (id && existing.isPending) return <Spinner />;
  if (id && existing.isError) return <ErrorState error={existing.error} />;

  const toggleChannel = (ch: Channel, on: boolean) => {
    if (ch === "VOICE") {
      set("channels", on ? ["VOICE"] : ["WHATSAPP"]);
      if (on && !form.voiceGoal) set("voiceGoal", "CONFIRM_SITE_VISIT");
      return;
    }
    const rest = channels.filter((c) => c !== "VOICE");
    set("channels", on ? [...rest, ch] : rest.filter((c) => c !== ch));
  };
  const move = (i: number, by: number) => {
    const next = [...channels];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x!);
    set("channels", next);
  };
  const setVariant = (i: number, patch: Partial<Variant>) =>
    set(
      "variants",
      variants.map((v, j) => (j === i ? { ...v, ...patch } : v)),
    );

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save.run();
      }}
    >
      <PageHeader
        title={id ? t("campaigns.edit.titleEdit") : t("campaigns.edit.titleNew")}
        intro={t("campaigns.edit.intro")}
      />
      {save.error && (
        <Alert tone="error">
          <p>{problems.length ? t("campaigns.edit.invalid") : save.error}</p>
          {problems.length > 0 && (
            <ul className="list-disc ps-5">
              {problems.map((p) => (
                <li key={`${p.path}:${p.message}`}>
                  {p.path}: {p.message}
                </li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      <Card title={t("campaigns.edit.basics")}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            label={t("campaigns.edit.name")}
            value={form.name}
            required
            maxLength={120}
            onChange={(e) => set("name", e.target.value)}
          />
          <Select
            label={t("campaigns.edit.audience")}
            value={form.audienceId}
            required
            onChange={(e) => set("audienceId", e.target.value)}
            options={[
              { value: "", label: t("campaigns.edit.chooseAudience") },
              ...(audiences.data ?? []).map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
          <Select
            label={t("campaigns.edit.purpose")}
            hint={t("campaigns.edit.purposeHint")}
            value={form.purpose}
            onChange={(e) => set("purpose", e.target.value as "MARKETING" | "SERVICE")}
            options={(["SERVICE", "MARKETING"] as const).map((p) => ({
              value: p,
              label: ct("purpose", p),
            }))}
          />
          {form.purpose === "SERVICE" && (
            <TextArea
              label={t("campaigns.edit.serviceReason")}
              hint={t("campaigns.edit.serviceReasonHint")}
              value={form.serviceReason ?? ""}
              maxLength={300}
              onChange={(e) => set("serviceReason", e.target.value)}
            />
          )}
        </div>
      </Card>

      <Card title={t("campaigns.edit.channels")}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t("campaigns.edit.channelsHint")}
          </p>
          <div className="flex flex-wrap gap-4">
            {CAMPAIGN_CHANNELS.map((ch) => (
              <Checkbox
                key={ch}
                label={ct("channel", ch)}
                checked={channels.includes(ch)}
                onChange={(e) => toggleChannel(ch, e.target.checked)}
              />
            ))}
          </div>
          {!voice && channels.length > 1 && (
            <ol className="flex flex-col gap-2">
              {channels.map((ch, i) => (
                <li key={ch} className="flex items-center gap-2 text-sm">
                  <span className="w-6">{i + 1}.</span>
                  <span className="min-w-24">{ct("channel", ch)}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    {t("campaigns.edit.moveUp")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={i === channels.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    {t("campaigns.edit.moveDown")}
                  </Button>
                </li>
              ))}
            </ol>
          )}
          {voice && <Alert>{t("campaigns.edit.voiceOnly")}</Alert>}
        </div>
      </Card>

      {voice ? (
        <Card title={t("campaigns.edit.voice")}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Select
              label={t("campaigns.edit.voiceGoal")}
              value={form.voiceGoal ?? ""}
              onChange={(e) => set("voiceGoal", e.target.value as (typeof VOICE_GOALS)[number])}
              options={VOICE_GOALS.filter(
                (g) => form.purpose === "MARKETING" || VOICE_GOAL_PURPOSE[g] === "SERVICE",
              ).map((g) => ({ value: g, label: ct("goal", g) }))}
            />
            <TextArea
              label={t("campaigns.edit.voiceContext")}
              hint={t("campaigns.edit.voiceContextHint", {
                count: (form.voiceContext ?? "").length,
              })}
              value={form.voiceContext ?? ""}
              maxLength={500}
              onChange={(e) => set("voiceContext", e.target.value)}
            />
          </div>
        </Card>
      ) : (
        <Card title={t("campaigns.edit.variants")}>
          <div className="flex flex-col gap-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {t("campaigns.edit.variantsHint")}
            </p>
            {variants.map((v, i) => (
              <div
                key={v.key}
                className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_8rem_auto]"
              >
                <Select
                  label={t("campaigns.edit.variant", { key: v.key })}
                  value={v.templateKey}
                  onChange={(e) => setVariant(i, { templateKey: e.target.value })}
                  options={[
                    { value: "", label: t("campaigns.edit.chooseTemplate") },
                    ...(templates.data ?? [])
                      .filter((x) => form.purpose === "MARKETING" || x.purpose === "SERVICE")
                      .map((x) => ({ value: x.key, label: x.name })),
                  ]}
                />
                <Input
                  type="number"
                  label={t("campaigns.edit.percent")}
                  min={1}
                  max={100}
                  value={v.percent}
                  onChange={(e) => setVariant(i, { percent: Number(e.target.value) })}
                />
                {variants.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      set(
                        "variants",
                        variants.filter((_, j) => j !== i),
                      )
                    }
                  >
                    {t("campaigns.edit.removeVariant")}
                  </Button>
                )}
              </div>
            ))}
            {variants.length < 3 && (
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    const key = (["A", "B", "C"] as const).find(
                      (k) => !variants.some((v) => v.key === k),
                    )!;
                    set("variants", [...variants, { key, templateKey: "", percent: 0 }]);
                  }}
                >
                  {t("campaigns.edit.addVariant")}
                </Button>
              </div>
            )}
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">{t("campaigns.edit.templateValues")}</legend>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t("campaigns.edit.templateValuesHint")}
              </p>
              {values.map(([k, val], i) => (
                <div key={i} className="grid grid-cols-2 gap-3">
                  <Input
                    label={t("campaigns.edit.valueName")}
                    value={k}
                    onChange={(e) =>
                      setValues(values.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))
                    }
                  />
                  <Input
                    label={t("campaigns.edit.valueValue")}
                    value={val}
                    onChange={(e) =>
                      setValues(values.map((x, j) => (j === i ? [x[0], e.target.value] : x)))
                    }
                  />
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setValues([...values, ["", ""]])}
                >
                  {t("campaigns.edit.addValue")}
                </Button>
              </div>
            </fieldset>
          </div>
        </Card>
      )}

      <Card title={t("campaigns.edit.schedule")}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            type="datetime-local"
            label={t("campaigns.edit.start")}
            value={isoToLocalInput(form.startAt)}
            onChange={(e) => e.target.value && set("startAt", localInputToIso(e.target.value))}
          />
          <Input
            type="datetime-local"
            label={t("campaigns.edit.end")}
            value={form.endAt ? isoToLocalInput(form.endAt) : ""}
            onChange={(e) => set("endAt", e.target.value ? localInputToIso(e.target.value) : null)}
          />
          <fieldset className="flex flex-col gap-2 md:col-span-2">
            <legend className="text-sm font-medium">{t("campaigns.edit.days")}</legend>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {t("campaigns.edit.daysHint")}
            </p>
            <div className="flex flex-wrap gap-4">
              {days.map((name, d) => (
                <Checkbox
                  key={d}
                  label={name}
                  checked={(form.allowedDays ?? []).includes(d)}
                  onChange={(e) =>
                    set(
                      "allowedDays",
                      e.target.checked
                        ? [...(form.allowedDays ?? []), d]
                        : (form.allowedDays ?? []).filter((x) => x !== d),
                    )
                  }
                />
              ))}
            </div>
          </fieldset>
          <Input
            type="number"
            label={t("campaigns.edit.speed")}
            min={1}
            max={600}
            value={form.perMinute}
            onChange={(e) => set("perMinute", Number(e.target.value))}
          />
          <Input
            label={t("campaigns.edit.budget")}
            hint={t("campaigns.edit.budgetHint")}
            inputMode="decimal"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </div>
      </Card>

      {form.audienceId && (
        <EligibilityCard
          audienceId={form.audienceId}
          channels={channels}
          purpose={form.purpose}
          startAt={form.startAt}
          allowedDays={form.allowedDays ?? []}
          campaignId={id}
        />
      )}

      <div className="flex gap-3">
        <Button type="submit" loading={save.busy}>
          {t("campaigns.edit.save")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void navigate(id ? `/campaigns/${id}` : "/campaigns")}
        >
          {t("campaigns.edit.cancel")}
        </Button>
      </div>
    </form>
  );
}
