import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import type { CallDetail, ReplayCase } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  PageHeader,
  Select,
  Spinner,
} from "../../components/ui/index.ts";
import { useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Facts, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import {
  CallStatusBadge,
  METRIC_KEYS,
  OutcomeBadge,
  recordingUrl,
  Transcript,
  useDuration,
  useMs,
  VOICE_KEY,
} from "../../voice/common.tsx";

/** One call: recording, transcript, summary, tools, handover, cost and speed per turn. */
export function CallDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const ms = useMs();
  const duration = useDuration();
  const call = useQuery({
    queryKey: [...VOICE_KEY, "call", id],
    queryFn: () => api.get<CallDetail>(`/voice/calls/${id}`),
    // A live call keeps updating; a finished one waits for its after-call summary.
    refetchInterval: (q) => {
      const d = q.state.data;
      return d && (!d.endedAt || !d.afterCallDone) ? 3000 : false;
    },
  });
  if (call.isPending) return <Spinner />;
  if (call.isError) return <ErrorState error={call.error} onRetry={() => void call.refetch()} />;
  const c = call.data;
  const agentTurns = c.transcript.filter((turn) => turn.speaker === "AGENT" && turn.metrics);
  const tools = c.transcript.flatMap((turn) => turn.tools);
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title={t("voice.detail.title", { when: fmt.dateTime(c.startedAt) })}
        intro={t("voice.detail.intro")}
        actions={<TextLink to="/voice/calls">{t("voice.detail.back")}</TextLink>}
      />
      {c.testMode && <Alert tone="info">{t("voice.detail.testCall")}</Alert>}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title={t("voice.detail.recording")}>
            {c.hasRecording ? (
              <audio controls preload="none" src={recordingUrl(c.id)} className="w-full">
                {t("voice.detail.noAudioSupport")}
              </audio>
            ) : (
              <p className="text-sm text-ink-muted">{enumT("recordingState", c.recordingState)}</p>
            )}
          </Card>
          <Card title={t("voice.detail.summary")}>
            {c.summary ? (
              <div className="flex flex-col gap-2" data-testid="call-summary">
                <p className="whitespace-pre-wrap text-sm">{c.summary}</p>
                {c.nextStep && (
                  <p className="text-sm">
                    <span className="font-medium">{t("voice.detail.nextStep")}</span> {c.nextStep}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-ink-muted">
                {c.endedAt ? t("voice.detail.summaryPending") : t("voice.detail.inProgress")}
              </p>
            )}
          </Card>
          <Card title={t("voice.detail.transcript")}>
            <Transcript turns={c.transcript} />
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card title={t("voice.detail.facts")}>
            <div className="mb-3 flex flex-wrap gap-1">
              <CallStatusBadge status={c.status} />
              <OutcomeBadge outcome={c.outcome} />
            </div>
            <Facts
              items={[
                [t("voice.calls.direction"), enumT("callDirection", c.direction)],
                [t("voice.detail.mode"), enumT("callMode", c.mode)],
                [
                  t("voice.calls.contact"),
                  c.contact ? (
                    <TextLink to={`/contacts/${c.contact.id}`}>{c.contact.name}</TextLink>
                  ) : (
                    "—"
                  ),
                ],
                [t("voice.detail.from"), c.fromNumber ?? "—"],
                [t("voice.detail.to"), c.toNumber ?? "—"],
                [t("voice.calls.duration"), duration(c.durationSeconds)],
                [t("voice.calls.languages"), c.languages.join(", ") || "—"],
                [t("voice.detail.ended"), fmt.dateTime(c.endedAt)],
                ...(c.failureReason
                  ? ([
                      [
                        t("voice.detail.failure"),
                        c.failureReason === "CALL_SCREENER" || c.failureReason === "VOICEMAIL"
                          ? t(`campaigns.reason.${c.failureReason}`)
                          : c.failureReason,
                      ],
                    ] as Array<[string, string]>)
                  : []),
              ]}
            />
          </Card>
          <Card title={t("voice.detail.handover")}>
            {c.handover ? (
              <Facts
                items={[
                  [t("voice.detail.reason"), enumT("handoverReason", c.handover.reason)],
                  [t("voice.detail.target"), c.handover.target ?? "—"],
                  [t("voice.detail.result"), enumT("transferResult", c.handover.result)],
                ]}
              />
            ) : (
              <p className="text-sm text-ink-muted">{t("voice.detail.noHandover")}</p>
            )}
          </Card>
          <Card title={t("voice.detail.tools")}>
            {tools.length ? (
              <ul className="flex flex-wrap gap-1">
                {tools.map((tool, i) => (
                  <li key={`${tool.name}-${i}`}>
                    <Badge tone={tool.ok ? "blue" : "red"}>
                      <code>{tool.name}</code> · {ms(tool.ms)}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-muted">{t("voice.detail.noTools")}</p>
            )}
          </Card>
          <Card title={t("voice.detail.cost")}>
            <Facts
              items={[
                [t("voice.cost.telephony"), fmt.money(c.cost.telephonyMinor)],
                [t("voice.cost.stt"), fmt.money(c.cost.sttMinor)],
                [t("voice.cost.tts"), fmt.money(c.cost.ttsMinor)],
                [t("voice.cost.model"), fmt.money(c.cost.modelMinor)],
                [t("voice.cost.total"), fmt.money(c.cost.totalMinor)],
              ]}
            />
          </Card>
          <Card title={t("voice.detail.quality")}>
            <div className="mb-2 flex flex-wrap gap-2">
              {c.qualityScore !== null && c.qualityScore !== undefined && (
                <Badge
                  tone={c.qualityScore >= 80 ? "green" : c.qualityScore >= 70 ? "amber" : "red"}
                >
                  {t("voice.detail.qualityScore", { score: c.qualityScore })}
                </Badge>
              )}
              {c.needsCoaching && <Badge tone="red">{t("voice.detail.needsCoaching")}</Badge>}
            </div>
            <Facts
              items={[
                [t("voice.detail.playbook"), c.playbookGoal ?? "—"],
                [t("voice.detail.stage"), c.playbookStage ?? "—"],
                [
                  t("voice.detail.p50"),
                  c.latencyP50Ms !== null && c.latencyP50Ms !== undefined
                    ? ms(c.latencyP50Ms)
                    : "—",
                ],
                [
                  t("voice.detail.p95"),
                  c.latencyP95Ms !== null && c.latencyP95Ms !== undefined
                    ? ms(c.latencyP95Ms)
                    : "—",
                ],
                [
                  t("voice.detail.hearing"),
                  c.hearing && c.hearing.words > 0
                    ? t("voice.detail.hearingValue", {
                        pct: Math.max(0, Math.round((1 - c.hearing.edits / c.hearing.words) * 100)),
                        words: c.hearing.words,
                        lines: c.hearing.lines,
                      })
                    : "—",
                ],
              ]}
            />
            {c.coachingNotes && <p className="mt-2 text-sm text-ink-muted ">{c.coachingNotes}</p>}
          </Card>
        </div>
      </div>
      <Card title={t("voice.detail.speed")}>
        {agentTurns.length ? (
          <div
            tabIndex={0}
            className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t("voice.detail.speed")}</caption>
              <thead>
                <tr className="border-b border-border ">
                  <th scope="col" className="py-2 pr-4 text-left font-medium">
                    {t("voice.detail.turn")}
                  </th>
                  {METRIC_KEYS.map((k) => (
                    <th key={k} scope="col" className="py-2 pr-4 text-right font-medium">
                      {enumT("voiceMetric", k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {agentTurns.map((turn) => (
                  <tr key={turn.seq} className="border-b border-border ">
                    <td className="max-w-xs truncate py-2 pr-4">{turn.text}</td>
                    {METRIC_KEYS.map((k) => (
                      <td key={k} className="py-2 pr-4 text-right tabular-nums">
                        {ms(turn.metrics?.[k])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-ink-muted">{t("voice.detail.noSpeed")}</p>
        )}
      </Card>
      <CallReviewCard callId={call.data.id} />
    </div>
  );
}

const REVIEW_TAG_OPTIONS = [
  "TOO_SLOW",
  "CUT_ME_OFF",
  "WRONG_WORD",
  "ROBOTIC",
  "WRONG_LANGUAGE",
  "MISPRONOUNCED",
] as const;

interface ReviewTag {
  id: string;
  tag: string;
  notes: string | null;
  turnSeq: number | null;
  reviewerUserId: string | null;
}

/** Tags the system adds: timing flags at the end of a call (flags.ts, "AUTO_") and the call
 * judge's findings after it ("AI_", judge.ts; "AI_REVIEWED" carries its verdict). */
const isAutoFlag = (r: ReviewTag) =>
  r.reviewerUserId === null && (r.tag.startsWith("AUTO_") || r.tag.startsWith("AI_"));
const VERDICT_TAG = "AI_REVIEWED";

function CallReviewCard({ callId }: { callId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tag, setTag] = useState<string>(REVIEW_TAG_OPTIONS[0]);
  const tagsQuery = useQuery({
    queryKey: [...VOICE_KEY, "call", callId, "tags"],
    queryFn: () => api.get<{ tags: ReviewTag[] }>(`/voice/calls/${callId}/tags`),
  });
  const addTag = useMutation({
    mutationFn: () => api.post(`/voice/calls/${callId}/tags`, { tag }),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: [...VOICE_KEY, "call", callId, "tags"] }),
  });

  // Replay tests (ADR 0089): a bad moment the AI review found, replayed on new advisor versions.
  const { can } = useSession();
  const replaysKey = [...VOICE_KEY, "call", callId, "replays"];
  const replays = useQuery({
    queryKey: replaysKey,
    queryFn: () => api.get<{ items: ReplayCase[] }>(`/voice/replays?callId=${callId}`),
  });
  const addReplay = useMutation({
    mutationFn: (r: ReviewTag) =>
      api.post(`/voice/calls/${callId}/replays`, { turnSeq: r.turnSeq, tag: r.tag }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: replaysKey }),
  });
  const replayOf = (r: ReviewTag) =>
    replays.data?.items.find((x) => x.turnSeq === r.turnSeq && x.tag === r.tag);
  const replayable = (r: ReviewTag) => r.tag.startsWith("AI_") && r.turnSeq !== null;

  const all = tagsQuery.data?.tags ?? [];
  const verdict = all.find((r) => isAutoFlag(r) && r.tag === VERDICT_TAG);
  const auto = all
    .filter((r) => isAutoFlag(r) && r.tag !== VERDICT_TAG)
    .sort((a, b) => (a.turnSeq ?? 0) - (b.turnSeq ?? 0));
  const people = all.filter((r) => !isAutoFlag(r));

  return (
    <Card title={t("voice.detail.reviewTags")}>
      <div className="mb-4" data-testid="call-auto-flags">
        <h3 className="mb-2 text-sm font-medium">{t("voice.detail.autoFlags")}</h3>
        {verdict?.notes && (
          <p className="mb-2 text-sm">
            <span className="font-medium">{t("voice.detail.aiVerdict")}: </span>
            {verdict.notes}
          </p>
        )}
        {tagsQuery.isSuccess && !auto.length ? (
          <p className="text-sm text-ink-muted">{t("voice.detail.autoFlagsNone")}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {auto.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <Badge tone={r.tag === "AUTO_SLOW_REPLY" ? "amber" : "red"}>
                  {t(`voice.autoFlag.${r.tag}`, { defaultValue: r.tag })}
                </Badge>
                {r.turnSeq !== null && (
                  <span className="text-ink-muted">
                    {t("voice.detail.autoFlagLine", { seq: r.turnSeq })}
                  </span>
                )}
                {r.notes && <span className="text-ink-muted">{r.notes}</span>}
                {replayable(r) &&
                  (() => {
                    const saved = replayOf(r);
                    if (saved) {
                      return (
                        <Badge tone={saved.lastPassed === false ? "red" : "slate"}>
                          {saved.lastPassed === null
                            ? t("voice.replay.saved")
                            : t(
                                saved.lastPassed
                                  ? "voice.replay.passedOn"
                                  : "voice.replay.failedOn",
                                {
                                  version: saved.lastVersion,
                                },
                              )}
                        </Badge>
                      );
                    }
                    return can("voice.manage") ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={addReplay.isPending && addReplay.variables?.id === r.id}
                        onClick={() => addReplay.mutate(r)}
                      >
                        {t("voice.replay.make")}
                      </Button>
                    ) : null;
                  })()}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label={t("voice.detail.reviewIssue")}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          options={REVIEW_TAG_OPTIONS.map((v) => ({ value: v, label: v }))}
        />
        <Button size="sm" loading={addTag.isPending} onClick={() => addTag.mutate()}>
          {t("voice.detail.reviewTagIssue")}
        </Button>
      </div>
      {people.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {people.map((r) => (
            <Badge key={r.id} tone="amber">
              {r.tag}
            </Badge>
          ))}
        </div>
      ) : null}
    </Card>
  );
}
