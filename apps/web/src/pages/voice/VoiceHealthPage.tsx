import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { VoiceHealth } from "@eigen/shared";
import {
  Card,
  Checkbox,
  ErrorState,
  PageHeader,
  Select,
  Spinner,
} from "../../components/ui/index.ts";
import { useEnumT } from "../../crm/format.ts";
import { Badge, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { METRIC_KEYS, useMs, VOICE_KEY } from "../../voice/common.tsx";

/** Speed of every step of a turn (percentiles) and failure counts. */
export function VoiceHealthPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const ms = useMs();
  const [days, setDays] = useState("7");
  const [includeTests, setIncludeTests] = useState(true);
  const health = useQuery({
    queryKey: [...VOICE_KEY, "health", days, includeTests],
    queryFn: () =>
      api.get<VoiceHealth>(`/voice/health?days=${days}&includeTests=${String(includeTests)}`),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("voice.health.title")}
        intro={t("voice.health.intro")}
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
      {health.isPending ? (
        <Spinner />
      ) : health.isError ? (
        <ErrorState error={health.error} onRetry={() => void health.refetch()} />
      ) : (
        <>
          <Card title={t("voice.health.speed")}>
            <p className="mb-3 text-sm text-ink-muted ">
              {t("voice.health.target", {
                p50: ms(health.data.targets.p50Ms),
                p95: ms(health.data.targets.p95Ms),
                calls: health.data.calls,
                turns: health.data.turns,
              })}
            </p>
            <div className="relative overflow-x-auto">
              <table className="w-full text-sm" data-testid="voice-health">
                <caption className="sr-only">{t("voice.health.speed")}</caption>
                <thead>
                  <tr className="border-b border-border ">
                    <th scope="col" className="py-2 pr-4 text-left font-medium">
                      {t("voice.health.step")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.health.p50")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.health.p90")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.health.p95")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("voice.health.samples")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {METRIC_KEYS.map((k) => {
                    const p = health.data.percentiles[k];
                    const total = k === "totalMs";
                    const over =
                      total &&
                      p &&
                      ((p.p50 ?? 0) > health.data.targets.p50Ms ||
                        (p.p95 ?? 0) > health.data.targets.p95Ms);
                    return (
                      <tr key={k} className="border-b border-border ">
                        <th scope="row" className="py-2 pr-4 text-left font-normal">
                          {enumT("voiceMetric", k)}
                          {total && p && p.n > 0 && (
                            <span className="ml-2">
                              <Badge tone={over ? "red" : "green"}>
                                {over ? t("voice.health.overTarget") : t("voice.health.onTarget")}
                              </Badge>
                            </span>
                          )}
                        </th>
                        <td className="py-2 pr-4 text-right tabular-nums">{ms(p?.p50)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{ms(p?.p90)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{ms(p?.p95)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{p?.n ?? 0}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          {Object.keys(health.data.byLocale ?? {}).length > 0 && (
            <Card title={t("voice.health.byLocale")}>
              <div className="relative overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th scope="col" className="py-2 pr-4 text-left font-medium">
                        {t("voice.health.step")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.p50")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.p90")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.p95")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.samples")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(health.data.byLocale).map(([loc, stages]) => (
                      <tr key={loc} className="border-b border-border">
                        <th scope="row" className="py-2 pr-4 text-left font-normal">
                          {loc}
                        </th>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {ms(stages.totalMs?.p50)}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {ms(stages.totalMs?.p90)}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {ms(stages.totalMs?.p95)}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {stages.totalMs?.n ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {Object.keys(health.data.byProvider ?? {}).length > 0 && (
            <Card title={t("voice.health.byProvider")}>
              <div className="relative overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th scope="col" className="py-2 pr-4 text-left font-medium">
                        {t("voice.health.step")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.p50")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.p90")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.p95")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.samples")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(health.data.byProvider).map(([prov, stages]) => (
                      <tr key={prov} className="border-b border-border">
                        <th scope="row" className="py-2 pr-4 text-left font-normal">
                          {prov}
                        </th>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {ms(stages.totalMs?.p50)}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {ms(stages.totalMs?.p90)}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {ms(stages.totalMs?.p95)}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {stages.totalMs?.n ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {health.data.alerts?.length > 0 && (
            <Card title={t("voice.health.alertsTitle")}>
              <ul className="flex flex-col gap-2 text-sm">
                {health.data.alerts.map((a, i) => (
                  <li key={`${a.kind}-${i}`} className="flex items-center justify-between gap-4">
                    <span>{a.message}</span>
                    <Badge tone={a.severity === "HIGH" ? "red" : "amber"}>{a.kind}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {health.data.costPerMinute?.length > 0 && (
            <Card title={t("voice.health.costTitle")}>
              <div className="relative overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th scope="col" className="py-2 pr-4 text-left font-medium">
                        {t("voice.health.costProfile")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.costMinutes")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.costStt")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.costTts")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.costModel")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.costTelephony")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("voice.health.costTotal")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {health.data.costPerMinute.map((c) => (
                      <tr key={c.profile} className="border-b border-border">
                        <th scope="row" className="py-2 pr-4 text-left font-normal">
                          {c.profile}
                        </th>
                        <td className="py-2 pr-4 text-right tabular-nums">{c.minutes}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{c.sttPaisePerMin}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{c.ttsPaisePerMin}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{c.modelPaisePerMin}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">
                          {c.telephonyPaisePerMin}
                        </td>
                        <td className="py-2 pr-4 text-right font-medium tabular-nums">
                          {c.totalPaisePerMin}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          <Card title={t("voice.health.failures")}>
            {Object.keys(health.data.failures).length ? (
              <ul className="flex flex-col gap-1 text-sm">
                {Object.entries(health.data.failures).map(([k, v]) => (
                  <li key={k} className="flex justify-between gap-4">
                    <span>{enumT("voiceFailure", k)}</span>
                    <span className="tabular-nums">{v}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-muted">{t("voice.health.noFailures")}</p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
