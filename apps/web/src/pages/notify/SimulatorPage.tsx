import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SIMULATED_CALL_RESULTS, type SimulatorCall, type SimulatorState } from "@eigen/shared";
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
import { useEnumT, useFmt } from "../../crm/format.ts";
import { TextArea, TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { MessageText, StatusBadge } from "../../notify/common.tsx";

const SIM_KEY = ["simulator"] as const;
const SIM_CALLS_KEY = ["simulator", "calls"] as const;

/**
 * Simulated phone network (worker setting VOICE_SIMULATED_CALLS): AI calls are "dialled" without
 * a provider; here you say how each one ended, and it goes through the normal call-ended work.
 */
function SimulatedCalls() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const run = useRun();
  const calls = useQuery({
    queryKey: SIM_CALLS_KEY,
    queryFn: () => api.get<SimulatorCall[]>("/simulator/calls"),
    refetchInterval: 3_000,
  });
  return (
    <Card title={t("notify.sim.calls")}>
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        {t("notify.sim.callsIntro")}
      </p>
      {!calls.data?.length ? (
        <p className="text-sm text-slate-500">{t("notify.sim.noCalls")}</p>
      ) : (
        <ul
          className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800"
          data-testid="sim-calls"
        >
          {calls.data.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 py-3">
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{c.contactName ?? c.to}</span>
                <span className="text-slate-500">→ {c.to}</span>
                <span className="text-xs text-slate-500">{fmt.dateTime(c.createdAt)}</span>
                <StatusBadge group="callStatus" value={c.status} />
                {c.failureReason && <span className="text-xs">{c.failureReason}</span>}
                <TextLink to={`/voice/calls/${c.id}`}>{t("notify.sim.open")}</TextLink>
              </span>
              {c.dialled && (
                <span className="flex flex-wrap gap-2">
                  {SIMULATED_CALL_RESULTS.map((result) => (
                    <Button
                      key={result}
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void run(
                          () => api.post(`/simulator/calls/${c.id}/end`, { result }),
                          t("notify.sim.reported"),
                          [SIM_CALLS_KEY],
                        )
                      }
                    >
                      {t(`notify.sim.callResult.${result}`)}
                    </Button>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * Development only: be the customer and the providers. Messages "sent" by the fake providers
 * appear here; replies and delivery reports go through the same webhook processing as real ones.
 */
export function SimulatorPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const run = useRun();
  const client = useQueryClient();
  const state = useQuery({
    queryKey: SIM_KEY,
    queryFn: () => api.get<SimulatorState>("/simulator/state"),
    refetchInterval: 3_000,
  });
  const [channel, setChannel] = useState<"WHATSAPP" | "SMS">("WHATSAPP");
  const [from, setFrom] = useState("+91 90000 12345");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [media, setMedia] = useState("");
  const [minutes, setMinutes] = useState(0);
  const inbound = useAction(async () => {
    await api.post("/simulator/inbound", {
      channel,
      from,
      ...(name ? { name } : {}),
      ...(text ? { text } : {}),
      ...(media ? { media } : {}),
    });
    setText("");
    await client.invalidateQueries({ queryKey: SIM_KEY });
  });
  if (state.isPending) return <Spinner />;
  if (state.isError) return <ErrorState error={state.error} onRetry={() => void state.refetch()} />;
  const s = state.data;
  const fakeConnected = s.connections.some((c) => c.provider === "FAKE");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("notify.sim.title")} intro={t("notify.sim.intro")} />
      <Alert tone="info">{t("notify.sim.devOnly")}</Alert>
      <Card title={t("notify.sim.setup")}>
        <p className="mb-2 text-sm text-slate-600 dark:text-slate-400">
          {t("notify.sim.setupIntro")}
        </p>
        <p className="mb-3 text-sm">
          {s.connections.length
            ? s.connections
                .map((c) => `${enumT("channel", c.channel)} (${enumT("provider", c.provider)})`)
                .join(", ")
            : t("notify.sim.noConnections")}
        </p>
        <Button
          variant={fakeConnected ? "secondary" : "primary"}
          onClick={() =>
            void run(() => api.post("/simulator/connect"), t("notify.sim.connected"), [
              SIM_KEY,
              ["channels"],
            ])
          }
        >
          {t("notify.sim.connect")}
        </Button>
      </Card>
      <Card title={t("notify.sim.customer")}>
        <form
          className="flex max-w-xl flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void inbound.run();
          }}
        >
          {inbound.error && <Alert tone="error">{inbound.error}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label={t("notify.messages.channel")}
              value={channel}
              onChange={(e) => setChannel(e.target.value as "WHATSAPP" | "SMS")}
              options={(["WHATSAPP", "SMS"] as const).map((c) => ({
                value: c,
                label: enumT("channel", c),
              }))}
            />
            <Input
              label={t("notify.sim.from")}
              hint={t("notify.sim.fromHint")}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <Input
            label={t("notify.sim.name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextArea
            label={t("notify.sim.text")}
            hint={t("notify.sim.textHint")}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {channel === "WHATSAPP" && (
            <Select
              label={t("notify.sim.media")}
              value={media}
              onChange={(e) => setMedia(e.target.value)}
              options={[
                { value: "", label: t("notify.sim.noMedia") },
                { value: "image", label: t("notify.sim.photo") },
                { value: "document", label: t("notify.sim.document") },
              ]}
            />
          )}
          <div>
            <Button type="submit" loading={inbound.busy}>
              {t("notify.sim.send")}
            </Button>
          </div>
        </form>
      </Card>
      <Card title={t("notify.sim.clock")}>
        <p className="mb-2 text-sm">
          {t("notify.sim.clockNow", {
            now: fmt.dateTime(s.companyNow),
            minutes: s.clockOffsetMinutes,
          })}
        </p>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.post("/simulator/clock", { minutes }), t("common.saved"), [SIM_KEY]);
          }}
        >
          <Input
            label={t("notify.sim.offset")}
            hint={t("notify.sim.offsetHint")}
            type="number"
            min={0}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          />
          <Button type="submit" variant="secondary">
            {t("notify.sim.setClock")}
          </Button>
          {[60, 24 * 60, 0].map((m) => (
            <Button
              key={m}
              size="sm"
              variant="ghost"
              onClick={() =>
                void run(() => api.post("/simulator/clock", { minutes: m }), t("common.saved"), [
                  SIM_KEY,
                ])
              }
            >
              {m === 0 ? t("notify.sim.realTime") : t("notify.sim.plusMinutes", { minutes: m })}
            </Button>
          ))}
        </form>
      </Card>
      <Card title={t("notify.sim.outbox")}>
        {s.outbound.length === 0 ? (
          <p className="text-sm text-slate-500">{t("notify.sim.nothingSent")}</p>
        ) : (
          <ul
            className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800"
            data-testid="sim-outbox"
          >
            {s.outbound.map((o) => (
              <li key={o.id} className="flex flex-col gap-1 py-3">
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{enumT("channel", o.channel)}</span>
                  <span className="text-slate-500">→ {o.to}</span>
                  <span className="text-xs text-slate-500">{fmt.dateTime(o.createdAt)}</span>
                  <StatusBadge group="messageStatus" value={o.status} />
                  {o.messageId && (
                    <TextLink to={`/messages/${o.messageId}`}>{t("notify.sim.open")}</TextLink>
                  )}
                </span>
                <MessageText>{o.text ?? ""}</MessageText>
                {o.messageId && (
                  <span className="flex flex-wrap gap-2">
                    {(o.channel === "EMAIL"
                      ? (["failed"] as const)
                      : o.channel === "SMS"
                        ? (["delivered", "failed"] as const)
                        : (["delivered", "read", "failed"] as const)
                    ).map((status) => (
                      <Button
                        key={status}
                        size="sm"
                        variant={status === "failed" ? "danger" : "secondary"}
                        onClick={() =>
                          void run(
                            () => api.post("/simulator/status", { messageId: o.messageId, status }),
                            t("notify.sim.reported"),
                            [SIM_KEY],
                          )
                        }
                      >
                        {t(`notify.sim.mark.${status}`)}
                      </Button>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <SimulatedCalls />
    </div>
  );
}
