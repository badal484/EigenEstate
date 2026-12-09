import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type AssignmentRuleDto,
  type ConsentOnAddDto,
  type CrmSettingsDto,
  type FirmDto,
  type LeadCaptureKeyDto,
  type Locale,
  type Paged,
  STAGE_TYPES,
  SUPPORTED_LOCALES,
  type SuppressionDto,
  type TeamDto,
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
import { currentLocale } from "../../i18n/index.ts";
import { useEnumOptions, useEnumT, useFmt, useStageName } from "../../crm/format.ts";
import {
  Badge,
  Disclosure,
  type MemberOption,
  type Stage,
  Tabs,
  TextArea,
  useMembers,
  useProjects,
  useRun,
  useStages,
} from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

type Tab = "RULES" | "PIPELINE" | "TEAMS" | "ASSIGN" | "FORMS" | "SUPPRESSION";

const toTime = (minute: number) =>
  `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const fromTime = (value: string) => {
  const [h = "0", m = "0"] = value.split(":");
  return Number(h) * 60 + Number(m);
};

/** "Leads we add are consented" (ADR 0072): the owner confirms once instead of per contact. */
function ConsentOnAdd() {
  const { t } = useTranslation();
  const { can } = useSession();
  const fmt = useFmt();
  const run = useRun();
  const [confirmed, setConfirmed] = useState(false);
  const q = useQuery({
    queryKey: ["crm", "consent-on-add"],
    queryFn: () => api.get<ConsentOnAddDto>("/crm/settings/consent-on-add"),
  });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const on = q.data.enabled;
  const save = (enabled: boolean) =>
    void run(
      () => api.put("/crm/settings/consent-on-add", { enabled, confirm: enabled || undefined }),
      t("common.saved"),
      [["crm", "consent-on-add"]],
    );
  return (
    <section
      className="mb-6 flex flex-col gap-3 border-b border-border pb-6"
      data-testid="consent-on-add"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t("crm.settings.consentOnAdd")}</h2>
        <Badge tone={on ? "green" : "slate"}>
          {on ? t("crm.settings.consentOnAddOn") : t("crm.settings.consentOnAddOff")}
        </Badge>
      </div>
      <p className="text-sm text-ink-muted">{t("crm.settings.consentOnAddIntro")}</p>
      {on && q.data.confirmedAt && (
        <p className="text-sm">
          {t("crm.settings.consentOnAddSince", { date: fmt.dateTime(q.data.confirmedAt) })}
        </p>
      )}
      {can("crm.consent.on_add") ? (
        on ? (
          <div>
            <Button variant="secondary" onClick={() => save(false)}>
              {t("crm.settings.consentOnAddTurnOff")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Checkbox
              label={t("crm.settings.consentOnAddConfirm")}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <div>
              <Button disabled={!confirmed} onClick={() => save(true)}>
                {t("crm.settings.consentOnAddTurnOn")}
              </Button>
            </div>
          </div>
        )
      ) : (
        <p className="text-xs text-ink-muted">{t("crm.settings.consentOnAddOwnerOnly")}</p>
      )}
    </section>
  );
}

function ContactRules() {
  const settings = useQuery({
    queryKey: ["crm", "settings"],
    queryFn: () => api.get<CrmSettingsDto>("/crm/settings"),
  });
  if (settings.isPending) return <Spinner />;
  if (settings.isError) return <ErrorState error={settings.error} />;
  return <ContactRulesForm initial={settings.data} />;
}

function ContactRulesForm({ initial }: { initial: CrmSettingsDto }) {
  const { t } = useTranslation();
  const run = useRun();
  const [s, setS] = useState(initial);
  const num = (k: keyof CrmSettingsDto) => (e: { target: { value: string } }) =>
    setS((x) => ({ ...x, [k]: Number(e.target.value) }));
  const days = [1, 2, 3, 4, 5, 6, 0];
  return (
    <form
      className="grid grid-cols-1 gap-4 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => api.put("/crm/settings", s), t("common.saved"), [["crm", "settings"]]);
      }}
    >
      <p className="text-sm text-ink-muted md:col-span-2 ">{t("crm.settings.rulesIntro")}</p>
      <Input
        label={t("crm.settings.quietEnds")}
        hint={t("crm.settings.quietEndsHint")}
        type="time"
        value={toTime(s.quietEndsMinute)}
        onChange={(e) => setS((x) => ({ ...x, quietEndsMinute: fromTime(e.target.value) }))}
      />
      <Input
        label={t("crm.settings.quietStarts")}
        hint={t("crm.settings.quietStartsHint")}
        type="time"
        value={toTime(s.quietStartsMinute)}
        onChange={(e) => setS((x) => ({ ...x, quietStartsMinute: fromTime(e.target.value) }))}
      />
      <fieldset className="md:col-span-2">
        <legend className="mb-2 text-sm font-medium">{t("crm.settings.avoidDays")}</legend>
        <div className="flex flex-wrap gap-4">
          {days.map((d) => (
            <Checkbox
              key={d}
              label={t(`crm.settings.day${d as 0}`)}
              checked={s.avoidDays.includes(d)}
              onChange={(e) =>
                setS((x) => ({
                  ...x,
                  avoidDays: e.target.checked
                    ? [...x.avoidDays, d]
                    : x.avoidDays.filter((y) => y !== d),
                }))
              }
            />
          ))}
        </div>
      </fieldset>
      <Input
        label={t("crm.settings.maxPerWeek")}
        type="number"
        min={0}
        max={50}
        value={s.maxMarketingPerWeek}
        onChange={num("maxMarketingPerWeek")}
      />
      <Input
        label={t("crm.settings.holdHours")}
        type="number"
        min={1}
        value={s.holdHours}
        onChange={num("holdHours")}
      />
      <Input
        label={t("crm.settings.protectionDays")}
        type="number"
        min={1}
        max={365}
        value={s.protectionDays}
        onChange={num("protectionDays")}
      />
      <Input
        label={t("crm.settings.reminderMinutes")}
        type="number"
        min={10}
        value={s.siteVisitReminderMinutes}
        onChange={num("siteVisitReminderMinutes")}
      />
      <div className="md:col-span-2">
        <Alert tone="info">{t("crm.settings.dndNote")}</Alert>
      </div>
      <div>
        <Button type="submit">{t("common.save")}</Button>
      </div>
    </form>
  );
}

interface StageDraft {
  id?: string;
  key: string | null;
  name: string;
  type: Stage["type"];
  probability: number;
  isActive: boolean;
}

function Pipeline() {
  const stages = useStages();
  if (stages.isPending) return <Spinner />;
  if (stages.isError) return <ErrorState error={stages.error} />;
  return <PipelineForm stages={stages.data} />;
}

function PipelineForm({ stages }: { stages: Stage[] }) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const stageName = useStageName();
  const run = useRun();
  const locale = currentLocale();
  const [rows, setRows] = useState<StageDraft[]>(() =>
    stages.map((s) => ({
      id: s.id,
      key: s.key,
      name: s.name[locale] ?? "",
      type: s.type,
      probability: s.probability,
      isActive: s.isActive,
    })),
  );
  const setRow = (i: number, patch: Partial<StageDraft>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: number) =>
    setRows((rs) => {
      const next = [...rs];
      const [r] = next.splice(i, 1);
      next.splice(i + by, 0, r!);
      return next;
    });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.put("/crm/pipeline", {
              stages: rows.map((r) => {
                const old = stages.find((s) => s.id === r.id);
                const name = { ...(old?.name ?? {}) } as Partial<Record<Locale, string>>;
                if (r.name.trim()) name[locale] = r.name.trim();
                else delete name[locale];
                return {
                  id: r.id,
                  key: r.key,
                  name,
                  type: r.type,
                  probability: r.probability,
                  isActive: r.isActive,
                };
              }),
            }),
          t("common.saved"),
          [["crm", "pipeline"]],
        );
      }}
    >
      <p className="text-sm text-ink-muted ">{t("crm.settings.pipelineIntro")}</p>
      <ol className="flex flex-col gap-2" data-testid="pipeline-editor">
        {rows.map((r, i) => (
          <li
            key={r.id ?? `new-${i}`}
            className="grid grid-cols-1 items-end gap-2 rounded-md border border-border p-2 md:grid-cols-6 "
          >
            <Input
              label={t("crm.settings.stageName")}
              placeholder={r.key ? stageName({ key: r.key, name: {} }) : ""}
              required={!r.key}
              value={r.name}
              onChange={(e) => setRow(i, { name: e.target.value })}
            />
            <Select
              label={t("crm.settings.stageType")}
              value={r.type}
              onChange={(e) => setRow(i, { type: e.target.value as Stage["type"] })}
              options={enumOptions("stageType", STAGE_TYPES)}
            />
            <Input
              label={t("crm.settings.probability")}
              type="number"
              min={0}
              max={100}
              value={r.probability}
              onChange={(e) => setRow(i, { probability: Number(e.target.value) })}
            />
            <Checkbox
              label={t("crm.settings.stageActive")}
              checked={r.isActive}
              onChange={(e) => setRow(i, { isActive: e.target.checked })}
            />
            <span className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={i === 0}
                aria-label={t("crm.settings.moveUp")}
                onClick={() => move(i, -1)}
              >
                ↑
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={i === rows.length - 1}
                aria-label={t("crm.settings.moveDown")}
                onClick={() => move(i, 1)}
              >
                ↓
              </Button>
            </span>
            {!r.id && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
              >
                {t("crm.plans.remove")}
              </Button>
            )}
          </li>
        ))}
      </ol>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            setRows((rs) => [
              ...rs,
              { key: null, name: "", type: "OPEN", probability: 50, isActive: true },
            ])
          }
        >
          {t("crm.settings.addStage")}
        </Button>
        <Button type="submit" size="sm">
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

function MemberChecks({
  members,
  value,
  onChange,
}: {
  members: MemberOption[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-4">
      {members
        .filter((m) => m.status === "ACTIVE")
        .map((m) => (
          <Checkbox
            key={m.userId}
            label={m.name}
            checked={value.includes(m.userId)}
            onChange={(e) =>
              onChange(
                e.target.checked ? [...value, m.userId] : value.filter((x) => x !== m.userId),
              )
            }
          />
        ))}
    </div>
  );
}

function Teams() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const run = useRun();
  const { can } = useSession();
  const members = useMembers();
  const teams = useQuery({
    queryKey: ["crm", "teams"],
    queryFn: () => api.get<TeamDto[]>("/crm/teams"),
  });
  const firms = useQuery({
    queryKey: ["crm", "firms"],
    queryFn: () => api.get<FirmDto[]>("/crm/partner-firms"),
    enabled: can("partners.view"),
  });
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  if (teams.isPending || members.isPending) return <Spinner />;
  if (teams.isError) return <ErrorState error={teams.error} />;
  const all = members.data ?? [];
  const nameOf = (id: string) => all.find((m) => m.userId === id)?.name ?? "—";
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-ink-muted ">{t("crm.settings.teamsIntro")}</p>
      {teams.data.map((team) => (
        <TeamRow key={team.id} team={team} members={all} />
      ))}
      {teams.data.length === 0 && (
        <p className="text-sm text-ink-muted">{t("crm.settings.noTeams")}</p>
      )}
      <Disclosure label={t("crm.settings.newTeam")}>
        {(close) => (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () => api.post("/crm/teams", { name, memberUserIds: picked }),
                t("crm.settings.teamSaved"),
                [["crm", "teams"]],
              ).then((ok) => {
                if (ok) {
                  setName("");
                  setPicked([]);
                  close();
                }
              });
            }}
          >
            <Input
              label={t("crm.settings.teamName")}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <MemberChecks members={all} value={picked} onChange={setPicked} />
            <div>
              <Button type="submit" size="sm">
                {t("crm.settings.saveTeam")}
              </Button>
            </div>
          </form>
        )}
      </Disclosure>
      <h3 className="font-semibold">{t("crm.settings.scopes")}</h3>
      <Table
        caption={t("crm.settings.scopes")}
        captionHidden
        rows={all.filter(
          (m) => m.status === "ACTIVE" && (m.role === "MANAGER" || m.role === "CHANNEL_PARTNER"),
        )}
        rowKey={(m) => m.membershipId}
        empty={t("crm.settings.noScopes")}
        columns={[
          { key: "name", header: t("crm.contacts.name"), cell: (m) => nameOf(m.userId) },
          {
            key: "scope",
            header: t("crm.settings.scope"),
            cell: (m) =>
              m.role === "MANAGER" ? (
                <select
                  aria-label={t("crm.settings.scopeFor", { name: m.name })}
                  value={m.managerScope}
                  onChange={(e) =>
                    void run(
                      () =>
                        api.patch(`/crm/members/${m.membershipId}/scope`, {
                          managerScope: e.target.value,
                        }),
                      t("common.saved"),
                      [["members"]],
                    )
                  }
                  className="h-8 rounded-md border border-border-control bg-surface-100 px-2 text-sm "
                >
                  <option value="COMPANY">{enumT("managerScope", "COMPANY")}</option>
                  <option value="TEAMS">{enumT("managerScope", "TEAMS")}</option>
                </select>
              ) : (
                <select
                  aria-label={t("crm.settings.firmFor", { name: m.name })}
                  value={m.channelPartnerFirmId ?? ""}
                  onChange={(e) =>
                    void run(
                      () =>
                        api.patch(`/crm/members/${m.membershipId}/scope`, {
                          channelPartnerFirmId: e.target.value || null,
                        }),
                      t("common.saved"),
                      [["members"]],
                    )
                  }
                  className="h-8 rounded-md border border-border-control bg-surface-100 px-2 text-sm "
                >
                  <option value="">{t("crm.settings.noFirm")}</option>
                  {(firms.data ?? []).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              ),
          },
        ]}
      />
    </div>
  );
}

function TeamRow({ team, members }: { team: TeamDto; members: MemberOption[] }) {
  const { t } = useTranslation();
  const run = useRun();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(team.name);
  const [picked, setPicked] = useState(team.memberUserIds);
  const names = team.memberUserIds.map((id) => members.find((m) => m.userId === id)?.name ?? "—");
  return (
    <section
      aria-label={team.name}
      className="flex flex-col gap-2 rounded-md border border-border p-3 "
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{team.name}</h3>
        <span className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setEditing((v) => !v)}>
            {t("crm.settings.editTeam")}
          </Button>
          <ConfirmButton
            size="sm"
            variant="ghost"
            question={t("crm.settings.deleteTeamConfirm", { name: team.name })}
            onConfirm={() =>
              void run(() => api.delete(`/crm/teams/${team.id}`), t("crm.settings.teamDeleted"), [
                ["crm", "teams"],
              ])
            }
          >
            {t("crm.settings.deleteTeam")}
          </ConfirmButton>
        </span>
      </div>
      <p className="text-sm text-ink-muted ">{names.join(", ") || t("crm.settings.noMembers")}</p>
      {editing && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              () => api.put(`/crm/teams/${team.id}`, { name, memberUserIds: picked }),
              t("crm.settings.teamSaved"),
              [["crm", "teams"]],
            ).then((ok) => ok && setEditing(false));
          }}
        >
          <Input
            label={t("crm.settings.teamName")}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <MemberChecks members={members} value={picked} onChange={setPicked} />
          <div>
            <Button type="submit" size="sm">
              {t("crm.settings.saveTeam")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function AssignmentRules() {
  const { t } = useTranslation();
  const run = useRun();
  const members = useMembers();
  const projects = useProjects();
  const rules = useQuery({
    queryKey: ["crm", "assignment-rules"],
    queryFn: () => api.get<AssignmentRuleDto[]>("/crm/assignment-rules"),
  });
  const [f, setF] = useState({ name: "", projectId: "", locale: "", city: "" });
  const [users, setUsers] = useState<string[]>([]);
  if (rules.isPending) return <Spinner />;
  if (rules.isError) return <ErrorState error={rules.error} />;
  const nameOf = (id: string) => members.data?.find((m) => m.userId === id)?.name ?? "—";
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted ">{t("crm.settings.assignIntro")}</p>
      <Table
        caption={t("crm.settings.assignRules")}
        captionHidden
        rows={rules.data}
        rowKey={(r) => r.id}
        empty={t("crm.settings.noRules")}
        columns={[
          { key: "name", header: t("crm.settings.ruleName"), cell: (r) => r.name },
          {
            key: "filter",
            header: t("crm.settings.ruleFilter"),
            cell: (r) =>
              [
                r.projectId ? projects.data?.find((p) => p.id === r.projectId)?.name : null,
                r.locale ? SUPPORTED_LOCALES.find((l) => l.code === r.locale)?.nativeName : null,
                r.city,
              ]
                .filter(Boolean)
                .join(" · ") || t("crm.settings.everyLead"),
          },
          {
            key: "users",
            header: t("crm.settings.ruleUsers"),
            cell: (r) => r.userIds.map(nameOf).join(", "),
          },
          {
            key: "count",
            header: t("crm.settings.ruleAssigned"),
            cell: (r) => String(r.assignedCount),
            numeric: true,
          },
          {
            key: "actions",
            header: t("crm.common.actions"),
            cell: (r) => (
              <ConfirmButton
                size="sm"
                variant="ghost"
                question={t("crm.settings.deleteRuleConfirm")}
                onConfirm={() =>
                  void run(
                    () => api.delete(`/crm/assignment-rules/${r.id}`),
                    t("crm.settings.ruleDeleted"),
                    [["crm", "assignment-rules"]],
                  )
                }
              >
                {t("crm.settings.deleteRule")}
              </ConfirmButton>
            ),
          },
        ]}
      />
      <Disclosure label={t("crm.settings.newRule")}>
        {(close) => (
          <form
            className="grid grid-cols-1 gap-3 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  api.post("/crm/assignment-rules", {
                    name: f.name,
                    userIds: users,
                    projectId: f.projectId || null,
                    locale: f.locale || null,
                    city: f.city || null,
                    position: rules.data.length,
                  }),
                t("crm.settings.ruleSaved"),
                [["crm", "assignment-rules"]],
              ).then((ok) => ok && close());
            }}
          >
            <Input
              label={t("crm.settings.ruleName")}
              required
              value={f.name}
              onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))}
            />
            <Select
              label={t("crm.visits.project")}
              value={f.projectId}
              onChange={(e) => setF((x) => ({ ...x, projectId: e.target.value }))}
              options={[
                { value: "", label: t("crm.common.any") },
                ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
            <Select
              label={t("crm.contacts.language")}
              value={f.locale}
              onChange={(e) => setF((x) => ({ ...x, locale: e.target.value }))}
              options={[
                { value: "", label: t("crm.common.any") },
                ...SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName })),
              ]}
            />
            <Input
              label={t("crm.contacts.city")}
              value={f.city}
              onChange={(e) => setF((x) => ({ ...x, city: e.target.value }))}
            />
            <fieldset className="md:col-span-2">
              <legend className="mb-2 text-sm font-medium">{t("crm.settings.ruleUsers")}</legend>
              <MemberChecks members={members.data ?? []} value={users} onChange={setUsers} />
            </fieldset>
            <div>
              <Button type="submit" size="sm" disabled={!users.length}>
                {t("crm.settings.saveRule")}
              </Button>
            </div>
          </form>
        )}
      </Disclosure>
    </div>
  );
}

function Snippet({ keyId }: { keyId: string }) {
  const { t } = useTranslation();
  const [locale, setLocale] = useState<string>("");
  const snippet = useQuery({
    queryKey: ["crm", "snippet", keyId, locale],
    queryFn: () =>
      api.get<{ locale: string; languages: string[]; html: string }>(
        `/crm/lead-capture-keys/${keyId}/snippet${locale ? `?locale=${locale}` : ""}`,
      ),
  });
  if (!snippet.data) return <Spinner />;
  return (
    <div className="flex flex-col gap-2">
      <Select
        label={t("crm.forms.snippetLanguage")}
        value={snippet.data.locale}
        onChange={(e) => setLocale(e.target.value)}
        options={snippet.data.languages.map((code) => ({
          value: code,
          label: SUPPORTED_LOCALES.find((l) => l.code === code)?.nativeName ?? code,
        }))}
      />
      <TextArea
        label={t("crm.forms.snippet")}
        hint={t("crm.forms.snippetHint")}
        readOnly
        rows={10}
        value={snippet.data.html}
        className="font-mono text-xs"
      />
      <div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void navigator.clipboard?.writeText(snippet.data.html)}
        >
          {t("crm.forms.copy")}
        </Button>
      </div>
    </div>
  );
}

function LeadForms() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const run = useRun();
  const projects = useProjects();
  const keys = useQuery({
    queryKey: ["crm", "lead-keys"],
    queryFn: () => api.get<LeadCaptureKeyDto[]>("/crm/lead-capture-keys"),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({
    name: "",
    domains: "",
    consentEn: "",
    consentHi: "",
    version: "v1",
    projectId: "",
  });
  const create = useAction(async () => {
    await api.post("/crm/lead-capture-keys", {
      name: f.name,
      allowedDomains: f.domains
        .split(",")
        .map((d) => d.trim())
        .filter(Boolean),
      consentText: { en: f.consentEn, ...(f.consentHi ? { hi: f.consentHi } : {}) },
      consentVersion: f.version,
      defaultProjectId: f.projectId || null,
    });
    setF({ name: "", domains: "", consentEn: "", consentHi: "", version: "v1", projectId: "" });
    await keys.refetch();
  });
  if (keys.isPending) return <Spinner />;
  if (keys.isError) return <ErrorState error={keys.error} />;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted ">{t("crm.forms.intro")}</p>
      {keys.data.length === 0 && <p className="text-sm text-ink-muted">{t("crm.forms.none")}</p>}
      {keys.data.map((k) => (
        <section
          key={k.id}
          aria-label={k.name}
          className="flex flex-col gap-2 rounded-md border border-border p-3 "
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">
              {k.name} {k.revokedAt && <Badge tone="red">{t("crm.forms.revoked")}</Badge>}
            </h3>
            {!k.revokedAt && (
              <span className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setOpen(open === k.id ? null : k.id)}
                >
                  {t("crm.forms.showSnippet")}
                </Button>
                <ConfirmButton
                  size="sm"
                  variant="ghost"
                  question={t("crm.forms.revokeConfirm")}
                  onConfirm={() =>
                    void run(
                      () => api.post(`/crm/lead-capture-keys/${k.id}/revoke`),
                      t("crm.forms.revokedToast"),
                      [["crm", "lead-keys"]],
                    )
                  }
                >
                  {t("crm.forms.revoke")}
                </ConfirmButton>
              </span>
            )}
          </div>
          <p className="text-xs text-ink-muted ">
            {t("crm.forms.domains", { domains: k.allowedDomains.join(", ") })} ·{" "}
            {t("crm.forms.version", { version: k.consentVersion })} · {fmt.dateTime(k.createdAt)}
          </p>
          <p className="font-mono text-xs break-all">{k.siteKey}</p>
          {open === k.id && <Snippet keyId={k.id} />}
        </section>
      ))}
      <Disclosure label={t("crm.forms.new")}>
        {() => (
          <form
            className="grid grid-cols-1 gap-3 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void create.run();
            }}
          >
            {create.error && (
              <div className="md:col-span-2">
                <Alert tone="error">{create.error}</Alert>
              </div>
            )}
            <Input
              label={t("crm.forms.name")}
              required
              value={f.name}
              onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))}
            />
            <Input
              label={t("crm.forms.allowedDomains")}
              hint={t("crm.forms.allowedDomainsHint")}
              required
              value={f.domains}
              onChange={(e) => setF((x) => ({ ...x, domains: e.target.value }))}
            />
            <div className="md:col-span-2">
              <TextArea
                label={t("crm.forms.consentEn")}
                required
                value={f.consentEn}
                onChange={(e) => setF((x) => ({ ...x, consentEn: e.target.value }))}
              />
            </div>
            <div className="md:col-span-2">
              <TextArea
                label={t("crm.forms.consentHi")}
                value={f.consentHi}
                onChange={(e) => setF((x) => ({ ...x, consentHi: e.target.value }))}
              />
            </div>
            <Input
              label={t("crm.forms.consentVersion")}
              required
              value={f.version}
              onChange={(e) => setF((x) => ({ ...x, version: e.target.value }))}
            />
            <Select
              label={t("crm.forms.defaultProject")}
              value={f.projectId}
              onChange={(e) => setF((x) => ({ ...x, projectId: e.target.value }))}
              options={[
                { value: "", label: t("crm.common.notSet") },
                ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
            <div>
              <Button type="submit" loading={create.busy}>
                {t("crm.forms.create")}
              </Button>
            </div>
          </form>
        )}
      </Disclosure>
    </div>
  );
}

function Suppressions() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const run = useRun();
  const list = useQuery({
    queryKey: ["crm", "suppressions"],
    queryFn: () => api.get<Paged<SuppressionDto>>("/crm/suppressions?limit=200"),
  });
  const [f, setF] = useState({ kind: "PHONE", value: "", reason: "" });
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted ">{t("crm.suppression.intro")}</p>
      <form
        className="grid grid-cols-1 items-end gap-3 md:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => api.post("/crm/suppressions", f), t("crm.suppression.added"), [
            ["crm", "suppressions"],
          ]).then((ok) => ok && setF((x) => ({ ...x, value: "", reason: "" })));
        }}
      >
        <Select
          label={t("crm.suppression.kind")}
          value={f.kind}
          onChange={(e) => setF((x) => ({ ...x, kind: e.target.value }))}
          options={[
            { value: "PHONE", label: t("crm.contacts.phone") },
            { value: "EMAIL", label: t("crm.contacts.email") },
          ]}
        />
        <Input
          label={t("crm.suppression.value")}
          required
          value={f.value}
          onChange={(e) => setF((x) => ({ ...x, value: e.target.value }))}
        />
        <Input
          label={t("crm.suppression.reason")}
          required
          value={f.reason}
          onChange={(e) => setF((x) => ({ ...x, reason: e.target.value }))}
        />
        <div>
          <Button type="submit" size="sm">
            {t("crm.suppression.add")}
          </Button>
        </div>
      </form>
      {list.data && (
        <Table
          caption={t("crm.suppression.title")}
          captionHidden
          rows={list.data.items}
          rowKey={(s) => s.id}
          empty={t("crm.suppression.empty")}
          columns={[
            { key: "value", header: t("crm.suppression.value"), cell: (s) => s.value },
            { key: "reason", header: t("crm.suppression.reason"), cell: (s) => s.reason },
            {
              key: "when",
              header: t("crm.common.created"),
              cell: (s) => fmt.dateTime(s.createdAt),
            },
            {
              key: "lift",
              header: t("crm.common.actions"),
              cell: (s) => (
                <ConfirmButton
                  size="sm"
                  variant="ghost"
                  question={t("crm.suppression.liftConfirm")}
                  onConfirm={() =>
                    void run(
                      () => api.post(`/crm/suppressions/${s.id}/lift`),
                      t("crm.suppression.lifted"),
                      [["crm", "suppressions"]],
                    )
                  }
                >
                  {t("crm.suppression.lift")}
                </ConfirmButton>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}

export function CrmSettingsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const tabs: Array<{ key: Tab; label: string }> = [
    ...(can("crm.settings.manage")
      ? [
          { key: "RULES" as const, label: t("crm.settings.tabRules") },
          { key: "PIPELINE" as const, label: t("crm.settings.tabPipeline") },
        ]
      : []),
    ...(can("teams.manage") ? [{ key: "TEAMS" as const, label: t("crm.settings.tabTeams") }] : []),
    ...(can("crm.settings.manage")
      ? [
          { key: "ASSIGN" as const, label: t("crm.settings.tabAssign") },
          { key: "FORMS" as const, label: t("crm.settings.tabForms") },
        ]
      : []),
    ...(can("crm.suppression.manage")
      ? [{ key: "SUPPRESSION" as const, label: t("crm.settings.tabSuppression") }]
      : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.key ?? "RULES");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader title={t("crm.settings.title")} intro={t("crm.settings.intro")} />
      <Tabs<Tab> label={t("crm.settings.title")} value={tab} onChange={setTab} tabs={tabs} />
      <Card>
        {tab === "RULES" && (
          <>
            <ConsentOnAdd />
            <ContactRules />
          </>
        )}
        {tab === "PIPELINE" && <Pipeline />}
        {tab === "TEAMS" && <Teams />}
        {tab === "ASSIGN" && <AssignmentRules />}
        {tab === "FORMS" && <LeadForms />}
        {tab === "SUPPRESSION" && <Suppressions />}
      </Card>
    </div>
  );
}
