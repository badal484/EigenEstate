import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import {
  API_PREFIX,
  type CampaignResultsView,
  type CampaignView,
  ENROLLMENT_STATUSES,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import {
  CAMPAIGNS_KEY,
  CampaignStatusBadge,
  useAudiences,
  useCampaignT,
  useDayNames,
} from "../../campaigns/common.tsx";
import { useFmt } from "../../crm/format.ts";
import { Facts, TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { StopAllCard } from "./CampaignsPage.tsx";

interface EnrollmentRow {
  id: string;
  contactId: string;
  name: string;
  status: string;
  reason: string | null;
  channel: string | null;
  variant: string | null;
  locale: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  finishedAt: string | null;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-ink-muted ">{label}</dt>
      <dd className="text-xl font-semibold">{value}</dd>
    </div>
  );
}

export function CampaignDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { can, session } = useSession();
  const ct = useCampaignT();
  const fmt = useFmt();
  const run = useRun();
  const client = useQueryClient();
  const days = useDayNames();
  const audiences = useAudiences();
  const key = [...CAMPAIGNS_KEY, id] as const;
  const campaign = useQuery({
    queryKey: key,
    queryFn: () => api.get<CampaignView>(`/campaigns/${id}`),
    refetchInterval: (q) =>
      ["SCHEDULED", "RUNNING"].includes(q.state.data?.status ?? "") ? 10_000 : false,
  });
  const results = useQuery({
    queryKey: [...key, "results"],
    queryFn: () => api.get<CampaignResultsView>(`/campaigns/${id}/results`),
    enabled: Boolean(campaign.data && campaign.data.status !== "DRAFT"),
    refetchInterval: campaign.data?.status === "RUNNING" ? 15_000 : false,
  });
  const [status, setStatus] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const enrollments = useInfiniteQuery({
    queryKey: [...key, "enrollments", status],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (status) p.set("status", status);
      if (pageParam) p.set("cursor", pageParam);
      return api.get<{ items: EnrollmentRow[]; nextCursor: string | null }>(
        `/campaigns/${id}/enrollments?${p.toString()}`,
      );
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(campaign.data?.launchedAt),
  });
  const [speedEdit, setSpeed] = useState<string | null>(null);
  const speed = speedEdit ?? String(campaign.data?.perMinute ?? "");

  if (campaign.isPending) return <Spinner />;
  if (campaign.isError) return <ErrorState error={campaign.error} />;
  const c = campaign.data;
  const me = session?.user.id;
  const action = async (path: string, done: string, body?: unknown) => {
    setBusyAction(path);
    try {
      const ok = await run(() => api.post(`/campaigns/${id}/${path}`, body), done, [CAMPAIGNS_KEY]);
      // A refused action usually means this page is out of date (resumed in another tab, or
      // paused by the worker): show the campaign as it is now.
      if (!ok) await client.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
    } finally {
      setBusyAction(null);
    }
  };
  const audience = audiences.data?.find((a) => a.id === c.audienceId);
  const voice = c.channels.includes("VOICE");
  const r = results.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={c.name}
        actions={
          <div className="flex items-center gap-3">
            <CampaignStatusBadge status={c.status} />
            {can("campaigns.export") && c.launchedAt && (
              <a
                className="text-sm font-medium text-brand-marigold underline "
                href={`${API_PREFIX}/campaigns/${id}/export.csv`}
              >
                {t("campaigns.detail.export")}
              </a>
            )}
          </div>
        }
      />
      {c.status === "PAUSED" && c.pausedReason && (
        <Alert tone="warning">
          {t("campaigns.detail.pausedBecause", { reason: ct("pause", c.pausedReason) })}
        </Alert>
      )}
      {c.status === "PENDING_APPROVAL" && !c.approvedBy && (
        <Alert>
          {c.createdBy?.id === me
            ? t("campaigns.detail.selfApproval")
            : t("campaigns.detail.waitingApproval")}
        </Alert>
      )}
      {c.status === "PENDING_APPROVAL" && c.approvedBy && (
        <Alert tone="success">
          {t("campaigns.detail.approvedBy", { name: c.approvedBy.name })}
        </Alert>
      )}

      <Card title={t("campaigns.detail.actions")}>
        <div className="flex flex-wrap items-end gap-3">
          {c.status === "DRAFT" && can("campaigns.manage") && (
            <>
              <Link
                to={`/campaigns/${id}/edit`}
                className="inline-flex h-10 items-center rounded-md border border-border-control px-4 text-sm font-medium "
              >
                {t("campaigns.detail.edit")}
              </Link>
              <Button
                loading={busyAction === "launch"}
                brandLoader
                onClick={() => void action("launch", t("campaigns.detail.launched"))}
              >
                {t("campaigns.detail.launch")}
              </Button>
            </>
          )}
          {c.status === "PENDING_APPROVAL" && !c.approvedBy && can("campaigns.approve") && (
            <>
              <Button onClick={() => void action("approve", t("campaigns.detail.approved"))}>
                {t("campaigns.detail.approve")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => void action("send-back", t("campaigns.detail.sentBack"))}
              >
                {t("campaigns.detail.sendBack")}
              </Button>
            </>
          )}
          {c.status === "PENDING_APPROVAL" && can("campaigns.manage") && (
            <Button
              loading={busyAction === "launch"}
              brandLoader
              onClick={() => void action("launch", t("campaigns.detail.launched"))}
            >
              {t("campaigns.detail.launch")}
            </Button>
          )}
          {can("campaigns.manage") &&
            !voice &&
            ["DRAFT", "PENDING_APPROVAL"].includes(c.status) && (
              <Button
                variant="secondary"
                onClick={() =>
                  void run(
                    async () => {
                      const out = await api.post<{ sent: number }>(`/campaigns/${id}/test`);
                      if (!out.sent) throw new Error("none");
                    },
                    t("campaigns.detail.tested", { count: c.variants.length }),
                  )
                }
              >
                {t("campaigns.detail.test")}
              </Button>
            )}
          {voice && can("voice.test") && (
            <TextLink to="/voice/talk">{t("campaigns.detail.testVoice")}</TextLink>
          )}
          {["SCHEDULED", "RUNNING"].includes(c.status) && can("campaigns.manage") && (
            <Button
              variant="secondary"
              onClick={() => void action("pause", t("campaigns.detail.paused"))}
            >
              {t("campaigns.detail.pause")}
            </Button>
          )}
          {c.status === "PAUSED" && can("campaigns.manage") && (
            <Button onClick={() => void action("resume", t("campaigns.detail.resumed"))}>
              {t("campaigns.detail.resume")}
            </Button>
          )}
          {["SCHEDULED", "RUNNING", "PAUSED"].includes(c.status) && can("campaigns.manage") && (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void action("speed", t("campaigns.detail.speedSaved"), {
                  perMinute: Number(speed),
                });
              }}
            >
              <Input
                type="number"
                min={1}
                max={600}
                label={t("campaigns.detail.speed")}
                value={speed}
                onChange={(e) => setSpeed(e.target.value)}
              />
              <Button type="submit" variant="secondary">
                {t("campaigns.detail.speedSave")}
              </Button>
            </form>
          )}
          {!["STOPPED", "COMPLETED"].includes(c.status) && can("campaigns.manage") && (
            <ConfirmButton
              variant="danger"
              question={t("campaigns.detail.stopConfirm")}
              onConfirm={async () => {
                await action("stop", t("campaigns.detail.stopped"));
              }}
            >
              {t("campaigns.detail.stop")}
            </ConfirmButton>
          )}
        </div>
      </Card>

      {["SCHEDULED", "RUNNING", "PAUSED"].includes(c.status) && <StopAllCard />}

      <Card title={t("campaigns.detail.facts")}>
        <Facts
          items={[
            [t("campaigns.list.purpose"), ct("purpose", c.purpose)],
            ...(c.serviceReason
              ? ([[t("campaigns.detail.serviceReason"), c.serviceReason]] as Array<
                  [string, string]
                >)
              : []),
            [
              t("campaigns.detail.audience"),
              audience ? (
                <TextLink key="a" to="/campaigns/audiences">
                  {audience.name}
                </TextLink>
              ) : (
                "—"
              ),
            ],
            [t("campaigns.list.channels"), c.channels.map((ch) => ct("channel", ch)).join(" → ")],
            ...(c.voiceGoal
              ? ([[t("campaigns.detail.goal"), ct("goal", c.voiceGoal)]] as Array<[string, string]>)
              : []),
            ...c.variants.map(
              (v) =>
                [
                  t("campaigns.edit.variant", { key: v.key }),
                  `${v.templateKey} (${v.percent}%)`,
                ] as [string, string],
            ),
            [t("campaigns.edit.start"), fmt.dateTime(c.startAt)],
            [t("campaigns.edit.end"), fmt.dateTime(c.endAt)],
            [t("campaigns.edit.days"), c.allowedDays.map((d) => days[d]).join(", ")],
            [t("campaigns.edit.speed"), fmt.number(c.perMinute)],
            [
              t("campaigns.detail.budget"),
              c.budgetMinor ? fmt.money(c.budgetMinor) : t("campaigns.detail.noBudget"),
            ],
            [t("campaigns.detail.createdBy"), c.createdBy?.name ?? "—"],
          ]}
        />
      </Card>

      {r && (
        <Card title={t("campaigns.detail.results")}>
          <div className="flex flex-col gap-6">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat
                label={t("campaigns.detail.audienceSize")}
                value={r.audienceSize === null ? "—" : fmt.number(r.audienceSize)}
              />
              <Stat
                label={t("campaigns.detail.enrolled")}
                value={r.enrolled === null ? "—" : fmt.number(r.enrolled)}
              />
              <Stat label={t("campaigns.detail.cost")} value={fmt.money(r.spentMinor)} />
              <Stat
                label={t("campaigns.detail.budget")}
                value={r.budgetMinor ? fmt.money(r.budgetMinor) : t("campaigns.detail.noBudget")}
              />
              {ENROLLMENT_STATUSES.filter((s) => r.statusCounts[s]).map((s) => (
                <Stat key={s} label={ct("enrollment", s)} value={fmt.number(r.statusCounts[s]!)} />
              ))}
              {voice && (
                <>
                  <Stat label={t("campaigns.detail.placed")} value={fmt.number(r.calls.placed)} />
                  <Stat
                    label={t("campaigns.detail.answered")}
                    value={fmt.number(r.calls.answered)}
                  />
                  <Stat label={t("campaigns.detail.minutes")} value={fmt.number(r.calls.minutes)} />
                </>
              )}
            </dl>
            {Object.keys(r.delivery).length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="font-semibold">{t("campaigns.detail.delivery")}</h3>
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {Object.entries(r.delivery).map(([status, count]) => (
                    <Stat key={status} label={ct("delivery", status)} value={fmt.number(count)} />
                  ))}
                </dl>
              </section>
            )}
            <section className="flex flex-col gap-2">
              <h3 className="font-semibold">{t("campaigns.detail.costSplit")}</h3>
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                <Stat
                  label={t("campaigns.detail.costMessages")}
                  value={fmt.money(r.cost.messages)}
                />
                <Stat
                  label={t("campaigns.detail.costTelephony")}
                  value={fmt.money(r.cost.telephony)}
                />
                <Stat label={t("campaigns.detail.costSpeech")} value={fmt.money(r.cost.speech)} />
                <Stat label={t("campaigns.detail.costModel")} value={fmt.money(r.cost.model)} />
                <Stat label={t("campaigns.detail.costTotal")} value={fmt.money(r.cost.total)} />
              </dl>
              <p className="text-sm text-ink-muted ">{t("campaigns.detail.costNote")}</p>
            </section>
            {Object.keys(r.reasons).length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="font-semibold">{t("campaigns.detail.whyNot")}</h3>
                <ul className="flex flex-col gap-1 text-sm">
                  {Object.entries(r.reasons).flatMap(([status, byReason]) =>
                    Object.entries(byReason).map(([reason, count]) => (
                      <li key={`${status}:${reason}`}>
                        {ct("enrollment", status)} · {ct("reason", reason)}: {fmt.number(count)}
                      </li>
                    )),
                  )}
                </ul>
              </section>
            )}
            <section className="flex flex-col gap-2">
              <h3 className="font-semibold">{t("campaigns.detail.attribution")}</h3>
              <p className="text-sm text-ink-muted ">
                {t("campaigns.detail.attributionRule", r.windows)}
              </p>
              <dl className="grid grid-cols-3 gap-4">
                <Stat
                  label={t("campaigns.detail.replies")}
                  value={fmt.number(r.attributed.replies)}
                />
                <Stat
                  label={t("campaigns.detail.visits")}
                  value={fmt.number(r.attributed.visits)}
                />
                <Stat
                  label={t("campaigns.detail.bookings")}
                  value={fmt.number(r.attributed.bookings)}
                />
              </dl>
            </section>
            {r.byVariant.length > 0 && (
              <Table<CampaignResultsView["byVariant"][number]>
                caption={t("campaigns.detail.perVariant")}
                rowKey={(v) => v.variant}
                rows={r.byVariant}
                columns={[
                  { key: "v", header: t("campaigns.detail.variant"), cell: (v) => v.variant },
                  {
                    key: "e",
                    header: t("campaigns.detail.enrolled"),
                    numeric: true,
                    cell: (v) => fmt.number(v.enrolled),
                  },
                  {
                    key: "c",
                    header: t("campaigns.detail.completed"),
                    numeric: true,
                    cell: (v) => fmt.number(v.completed),
                  },
                  {
                    key: "r",
                    header: t("campaigns.detail.replies"),
                    numeric: true,
                    cell: (v) => fmt.number(v.replies),
                  },
                  {
                    key: "s",
                    header: t("campaigns.detail.visits"),
                    numeric: true,
                    cell: (v) => fmt.number(v.visits),
                  },
                  {
                    key: "b",
                    header: t("campaigns.detail.bookings"),
                    numeric: true,
                    cell: (v) => fmt.number(v.bookings),
                  },
                ]}
              />
            )}
            {r.byLocale.length > 0 && (
              <Table<CampaignResultsView["byLocale"][number]>
                caption={t("campaigns.detail.perLanguage")}
                rowKey={(l) => l.locale}
                rows={r.byLocale}
                columns={[
                  { key: "l", header: t("campaigns.detail.language"), cell: (l) => l.locale },
                  {
                    key: "e",
                    header: t("campaigns.detail.enrolled"),
                    numeric: true,
                    cell: (l) => fmt.number(l.enrolled),
                  },
                  {
                    key: "c",
                    header: t("campaigns.detail.completed"),
                    numeric: true,
                    cell: (l) => fmt.number(l.completed),
                  },
                  {
                    key: "r",
                    header: t("campaigns.detail.replies"),
                    numeric: true,
                    cell: (l) => fmt.number(l.replies),
                  },
                ]}
              />
            )}
          </div>
        </Card>
      )}

      {c.launchedAt && (
        <Card
          title={t("campaigns.detail.enrollments")}
          actions={
            <Select
              label={t("campaigns.list.status")}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[
                { value: "", label: t("campaigns.detail.anyStatus") },
                ...ENROLLMENT_STATUSES.map((s) => ({ value: s, label: ct("enrollment", s) })),
              ]}
            />
          }
        >
          {enrollments.isPending ? (
            <Spinner />
          ) : enrollments.isError ? (
            <ErrorState error={enrollments.error} />
          ) : (
            <div className="flex flex-col gap-3">
              <Table<EnrollmentRow>
                caption={t("campaigns.detail.enrollments")}
                captionHidden
                rowKey={(e) => e.id}
                rows={enrollments.data.pages.flatMap((p) => p.items)}
                columns={[
                  {
                    key: "contact",
                    header: t("campaigns.detail.contact"),
                    cell: (e) => <TextLink to={`/contacts/${e.contactId}`}>{e.name}</TextLink>,
                  },
                  {
                    key: "status",
                    header: t("campaigns.list.status"),
                    cell: (e) => ct("enrollment", e.status),
                  },
                  {
                    key: "reason",
                    header: t("campaigns.detail.reason"),
                    cell: (e) => (e.reason ? ct("reason", e.reason) : "—"),
                  },
                  {
                    key: "channel",
                    header: t("campaigns.eligibility.channel"),
                    cell: (e) => ct("channel", e.channel),
                  },
                  {
                    key: "variant",
                    header: t("campaigns.detail.variant"),
                    cell: (e) => e.variant ?? "—",
                  },
                  {
                    key: "attempts",
                    header: t("campaigns.detail.attempts"),
                    numeric: true,
                    cell: (e) => fmt.number(e.attempts),
                  },
                  {
                    key: "next",
                    header: t("campaigns.detail.next"),
                    cell: (e) => fmt.dateTime(e.nextAttemptAt),
                  },
                  {
                    key: "finished",
                    header: t("campaigns.detail.finished"),
                    cell: (e) => fmt.dateTime(e.finishedAt),
                  },
                ]}
              />
              {enrollments.hasNextPage && (
                <div>
                  <Button
                    variant="secondary"
                    loading={enrollments.isFetchingNextPage}
                    onClick={() => void enrollments.fetchNextPage()}
                  >
                    {t("campaigns.detail.more")}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
