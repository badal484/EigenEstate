import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CallDetail } from "@eigen/shared";
import { Alert, Button, Card, PageHeader, Select } from "../../components/ui/index.ts";
import { GroundingBadge } from "../../advisor/common.tsx";
import { ContactPicker } from "../../crm/ContactPicker.tsx";
import { useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, TextArea, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { useAction } from "../../lib/forms.ts";
import { METRIC_KEYS, Transcript, useMs, VOICE_KEY } from "../../voice/common.tsx";

interface TestCall {
  callId: string;
  mode: "BROWSER_AUDIO" | "BROWSER_TEXT";
  liveKitUrl: string | null;
  token: string | null;
  opening: string | null;
  locale: string;
  usingFakeSpeech: boolean;
}

interface SayResult {
  lines: Array<{ speaker: "AGENT" | "SYSTEM"; text: string; kind: "SPEECH" | "FILLER" | "PHRASE" }>;
  tools: Array<{ name: string; ok: boolean; ms: number }>;
  grounding: string;
  checkMs: number[];
  ended: boolean;
  handover: string | null;
  totalMs: number;
  costMinor: string;
}

type Line =
  | { id: string; from: "you"; text: string }
  | { id: string; from: "advisor"; text: string; kind: string; result?: SayResult };

/** The LiveKit browser client, loaded only when the microphone is used. */
type LiveRoom = { disconnect(): Promise<void>; localParticipant: { sendText?: unknown } };

/**
 * Talk to the advisor from the browser, as a test contact. Tools read real company data, but
 * nothing is sent to customers and nothing is saved to the CRM (like the playground).
 */
export function TalkPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const ms = useMs();
  const [contact, setContact] = useState<{ id: string; name: string } | null>(null);
  const [mode, setMode] = useState<"BROWSER_TEXT" | "BROWSER_AUDIO">("BROWSER_TEXT");
  const [call, setCall] = useState<TestCall | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [ended, setEnded] = useState(false);
  const [micState, setMicState] = useState<"idle" | "connecting" | "live" | "error">("idle");
  const room = useRef<LiveRoom | null>(null);
  const audioBox = useRef<HTMLDivElement | null>(null);

  // The stored call: live transcript, tools, checks and speed (audio mode), cost (both).
  const detail = useQuery({
    queryKey: [...VOICE_KEY, "call", call?.callId],
    queryFn: () => api.get<CallDetail>(`/voice/calls/${call!.callId}`),
    enabled: !!call,
    refetchInterval: call && !ended ? 1500 : false,
  });

  useEffect(
    () => () => {
      void room.current?.disconnect();
    },
    [],
  );

  async function connect(url: string, token: string) {
    setMicState("connecting");
    try {
      const { Room, RoomEvent, Track } = await import("livekit-client");
      const r = new Room({ adaptiveStream: true, dynacast: true });
      r.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Audio && audioBox.current) {
          audioBox.current.appendChild(track.attach());
        }
      });
      r.on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach((el) => el.remove());
      });
      r.on(RoomEvent.Disconnected, () => {
        setMicState("idle");
        setEnded(true);
      });
      await r.connect(url, token);
      await r.startAudio();
      await r.localParticipant.setMicrophoneEnabled(true);
      room.current = r as unknown as LiveRoom;
      setMicState("live");
    } catch {
      setMicState("error");
    }
  }

  const start = useAction(async () => {
    await room.current?.disconnect();
    room.current = null;
    setLines([]);
    setEnded(false);
    setMicState("idle");
    const c = await api.post<TestCall>("/voice/test-calls", {
      mode,
      contactId: contact?.id ?? null,
    });
    setCall(c);
    if (c.mode === "BROWSER_TEXT" && c.opening) {
      setLines([{ id: "opening", from: "advisor", text: c.opening, kind: "PHRASE" }]);
    }
    if (c.mode === "BROWSER_AUDIO" && c.liveKitUrl && c.token) await connect(c.liveKitUrl, c.token);
  });

  const say = useAction(async (message: string) => {
    if (!call) return;
    if (call.mode === "BROWSER_AUDIO") {
      // Typed text into the same LiveKit room (used when speech runs in text mode).
      const lp = room.current?.localParticipant as
        { sendText(text: string, o: { topic: string }): Promise<unknown> } | undefined;
      await lp?.sendText(message, { topic: "lk.chat" });
      return;
    }
    setLines((l) => [...l, { id: `you-${l.length}`, from: "you", text: message }]);
    const result = await api.post<SayResult>(`/voice/test-calls/${call.callId}/say`, {
      text: message,
    });
    setLines((l) => [
      ...l,
      ...result.lines.map((line, i) => ({
        id: `a-${l.length}-${i}`,
        from: "advisor" as const,
        text: line.text,
        kind: line.kind,
        result: i === result.lines.length - 1 ? result : undefined,
      })),
    ]);
    if (result.ended) setEnded(true);
  });

  const end = useAction(async () => {
    if (!call) return;
    await room.current?.disconnect();
    room.current = null;
    await api.post(`/voice/test-calls/${call.callId}/end`);
    setEnded(true);
    void detail.refetch();
  });

  const d = detail.data;
  const agentTurns = d?.transcript.filter((x) => x.speaker === "AGENT" && x.metrics) ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("voice.talk.title")} intro={t("voice.talk.intro")} />
      <Alert tone="info">{t("voice.talk.testMode")}</Alert>
      <Card title={t("voice.talk.setup")}>
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-64">
            <ContactPicker label={t("voice.talk.actAs")} value={contact} onChange={setContact} />
          </div>
          <Select
            label={t("voice.talk.mode")}
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
            options={[
              { value: "BROWSER_TEXT", label: t("voice.talk.textMode") },
              { value: "BROWSER_AUDIO", label: t("voice.talk.micMode") },
            ]}
          />
          <Button onClick={() => void start.run()} loading={start.busy}>
            {call ? t("voice.talk.restart") : t("voice.talk.start")}
          </Button>
        </div>
        <p className="mt-2 text-xs text-ink-muted">{t("voice.talk.modeHint")}</p>
        {start.error && <Alert tone="error">{start.error}</Alert>}
      </Card>

      {call && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="flex flex-col gap-6 lg:col-span-2">
            <Card
              title={t("voice.talk.conversation")}
              actions={
                !ended ? (
                  <Button variant="secondary" size="sm" onClick={() => void end.run()}>
                    {t("voice.talk.end")}
                  </Button>
                ) : (
                  <TextLink to={`/voice/calls/${call.callId}`}>{t("voice.talk.openCall")}</TextLink>
                )
              }
            >
              {call.mode === "BROWSER_AUDIO" && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  <Badge
                    tone={micState === "live" ? "green" : micState === "error" ? "red" : "amber"}
                  >
                    {t(`voice.talk.mic.${micState}`)}
                  </Badge>
                  {call.usingFakeSpeech && <span>{t("voice.talk.fakeSpeech")}</span>}
                  <div ref={audioBox} className="hidden" />
                </div>
              )}
              {call.mode === "BROWSER_TEXT" ? (
                <ol
                  className="flex flex-col gap-3 rounded-md bg-surface-200 p-3 "
                  data-testid="talk-transcript"
                >
                  {lines.map((line) => (
                    <li
                      key={line.id}
                      className={cn(
                        "flex max-w-[90%] flex-col gap-1 rounded-lg px-3 py-2 text-sm",
                        line.from === "you"
                          ? "self-end bg-brand-marigold-soft "
                          : "self-start bg-surface-100 shadow-sm ",
                      )}
                    >
                      <span className="text-xs font-medium text-ink-muted">
                        {line.from === "you" ? t("voice.talk.you") : t("voice.talk.advisor")}
                        {line.from === "advisor" && line.kind === "FILLER"
                          ? ` · ${t("voice.talk.filler")}`
                          : ""}
                      </span>
                      <span className="whitespace-pre-wrap">{line.text}</span>
                      {line.from === "advisor" && line.result && (
                        <span className="flex flex-wrap items-center gap-1 border-t border-border pt-1 ">
                          <GroundingBadge value={line.result.grounding} />
                          {line.result.handover && (
                            <Badge tone="amber">
                              {enumT("handoverReason", line.result.handover)}
                            </Badge>
                          )}
                          {line.result.tools.map((tool, i) => (
                            <Badge key={`${tool.name}-${i}`} tone={tool.ok ? "blue" : "red"}>
                              <code>{tool.name}</code> · {ms(tool.ms)}
                            </Badge>
                          ))}
                          <span className="text-xs text-ink-muted">
                            {t("voice.talk.turnInfo", {
                              total: ms(line.result.totalMs),
                              checks: line.result.checkMs.map((c) => ms(c)).join(", ") || "—",
                              cost: fmt.money(line.result.costMinor),
                            })}
                          </span>
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              ) : d ? (
                <Transcript turns={d.transcript} />
              ) : null}
              {say.error && <Alert tone="error">{say.error}</Alert>}
              {!ended && (call.mode === "BROWSER_TEXT" || call.usingFakeSpeech) && (
                <form
                  className="mt-3 flex flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const message = text.trim();
                    if (!message) return;
                    setText("");
                    void say.run(message);
                  }}
                >
                  <TextArea
                    label={t("voice.talk.message")}
                    hint={t("voice.talk.messageHint")}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <div>
                    <Button type="submit" loading={say.busy}>
                      {t("voice.talk.send")}
                    </Button>
                  </div>
                </form>
              )}
              {ended && <Alert tone="info">{t("voice.talk.ended")}</Alert>}
            </Card>
          </div>
          <div className="flex flex-col gap-6">
            <Card title={t("voice.talk.live")}>
              {d ? (
                <div className="flex flex-col gap-2 text-sm">
                  <span>{t("voice.talk.cost", { cost: fmt.money(d.cost.totalMinor) })}</span>
                  <span>{t("voice.talk.languages", { list: d.languages.join(", ") || "—" })}</span>
                  {agentTurns.length > 0 && (
                    <dl className="grid grid-cols-2 gap-1">
                      {METRIC_KEYS.map((k) => (
                        <div key={k} className="contents">
                          <dt className="text-ink-muted">{enumT("voiceMetric", k)}</dt>
                          <dd className="text-right tabular-nums">
                            {ms(agentTurns[agentTurns.length - 1]?.metrics?.[k])}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              ) : (
                <p className="text-sm text-ink-muted">{t("voice.talk.waiting")}</p>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
