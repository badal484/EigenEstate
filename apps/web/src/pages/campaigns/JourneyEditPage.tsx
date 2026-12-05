import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";
import {
  CONDITION_CHECKS,
  JOURNEY_EXITS,
  JOURNEY_TRIGGERS,
  type JourneyBody,
  type JourneyExit,
  type JourneyPersonView,
  type JourneyResultsView,
  type JourneyStep,
  type JourneyView,
  VOICE_GOAL_PURPOSE,
  VOICE_GOALS,
  allSteps,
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
  Table,
} from "../../components/ui/index.ts";
import { JOURNEYS_KEY, useCampaignT, useTemplateOptions } from "../../campaigns/common.tsx";
import { useFmt } from "../../crm/format.ts";
import { TextLink, useMemberOptions, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction, useDynamicT } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { useJourneySummary } from "./JourneysPage.tsx";

type StepType = JourneyStep["type"];
const STEP_TYPES: StepType[] = [
  "WAIT",
  "SEND_TEMPLATE",
  "AI_CALL",
  "CONDITION",
  "CREATE_TASK",
  "ASSIGN",
  "TAG",
  "UPDATE_REQUIREMENT",
  "NOTIFY_TEAM",
];
const REQ_FIELDS = ["possession", "financing", "cities", "localities", "unitTypes"] as const;

let counter = 0;
const newId = (type: StepType) =>
  `${type.toLowerCase().slice(0, 8)}_${Date.now().toString(36)}${counter++}`;

function blank(type: StepType): JourneyStep {
  const id = newId(type);
  switch (type) {
    case "WAIT":
      return { id, type, minutes: 60 };
    case "SEND_TEMPLATE":
      return { id, type, templateKey: "", channels: ["WHATSAPP", "SMS", "EMAIL"] };
    case "AI_CALL":
      return { id, type, goal: "CONFIRM_SITE_VISIT" };
    case "CONDITION":
      return { id, type, check: "REPLIED", value: null, yes: [], no: [] };
    case "CREATE_TASK":
      return { id, type, title: { en: "" }, dueInDays: 0 };
    case "ASSIGN":
      return { id, type, userId: null };
    case "TAG":
      return { id, type, add: "", remove: null };
    case "UPDATE_REQUIREMENT":
      return { id, type, field: "possession", value: "" };
    case "NOTIFY_TEAM":
      return { id, type, text: { en: "" }, to: "OWNER" };
  }
}

