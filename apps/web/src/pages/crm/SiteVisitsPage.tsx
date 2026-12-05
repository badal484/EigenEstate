import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { addDays, type CalendarDate, type SiteVisitDto, todayIn } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
} from "../../components/ui/index.ts";
import { ContactPicker } from "../../crm/ContactPicker.tsx";
import { isoToLocalInput, localInputToIso, useEnumT, useFmt } from "../../crm/format.ts";
import {
  Badge,
  Disclosure,
  TextArea,
  TextLink,
  type Tone,
  useMemberOptions,
  useProjects,
  useRun,
} from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

const VISIT_TONE: Record<string, Tone> = {
  SCHEDULED: "blue",
  DONE: "green",
  NO_SHOW: "red",
  CANCELLED: "slate",
};

export function ScheduleVisitForm({
  contact,
  dealId,
  enquiryId,
  onDone,
}: {
  contact?: { id: string; name: string };
  dealId?: string;
  enquiryId?: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const projects = useProjects();
  const hosts = useMemberOptions(t("crm.visits.me"));
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(contact ?? null);
  const [when, setWhen] = useState(`${addDays(todayIn(), 1)}T11:00`);
  const [projectId, setProjectId] = useState("");
  const [host, setHost] = useState("");
  const action = useAction(async () => {
    if (!picked) throw new Error(t("crm.deals.pickContact"));
    await api.post("/crm/site-visits", {
      contactId: picked.id,
      dealId: dealId ?? null,
      enquiryId: enquiryId ?? null,
      projectId: projectId || null,
      scheduledAt: localInputToIso(when),
      hostUserId: host || null,
    });
    onDone();
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-2">
          <Alert tone="error">{picked ? action.error : t("crm.deals.pickContact")}</Alert>
        </div>
      )}
      {!contact && (
        <div className="md:col-span-2">
          <ContactPicker value={picked} onChange={setPicked} />
        </div>
      )}
      <Input
        label={t("crm.visits.when")}
        hint={t("crm.visits.whenHint")}
        type="datetime-local"
        required
        value={when}
        onChange={(e) => setWhen(e.target.value)}
      />
      <Select
        label={t("crm.visits.project")}
        value={projectId}
        onChange={(e) => setProjectId(e.target.value)}
        options={[
          { value: "", label: t("crm.common.notSet") },
          ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
        ]}
      />
      <Select
        label={t("crm.visits.host")}
        value={host}
        onChange={(e) => setHost(e.target.value)}
        options={hosts}
      />
      <div className="md:col-span-2">
        <Button type="submit" loading={action.busy}>
          {t("crm.visits.schedule")}
        </Button>
      </div>
    </form>
  );
}

function VisitActions({
  visit,
  invalidate,
}: {
  visit: SiteVisitDto;
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const run = useRun();
  const [mode, setMode] = useState<"" | "DONE" | "NO_SHOW" | "RESCHEDULE" | "CANCEL">("");
  const [feedback, setFeedback] = useState("");
  const [when, setWhen] = useState(isoToLocalInput(visit.scheduledAt));
  if (visit.status !== "SCHEDULED") return null;
  if (!mode) {
    return (
      <span className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setMode("DONE")}>
          {t("crm.visits.markDone")}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setMode("NO_SHOW")}>
          {t("crm.visits.noShow")}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setMode("RESCHEDULE")}>
          {t("crm.visits.reschedule")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setMode("CANCEL")}>
          {t("crm.visits.cancel")}
        </Button>
      </span>
    );
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const body =
          mode === "RESCHEDULE"
            ? { action: mode, scheduledAt: localInputToIso(when) }
            : { action: mode, feedback: feedback || null };
        void run(
          () => api.post(`/crm/site-visits/${visit.id}`, body),
          t("crm.visits.updated"),
          invalidate,
        ).then((ok) => ok && setMode(""));
      }}
    >
      {mode === "RESCHEDULE" ? (
        <Input
          label={t("crm.visits.newTime")}
          type="datetime-local"
          required
          value={when}
          onChange={(e) => setWhen(e.target.value)}
        />
      ) : (
        <TextArea
          label={t("crm.visits.feedback")}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
        />
      )}
      <span className="flex gap-2">
        <Button type="submit" size="sm">
          {t("common.save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setMode("")}>
          {t("common.cancel")}
        </Button>
      </span>
    </form>
  );
}

export function VisitList({
  visits,
  invalidate,
}: {
  visits: SiteVisitDto[];
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const projects = useProjects();
  const { can } = useSession();
  if (!visits.length) return <p className="text-sm text-slate-500">{t("crm.visits.empty")}</p>;
  return (
    <ul
      className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800"
      data-testid="visits"
    >
      {visits.map((v) => (
        <li key={v.id} className="flex flex-col gap-2 py-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <strong>{fmt.dateTime(v.scheduledAt)}</strong>
            <TextLink to={`/contacts/${v.contactId}`}>{v.contactName}</TextLink>
            {v.projectId && (
              <span>· {projects.data?.find((p) => p.id === v.projectId)?.name ?? ""}</span>
            )}
            <Badge tone={VISIT_TONE[v.status]}>{enumT("visitStatus", v.status)}</Badge>
            {v.dealId && <TextLink to={`/deals/${v.dealId}`}>{t("crm.tasks.deal")}</TextLink>}
          </div>
          {v.feedback && <p className="text-sm text-slate-600 dark:text-slate-400">{v.feedback}</p>}
          {can("crm.contacts.edit") && <VisitActions visit={v} invalidate={invalidate} />}
        </li>
      ))}
    </ul>
  );
}

/** Week view: seven days from the chosen Monday, visits grouped by day (India time). */
export function SiteVisitsPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { can } = useSession();
  const today = todayIn();
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const [weekStart, setWeekStart] = useState<CalendarDate>(addDays(today, -weekday));
  const from = `${weekStart}T00:00:00+05:30`;
  const to = `${addDays(weekStart, 7)}T00:00:00+05:30`;
  const visits = useQuery({
    queryKey: ["crm", "visits", weekStart],
    queryFn: () =>
      api.get<SiteVisitDto[]>(
        `/crm/site-visits?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
  });
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const dayOf = (iso: string) => isoToLocalInput(iso).slice(0, 10);
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={t("crm.visits.title")} intro={t("crm.visits.intro")} />
      {can("crm.contacts.edit") && (
        <Card>
          <Disclosure label={t("crm.visits.new")}>
            {(close) => (
              <ScheduleVisitForm
                onDone={() => {
                  close();
                  void visits.refetch();
                }}
              />
            )}
          </Disclosure>
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" onClick={() => setWeekStart(addDays(weekStart, -7))}>
          {t("crm.visits.prevWeek")}
        </Button>
        <span className="font-medium">
          {t("crm.visits.week", { from: fmt.date(weekStart), to: fmt.date(addDays(weekStart, 6)) })}
        </span>
        <Button size="sm" variant="secondary" onClick={() => setWeekStart(addDays(weekStart, 7))}>
          {t("crm.visits.nextWeek")}
        </Button>
      </div>
      {visits.isPending ? (
        <Spinner />
      ) : visits.isError ? (
        <ErrorState error={visits.error} onRetry={() => void visits.refetch()} />
      ) : (
        <div
          className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4"
          data-testid="visit-calendar"
        >
          {days.map((d) => {
            const items = visits.data.filter((v) => dayOf(v.scheduledAt) === d);
            return (
              <Card
                key={d}
                title={fmt.date(d)}
                className={d === today ? "ring-2 ring-brand-600" : undefined}
              >
                <VisitList visits={items} invalidate={[["crm", "visits"]]} />
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
