import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type ReplayCase, SUPPORTED_LOCALES, type VoiceQuality } from "@eigen/shared";
import {
  Card,
  Checkbox,
  ConfirmButton,
  ErrorState,
  PageHeader,
  Select,
  Spinner,
} from "../../components/ui/index.ts";
import { useFmt } from "../../crm/format.ts";
import { Badge, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { useDuration, VOICE_KEY } from "../../voice/common.tsx";

const languageName = (code: string) =>
  SUPPORTED_LOCALES.find((l) => l.code === code)?.nativeName ?? code;

/** "v19@3fa2c1d9…" → "v19 (3fa2c1)". */
const versionName = (id: string) => {
  const [version, hash] = id.split("@");
  return hash ? `${version} (${hash.slice(0, 6)})` : (version ?? id);
};

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/**
 * Call quality (ADR 0088): what the automatic flags and the call judge found, per problem,
 * language and advisor prompt version, and the worst calls to listen to first.
 */
export function VoiceQualityPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const duration = useDuration();
  const [days, setDays] = useState("1");
  const [includeTests, setIncludeTests] = useState(true);
  const quality = useQuery({
    queryKey: [...VOICE_KEY, "quality", days, includeTests],
    queryFn: () =>
      api.get<VoiceQuality>(`/voice/quality?days=${days}&includeTests=${String(includeTests)}`),
  });
  const problemName = (tag: string) => t(`voice.autoFlag.${tag}`, { defaultValue: tag });
  const groupHead = (first: string) => (
    <thead>
      <tr className="border-b border-border">
        <th scope="col" className="py-2 pr-4 text-left font-medium">
          {first}
        </th>
        <th scope="col" className="py-2 pr-4 text-right font-medium">
          {t("voice.quality.calls")}
        </th>
        <th scope="col" className="py-2 pr-4 text-right font-medium">
          {t("voice.quality.withProblems")}
        </th>
        <th scope="col" className="py-2 pr-4 text-right font-medium">
          {t("voice.quality.problemsPerCall")}
        </th>
      </tr>
    </thead>
  );
  const groupCells = (g: VoiceQuality["byPromptVersion"][number]) => (
    <>
      <td className="py-2 pr-4 text-right">{g.calls}</td>
      <td className="py-2 pr-4 text-right">
        {t("voice.quality.share", {
          n: g.callsWithProblems,
          pct: pct(g.callsWithProblems, g.calls),
        })}
      </td>
      <td className="py-2 pr-4 text-right">{(g.problems / Math.max(1, g.calls)).toFixed(1)}</td>
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("voice.quality.title")}
        intro={t("voice.quality.intro")}
        actions={<TextLink to="/voice/calls">{t("voice.health.calls")}</TextLink>}
      />
      <Card>
        <div className="flex flex-wrap items-end gap-4">
          <Select
            label={t("voice.health.period")}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            options={["1", "7", "30", "90"].map((d) => ({
              value: d,
              label: t("voice.health.days", { count: Number(d) }),
            }))}
          />
          <Checkbox
            label={t("voice.health.includeTests")}
            checked={includeTests}
            onChange={(e) => setIncludeTests(e.target.checked)}
          />
        </div>
      </Card>
      {quality.isPending ? (
        <Spinner />
      ) : quality.isError ? (
        <ErrorState error={quality.error} onRetry={() => void quality.refetch()} />
      ) : (
        <>
          <Card>
            <p className="text-sm" data-testid="voice-quality-totals">
              {t("voice.quality.totals", {
                calls: quality.data.calls,
                reviewed: quality.data.reviewed,
                withProblems: quality.data.callsWithProblems,
              })}
            </p>
          </Card>

          <Card title={t("voice.quality.worst")}>
            {quality.data.worst.length === 0 ? (
              <p className="text-sm text-ink-muted">{t("voice.quality.worstNone")}</p>
            ) : (
              <ol className="flex flex-col gap-4" data-testid="voice-quality-worst">
                {quality.data.worst.map((c) => (
                  <li key={c.callId} className="border-b border-border pb-3 last:border-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <TextLink to={`/voice/calls/${c.callId}`}>
                        {fmt.dateTime(c.startedAt)}
                      </TextLink>
                      <span className="text-ink-muted">
                        {c.language ? languageName(c.language) : "—"} ·{" "}
                        {duration(c.durationSeconds)}
                      </span>
                      {c.testMode && <Badge tone="slate">{t("voice.quality.test")}</Badge>}
                    </div>
                    {c.verdict && <p className="mt-1 text-sm">{c.verdict}</p>}
                    <ul className="mt-1 flex flex-wrap gap-1">
                      {c.problems.map((p, i) => (
                        <li key={`${p.tag}-${p.turnSeq ?? "call"}-${i}`}>
                          <Badge tone="amber">
                            {problemName(p.tag)}
                            {p.turnSeq !== null &&
                              ` · ${t("voice.detail.autoFlagLine", { seq: p.turnSeq })}`}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card title={t("voice.quality.byProblem")}>
            {quality.data.byProblem.length === 0 ? (
              <p className="text-sm text-ink-muted">{t("voice.quality.noProblems")}</p>
            ) : (
              <div className="relative overflow-x-auto">
                <table className="w-full text-sm" data-testid="voice-quality-problems">
                  <caption className="sr-only">{t("voice.quality.byProblem")}</caption>
                  <thead>
                    <tr className="border-b border-border">
                      <th scope="col" className="py-2 pr-4 text-left font-medium">
                        {t("voice.quality.problem")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.quality.callsWithIt")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.quality.times")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {quality.data.byProblem.map((p) => (
                      <tr key={p.tag} className="border-b border-border last:border-0">
                        <td className="py-2 pr-4">{problemName(p.tag)}</td>
                        <td className="py-2 pr-4 text-right">
                          {t("voice.quality.share", {
                            n: p.calls,
                            pct: pct(p.calls, quality.data.calls),
                          })}
                        </td>
                        <td className="py-2 pr-4 text-right">{p.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title={t("voice.quality.byLanguage")}>
            <div className="relative overflow-x-auto">
              <table className="w-full text-sm" data-testid="voice-quality-languages">
                <caption className="sr-only">{t("voice.quality.byLanguage")}</caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className="py-2 pr-4 text-left font-medium">
                      {t("voice.quality.language")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.quality.calls")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.quality.withProblems")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.quality.problemsPerCall")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.detail.hearing")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {quality.data.byLanguage.map((g) => (
                    <tr key={g.key} className="border-b border-border last:border-0">
                      <td className="py-2 pr-4">{languageName(g.key)}</td>
                      {groupCells(g)}
                      <td className="py-2 pr-4 text-right">
                        {g.hearingWords
                          ? t("voice.quality.heardRight", {
                              pct: 100 - pct(g.hearingEdits, g.hearingWords),
                              words: g.hearingWords,
                            })
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title={t("voice.quality.byVersion")}>
            <p className="mb-3 text-sm text-ink-muted">{t("voice.quality.byVersionIntro")}</p>
            <div className="relative overflow-x-auto">
              <table className="w-full text-sm" data-testid="voice-quality-versions">
                <caption className="sr-only">{t("voice.quality.byVersion")}</caption>
                {groupHead(t("voice.quality.version"))}
                <tbody>
                  {quality.data.byPromptVersion.map((g) => (
                    <tr key={g.key} className="border-b border-border last:border-0">
                      <td className="py-2 pr-4">
                        {g.key === "unknown"
                          ? t("voice.quality.versionUnknown")
                          : versionName(g.key)}
                      </td>
                      {groupCells(g)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
      <ReplayTestsCard />
    </div>
  );
}

/**
 * Replay tests (ADR 0089): bad moments saved from calls. `pnpm voice:replay` replays them on a
 * new advisor version; a version from v21 on goes live only when they all pass.
 */
function ReplayTestsCard() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { can } = useSession();
  const qc = useQueryClient();
  const key = [...VOICE_KEY, "replays"];
  const replays = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ items: ReplayCase[] }>("/voice/replays"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/voice/replays/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: VOICE_KEY }),
  });
  return (
    <Card title={t("voice.replay.title")}>
      <p className="mb-3 text-sm text-ink-muted">{t("voice.replay.intro")}</p>
      {replays.isPending ? (
        <Spinner />
      ) : replays.isError ? (
        <ErrorState error={replays.error} onRetry={() => void replays.refetch()} />
      ) : replays.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t("voice.replay.none")}</p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="voice-replays">
          {replays.data.items.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-2 border-b border-border pb-2 text-sm last:border-0"
            >
              <TextLink to={`/voice/calls/${r.callId}`}>{fmt.dateTime(r.callStartedAt)}</TextLink>
              <Badge tone="amber">{t(`voice.autoFlag.${r.tag}`, { defaultValue: r.tag })}</Badge>
              <span className="text-ink-muted">
                {t("voice.detail.autoFlagLine", { seq: r.turnSeq })}
              </span>
              {r.lastPassed === null ? (
                <Badge tone="slate">{t("voice.replay.notRun")}</Badge>
              ) : (
                <Badge tone={r.lastPassed ? "green" : "red"}>
                  {t(r.lastPassed ? "voice.replay.passedOn" : "voice.replay.failedOn", {
                    version: r.lastVersion,
                  })}
                </Badge>
              )}
              {r.lastWhy && <span className="text-ink-muted">{r.lastWhy}</span>}
              {can("voice.manage") && (
                <ConfirmButton
                  size="sm"
                  variant="ghost"
                  question={t("voice.replay.removeQuestion")}
                  onConfirm={async () => {
                    await remove.mutateAsync(r.id);
                  }}
                >
                  {t("voice.replay.remove")}
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