/** One step's fields. */
function StepFields({
  step,
  purpose,
  onChange,
}: {
  step: JourneyStep;
  purpose: "MARKETING" | "SERVICE";
  onChange: (s: JourneyStep) => void;
}) {
  const { t } = useTranslation();
  const ct = useCampaignT();
  const dt = useDynamicT();
  const templates = useTemplateOptions();
  const members = useMemberOptions(t("campaigns.journeys.contactOwner"));
  switch (step.type) {
    case "WAIT":
      return (
        <Input
          type="number"
          min={1}
          label={t("campaigns.journeys.waitMinutes")}
          hint={t("campaigns.journeys.waitHours", {
            count: Math.round(((step.minutes ?? 0) / 60) * 10) / 10,
          })}
          value={step.minutes ?? ""}
          onChange={(e) =>
            onChange({ id: step.id, type: "WAIT", minutes: Number(e.target.value) || 1 })
          }
        />
      );
    case "SEND_TEMPLATE":
      return (
        <div className="flex flex-col gap-2">
          <Select
            label={t("campaigns.edit.template")}
            value={step.templateKey}
            onChange={(e) => onChange({ ...step, templateKey: e.target.value })}
            options={[
              { value: "", label: t("campaigns.edit.chooseTemplate") },
              ...(templates.data ?? [])
                .filter((x) => purpose === "MARKETING" || x.purpose === "SERVICE")
                .map((x) => ({ value: x.key, label: x.name })),
            ]}
          />
          <div className="flex flex-wrap gap-4">
            {(["WHATSAPP", "SMS", "EMAIL"] as const).map((ch) => (
              <Checkbox
                key={ch}
                label={ct("channel", ch)}
                checked={step.channels.includes(ch)}
                onChange={(e) =>
                  onChange({
                    ...step,
                    channels: e.target.checked
                      ? [...step.channels, ch]
                      : step.channels.filter((c) => c !== ch),
                  })
                }
              />
            ))}
          </div>
        </div>
      );
    case "AI_CALL":
      return (
        <Select
          label={t("campaigns.edit.voiceGoal")}
          value={step.goal}
          onChange={(e) =>
            onChange({ ...step, goal: e.target.value as (typeof VOICE_GOALS)[number] })
          }
          options={VOICE_GOALS.filter(
            (g) => purpose === "MARKETING" || VOICE_GOAL_PURPOSE[g] === "SERVICE",
          ).map((g) => ({ value: g, label: ct("goal", g) }))}
        />
      );
    case "CONDITION":
      return (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Select
            label={t("campaigns.journeys.stepType.CONDITION")}
            value={step.check}
            onChange={(e) =>
              onChange({ ...step, check: e.target.value as (typeof CONDITION_CHECKS)[number] })
            }
            options={CONDITION_CHECKS.map((c) => ({
              value: c,
              label: dt(`campaigns.journeys.check.${c}`),
            }))}
          />
          {["STAGE_IS", "CHANNEL_ALLOWED", "HAS_TAG", "REQUIREMENT_FILLED"].includes(
            step.check,
          ) && (
            <Input
              label={t("campaigns.journeys.checkValue")}
              value={step.value ?? ""}
              onChange={(e) => onChange({ ...step, value: e.target.value || null })}
            />
          )}
        </div>
      );
    case "CREATE_TASK":
      return (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Input
            label={t("campaigns.journeys.taskTitle")}
            value={step.title.en ?? ""}
            onChange={(e) => onChange({ ...step, title: { ...step.title, en: e.target.value } })}
          />
          <Input
            label={t("campaigns.journeys.taskTitleHi")}
            value={step.title.hi ?? ""}
            onChange={(e) => onChange({ ...step, title: { ...step.title, hi: e.target.value } })}
          />
          <Input
            type="number"
            min={0}
            max={60}
            label={t("campaigns.journeys.dueInDays")}
            value={step.dueInDays}
            onChange={(e) => onChange({ ...step, dueInDays: Number(e.target.value) || 0 })}
          />
        </div>
      );
    case "ASSIGN":
      return (
        <Select
          label={t("campaigns.journeys.assignTo")}
          value={step.userId ?? ""}
          onChange={(e) => onChange({ ...step, userId: e.target.value || null })}
          options={members}
        />
      );
    case "TAG":
      return (
        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t("campaigns.journeys.tagAdd")}
            value={step.add ?? ""}
            onChange={(e) => onChange({ ...step, add: e.target.value || null })}
          />
          <Input
            label={t("campaigns.journeys.tagRemove")}
            value={step.remove ?? ""}
            onChange={(e) => onChange({ ...step, remove: e.target.value || null })}
          />
        </div>
      );
    case "UPDATE_REQUIREMENT":
      return (
        <div className="grid grid-cols-2 gap-3">
          <Select
            label={t("campaigns.journeys.reqField")}
            value={step.field}
            onChange={(e) => onChange({ ...step, field: e.target.value })}
            options={REQ_FIELDS.map((f) => ({ value: f, label: dt(`crm.req.${f}`, f) }))}
          />
          <Input
            label={t("campaigns.journeys.reqValue")}
            value={String(step.value ?? "")}
            onChange={(e) => onChange({ ...step, value: e.target.value })}
          />
        </div>
      );
    case "NOTIFY_TEAM":
      return (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Input
            label={t("campaigns.journeys.notifyText")}
            value={step.text.en ?? ""}
            onChange={(e) => onChange({ ...step, text: { ...step.text, en: e.target.value } })}
          />
          <Input
            label={t("campaigns.journeys.notifyTextHi")}
            value={step.text.hi ?? ""}
            onChange={(e) => onChange({ ...step, text: { ...step.text, hi: e.target.value } })}
          />
          <Select
            label={t("campaigns.journeys.notifyTo")}
            value={step.to}
            onChange={(e) => onChange({ ...step, to: e.target.value as "OWNER" | "ADMINS" })}
            options={[
              { value: "OWNER", label: t("campaigns.journeys.notifyOwner") },
              { value: "ADMINS", label: t("campaigns.journeys.notifyAdmins") },
            ]}
          />
        </div>
      );
  }
}

function AddStep({ label, onAdd }: { label: string; onAdd: (s: JourneyStep) => void }) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const [type, setType] = useState<StepType>("WAIT");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Select
        label={label}
        value={type}
        onChange={(e) => setType(e.target.value as StepType)}
        options={STEP_TYPES.map((s) => ({
          value: s,
          label: dt(`campaigns.journeys.stepType.${s}`),
        }))}
      />
      <Button type="button" variant="secondary" onClick={() => onAdd(blank(type))}>
        {t("campaigns.journeys.addStep")}
      </Button>
    </div>
  );
}

