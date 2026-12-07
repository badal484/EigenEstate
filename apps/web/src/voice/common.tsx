import { useTranslation } from "react-i18next";
import { API_PREFIX, type CallDetail } from "@eigen/shared";
import { GroundingBadge } from "../advisor/common.tsx";
import { useEnumT, useFmt } from "../crm/format.ts";
import { Badge, type Tone } from "../crm/ui.tsx";
import { cn } from "../lib/cn.ts";

export const VOICE_KEY = ["voice"] as const;

/** The speed steps measured on every turn, in pipeline order. */
export const METRIC_KEYS = [
  "endOfSpeechMs",
  "turnDecisionMs",
  "sttFinalMs",
  "llmFirstTokenMs",
  "groundingMs",
  "ttsFirstAudioMs",
  "networkMs",
  "totalMs",
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

const STATUS_TONE: Record<string, Tone> = {
  RINGING: "amber",
  IN_PROGRESS: "blue",
  COMPLETED: "green",
  TRANSFERRED: "violet",
  NO_ANSWER: "slate",
  BUSY: "slate",
  FAILED: "red",
};

export function CallStatusBadge({ status }: { status: string }) {
  const enumT = useEnumT();
  return <Badge tone={STATUS_TONE[status] ?? "slate"}>{enumT("callStatus", status)}</Badge>;
}

export function OutcomeBadge({ outcome }: { outcome: string | null }) {
  const enumT = useEnumT();
  if (!outcome) return null;
  const tone: Tone =
    outcome === "VISIT_BOOKED" ? "green" : outcome === "NOT_INTERESTED" ? "slate" : "violet";
  return <Badge tone={tone}>{enumT("callOutcome", outcome)}</Badge>;
}

/** "1,234 ms" in the person's language; a dash when there is no value. */
export function useMs() {
  const { t } = useTranslation();
  const fmt = useFmt();
  return (ms: number | null | undefined) =>
    ms === null || ms === undefined ? "—" : t("voice.ms", { ms: fmt.number(Math.round(ms)) });
}

export function useDuration() {
  const { t } = useTranslation();
  return (seconds: number | null) => {
    if (seconds === null) return "—";
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return m ? t("voice.duration.minutes", { m, s }) : t("voice.duration.seconds", { s });
  };
}

/** Recordings are served by the API only to people who can see the call. */
export const recordingUrl = (callId: string) => `${API_PREFIX}/voice/calls/${callId}/recording`;

export const sampleUrl = (locale: string, voice: string) =>
  `${API_PREFIX}/voice/settings/sample?locale=${encodeURIComponent(locale)}&voice=${encodeURIComponent(voice)}`;

/** Milliseconds from the start of the call as m:ss. */
export function clock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The call transcript: speaker, time, text, and for agent lines the checks and speed. */
export function Transcript({ turns }: { turns: CallDetail["transcript"] }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const ms = useMs();
  if (!turns.length) return <p className="text-sm text-ink-muted">{t("voice.detail.noTurns")}</p>;
  return (
    <ol className="flex flex-col gap-2" data-testid="call-transcript">
      {turns.map((turn) => (
        <li
          key={turn.seq}
          className={cn(
            "flex max-w-[92%] flex-col gap-1 rounded-lg px-3 py-2 text-sm",
            turn.speaker === "CALLER"
              ? "self-end bg-brand-marigold-soft "
              : turn.speaker === "SYSTEM"
                ? "self-center bg-surface-200 text-ink-muted italic "
                : "self-start bg-surface-100 shadow-sm ",
          )}
        >
          <span className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <span className="font-medium">{enumT("callSpeaker", turn.speaker)}</span>
            <span className="tabular-nums">{clock(turn.atMs)}</span>
            {turn.locale && <span>{turn.locale}</span>}
          </span>
          <span className="whitespace-pre-wrap">{turn.text}</span>
          {(turn.grounding || turn.tools.length > 0 || turn.metrics) && (
            <span className="flex flex-wrap items-center gap-1">
              {turn.grounding && <GroundingBadge value={turn.grounding} />}
              {turn.tools.map((tool, i) => (
                <Badge key={`${tool.name}-${i}`} tone={tool.ok ? "blue" : "red"}>
                  <code>{tool.name}</code> · {ms(tool.ms)}
                </Badge>
              ))}
              {turn.metrics?.totalMs !== undefined && turn.metrics.totalMs !== null && (
                <span className="text-xs text-ink-muted">
                  {t("voice.detail.turnSpeed", { total: ms(turn.metrics.totalMs) })}
                </span>
              )}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** The canContact + number-series answer for "Call with AI", in plain words. */
export function CanCallNotice({
  result,
}: {
  result: {
    allowed: boolean;
    reason: string;
    callingNumber: string | null;
    retryAt?: string | null;
  };
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  return (
    <div
      role="status"
      className={cn(
        "rounded-md border px-3 py-2 text-sm",
        result.allowed
          ? "border-green-200 bg-success-soft text-success "
          : "border-danger/30 bg-danger-soft text-danger ",
      )}
    >
      {result.allowed
        ? t("voice.callWithAi.allowed", { number: result.callingNumber ?? "—" })
        : t("voice.callWithAi.blocked", { reason: enumT("reason", result.reason) })}
      {!result.allowed && result.retryAt
        ? ` ${t("voice.callWithAi.retryAt", { time: fmt.dateTime(result.retryAt) })}`
        : null}
    </div>
  );
}