/** A vertical list of steps; a condition holds two indented lists (yes / no). */
function StepList({
  steps,
  purpose,
  onChange,
  depth = 0,
}: {
  steps: JourneyStep[];
  purpose: "MARKETING" | "SERVICE";
  onChange: (steps: JourneyStep[]) => void;
  depth?: number;
}) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const replace = (i: number, s: JourneyStep) => onChange(steps.map((x, j) => (j === i ? s : x)));
  const move = (i: number, by: number) => {
    const next = [...steps];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x!);
    onChange(next);
  };
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((s, i) => (
        <li key={s.id} className="rounded-md border border-slate-200 p-3 dark:border-slate-700">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              {i + 1}. {dt(`campaigns.journeys.stepType.${s.type}`)}
            </span>
            <span className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                {t("campaigns.journeys.up")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={i === steps.length - 1}
                onClick={() => move(i, 1)}
              >
                {t("campaigns.journeys.down")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onChange(steps.filter((_, j) => j !== i))}
              >
                {t("campaigns.journeys.remove")}
              </Button>
            </span>
          </div>
          <StepFields step={s} purpose={purpose} onChange={(n) => replace(i, n)} />
          {s.type === "CONDITION" && depth < 3 && (
            <div className="mt-3 grid grid-cols-1 gap-3 border-s-2 border-slate-200 ps-3 dark:border-slate-700 lg:grid-cols-2">
              {(["yes", "no"] as const).map((branch) => (
                <div key={branch} className="flex flex-col gap-2">
                  <h4 className="text-sm font-semibold">{t(`campaigns.journeys.${branch}`)}</h4>
                  <StepList
                    steps={s[branch]}
                    purpose={purpose}
                    depth={depth + 1}
                    onChange={(list) => replace(i, { ...s, [branch]: list })}
                  />
                  <AddStep
                    label={
                      branch === "yes"
                        ? t("campaigns.journeys.addYes")
                        : t("campaigns.journeys.addNo")
                    }
                    onAdd={(n) => replace(i, { ...s, [branch]: [...s[branch], n] })}
                  />
                </div>
              ))}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

const EMPTY: JourneyBody = {
  name: "",
  trigger: "LEAD_CAPTURED",
  triggerConfig: {},
  purpose: "SERVICE",
  priority: 50,
  steps: [],
  exitRules: ["REPLIED", "OPTED_OUT"],
};

export function JourneyEditPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { can } = useSession();
  const ct = useCampaignT();
  const dt = useDynamicT();
  const fmt = useFmt();
  const run = useRun();
  const summary = useJourneySummary();
  const key = [...JOURNEYS_KEY, id] as const;
  const existing = useQuery({
    queryKey: key,
    queryFn: () => api.get<JourneyView>(`/journeys/${id}`),
    enabled: Boolean(id),
  });
  const results = useQuery({
    queryKey: [...key, "results"],
    queryFn: () => api.get<JourneyResultsView>(`/journeys/${id}/results`),
    enabled: Boolean(id),
  });
  const [edits, setEdits] = useState<JourneyBody | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const loaded = existing.data;
  const form: JourneyBody =
    edits ??
    (loaded
      ? {
          name: loaded.name,
          trigger: loaded.trigger,
          triggerConfig: loaded.triggerConfig as JourneyBody["triggerConfig"],
          purpose: loaded.purpose,
          priority: loaded.priority,
          steps: loaded.version?.steps ?? [],
          exitRules: loaded.version?.exitRules ?? [],
        }
      : EMPTY);
  const set = <K extends keyof JourneyBody>(k: K, v: JourneyBody[K]) =>
    setEdits((f) => ({ ...(f ?? form), [k]: v }));
  const editable = can("journeys.manage");
  const save = useAction(async () => {
    const saved = id
      ? await api.put<JourneyView>(`/journeys/${id}`, form)
      : await api.post<JourneyView>("/journeys", form);
    await client.invalidateQueries({ queryKey: [...JOURNEYS_KEY] });
    setSavedNote(
      id && saved.version?.id !== existing.data?.version?.id
        ? t("campaigns.journeys.newVersion")
        : t("campaigns.journeys.saved"),
    );
    if (!id) void navigate(`/journeys/${saved.id}`);
  });
  if (id && existing.isPending) return <Spinner />;
  if (id && existing.isError) return <ErrorState error={existing.error} />;
  const j = existing.data;
  const needsDays = ["PAYMENT_DUE", "NO_REPLY", "DEAL_STUCK"].includes(form.trigger);
  const steps = form.steps as JourneyStep[];
  const stepName = new Map(
    allSteps(steps).map((s) => [s.id, dt(`campaigns.journeys.stepType.${s.type}`)]),
  );
  const problems = Array.isArray(save.details)
    ? (save.details as Array<{ path: string; message: string }>)
    : [];
  const older = (j?.versions ?? []).filter((v) => v.id !== j?.version?.id && v.active > 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={j ? j.name : t("campaigns.journeys.new")}
        intro={t("campaigns.journeys.stepsHint")}
      />
      {j && (
        <Card title={t("campaigns.journeys.summary")}>
          <p className="text-sm">
            {summary({ trigger: form.trigger, version: { ...j.version!, steps } })}
          </p>
        </Card>
      )}
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void save.run();
        }}
      >
        {save.error && (
          <Alert tone="error">
            <p>{problems.length ? t("campaigns.edit.invalid") : save.error}</p>
            {problems.length > 0 && (
              <ul className="list-disc ps-5">
                {problems.map((p) => (
                  <li key={`${p.path}:${p.message}`}>{p.message}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        {savedNote && !save.error && <Alert tone="success">{savedNote}</Alert>}
        <Card title={t("campaigns.edit.basics")}>
          <fieldset disabled={!editable} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              label={t("campaigns.journeys.name")}
              required
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
            />
            <Select
              label={t("campaigns.journeys.trigger")}
              value={form.trigger}
              onChange={(e) => set("trigger", e.target.value as JourneyBody["trigger"])}
              options={JOURNEY_TRIGGERS.map((x) => ({
                value: x,
                label: dt(`campaigns.journeys.triggers.${x}`),
              }))}
            />
            {needsDays && (
              <Input
                type="number"
                min={0}
                max={90}
                label={t("campaigns.journeys.days")}
                hint={t("campaigns.journeys.daysHint")}
                value={form.triggerConfig?.days ?? ""}
                onChange={(e) =>
                  set("triggerConfig", { ...form.triggerConfig, days: Number(e.target.value) })
                }
              />
            )}
            <Select
              label={t("campaigns.edit.purpose")}
              hint={t("campaigns.journeys.purposeHint")}
              value={form.purpose}
              onChange={(e) => set("purpose", e.target.value as "MARKETING" | "SERVICE")}
              options={(["SERVICE", "MARKETING"] as const).map((p) => ({
                value: p,
                label: ct("purpose", p),
              }))}
            />
            <Input
              type="number"
              min={0}
              max={100}
              label={t("campaigns.journeys.priority")}
              hint={t("campaigns.journeys.priorityHint")}
              value={form.priority ?? 50}
              onChange={(e) => set("priority", Number(e.target.value))}
            />
          </fieldset>
        </Card>
        <Card title={t("campaigns.journeys.exits")}>
          <fieldset disabled={!editable} className="flex flex-wrap gap-4">
            {JOURNEY_EXITS.map((x) => (
              <Checkbox
                key={x}
                label={dt(`campaigns.journeys.exit.${x}`)}
                checked={form.exitRules.includes(x)}
                onChange={(e) =>
                  set(
                    "exitRules",
                    e.target.checked
                      ? [...form.exitRules, x]
                      : form.exitRules.filter((r: JourneyExit) => r !== x),
                  )
                }
              />
            ))}
          </fieldset>
        </Card>
        <Card title={t("campaigns.journeys.steps")}>
          <fieldset disabled={!editable} className="flex flex-col gap-4">
            <StepList
              steps={steps}
              purpose={form.purpose}
              onChange={(list) => set("steps", list)}
            />
            <AddStep
              label={t("campaigns.journeys.addStep")}
              onAdd={(s) => set("steps", [...steps, s])}
            />
          </fieldset>
        </Card>
        {editable && (
          <div>
            <Button type="submit" loading={save.busy}>
              {t("campaigns.journeys.save")}
            </Button>
          </div>
        )}
      </form>

      {j && (
        <Card title={t("campaigns.journeys.versions")}>
          <div className="flex flex-col gap-3">
            <ul className="text-sm">
              {j.versions.map((v) => (
                <li key={v.id}>
                  {t("campaigns.journeys.versionN", { n: v.version })} · {fmt.dateTime(v.createdAt)}{" "}
                  · {t("campaigns.journeys.active")}: {fmt.number(v.active)}
                </li>
              ))}
            </ul>
            {older.length > 0 && can("journeys.migrate") && (
              <div>
                <ConfirmButton
                  variant="secondary"
                  question={t("campaigns.journeys.moveConfirm")}
                  onConfirm={async () => {
                    await run(
                      () => api.post(`/journeys/${j.id}/move-to-current`),
                      t("campaigns.journeys.moved", {
                        count: older.reduce((a, v) => a + v.active, 0),
                      }),
                      [JOURNEYS_KEY],
                    );
                  }}
                >
                  {t("campaigns.journeys.moveToCurrent")}
                </ConfirmButton>
              </div>
            )}
          </div>
        </Card>
      )}

      {results.data && (
        <Card title={t("campaigns.journeys.results")}>
          <div className="flex flex-col gap-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {t("campaigns.detail.attributionRule", results.data.windows)}
            </p>
            <p className="text-sm">
              {t("campaigns.detail.replies")}: {fmt.number(results.data.attributed.replies)} ·{" "}
              {t("campaigns.detail.visits")}: {fmt.number(results.data.attributed.visits)} ·{" "}
              {t("campaigns.detail.bookings")}: {fmt.number(results.data.attributed.bookings)}
            </p>
            <Table<JourneyResultsView["steps"][number]>
              caption={t("campaigns.journeys.results")}
              captionHidden
              rowKey={(s) => s.stepId}
              rows={results.data.steps}
              columns={[
                {
                  key: "step",
                  header: t("campaigns.journeys.step"),
                  cell: (s) => stepName.get(s.stepId) ?? s.stepId,
                },
                {
                  key: "outcome",
                  header: t("campaigns.journeys.outcome"),
                  cell: (s) =>
                    Object.entries(s.outcomes)
                      .map(([o, n]) => `${o}: ${fmt.number(n)}`)
                      .join(", "),
                },
              ]}
            />
            {Object.keys(results.data.exitReasons).length > 0 && (
              <p className="text-sm">
                {t("campaigns.journeys.exitReasons")}:{" "}
                {Object.entries(results.data.exitReasons)
                  .map(([r, n]) => `${dt(`campaigns.journeys.exit.${r}`, r)} ${fmt.number(n)}`)
                  .join(", ")}
              </p>
            )}
          </div>
        </Card>
      )}
      {id && <JourneyPeople journeyId={id} />}
    </div>
  );
}

/** The people inside the journey (newest first, in your scope); a person can take one out. */
function JourneyPeople({ journeyId }: { journeyId: string }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const dt = useDynamicT();
  const fmt = useFmt();
  const run = useRun();
  const key = [...JOURNEYS_KEY, journeyId, "people"] as const;
  const people = useQuery({
    queryKey: key,
    queryFn: () => api.get<JourneyPersonView[]>(`/journeys/${journeyId}/people`),
    refetchInterval: 5_000,
  });
  if (!people.data) return null;
  return (
    <Card title={t("campaigns.journeys.people")}>
      {people.data.length === 0 ? (
        <p className="text-sm text-slate-500">{t("campaigns.journeys.nobody")}</p>
      ) : (
        <Table<JourneyPersonView>
          caption={t("campaigns.journeys.people")}
          rowKey={(p) => p.id}
          rows={people.data}
          columns={[
            {
              key: "c",
              header: t("campaigns.detail.contact"),
              cell: (p) => <TextLink to={`/contacts/${p.contactId}`}>{p.contactName}</TextLink>,
            },
            {
              key: "s",
              header: t("campaigns.journeys.status"),
              cell: (p) => dt(`campaigns.journeys.personStatus.${p.status}`, p.status),
            },
            { key: "st", header: t("campaigns.journeys.step"), cell: (p) => p.stepId ?? "—" },
            {
              key: "v",
              header: t("campaigns.journeys.version"),
              numeric: true,
              cell: (p) => fmt.number(p.version),
            },
            {
              key: "n",
              header: t("campaigns.journeys.nextStep"),
              cell: (p) => (p.nextRunAt ? fmt.dateTime(p.nextRunAt) : "—"),
            },
            {
              key: "x",
              header: t("campaigns.journeys.leftBecause"),
              cell: (p) =>
                p.exitReason ? dt(`campaigns.journeys.exit.${p.exitReason}`, p.exitReason) : "—",
            },
            {
              key: "a",
              header: t("campaigns.detail.actions"),
              cell: (p) =>
                p.status === "ACTIVE" && can("journeys.manage") ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      void run(
                        () => api.post(`/journeys/${journeyId}/people/${p.id}/remove`, {}),
                        t("campaigns.journeys.removed"),
                        [key],
                      )
                    }
                  >
                    {t("campaigns.journeys.removePerson")}
                  </Button>
                ) : null,
            },
          ]}
        />
      )}
    </Card>
  );
}
