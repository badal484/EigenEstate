import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { OutboundSettingsBody } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
} from "../../components/ui/index.ts";
import { minuteToTime, OUTBOUND_KEY, timeToMinute, useDayNames } from "../../campaigns/common.tsx";
import { useStageName } from "../../crm/format.ts";
import { useStages } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { StopAllCard, useOutbound } from "./CampaignsPage.tsx";

type View = OutboundSettingsBody & {
  stopAll: boolean;
  stopAllChangedAt: string | null;
  emergencyStop: boolean;
  legalWindow: { startMinute: number; endMinute: number };
  holidays: Array<{ date: string; name: string }>;
};

const NUMBER_FIELDS = {
  limits: [
    "maxConcurrentCalls",
    "maxConcurrentPerNumber",
    "callsPerMinutePerNumber",
    "dailyCapPerNumber",
  ],
  retries: ["retryGapMinutes", "maxCallAttempts"],
  contactRules: ["maxJourneysPerContact", "recentContactDays"],
  autoPause: ["pauseOptOutBp", "pauseFailureBp", "pauseMinSends"],
  attribution: ["attributionReplyDays", "attributionBookingDays"],
} as const;

export function OutboundSettingsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const client = useQueryClient();
  const days = useDayNames();
  const stages = useStages();
  const stageName = useStageName();
  const outbound = useOutbound<View>();
  const [edits, setForm] = useState<OutboundSettingsBody | null>(null);
  const [holidayEdits, setHolidays] = useState<Array<{ date: string; name: string }> | null>(null);
  const [note, setNote] = useState<string | null>(null);
  let initial: OutboundSettingsBody | null = null;
  if (outbound.data) {
    const copy: Record<string, unknown> = { ...outbound.data };
    for (const k of ["stopAll", "stopAllChangedAt", "emergencyStop", "legalWindow", "holidays"]) {
      delete copy[k];
    }
    initial = copy as OutboundSettingsBody;
  }
  const form = edits ?? initial;
  const holidays = holidayEdits ?? outbound.data?.holidays ?? [];
  const editable = can("outbound.settings");
  const done = async () => {
    await client.invalidateQueries({ queryKey: [...OUTBOUND_KEY] });
    setNote(t("campaigns.outbound.saved"));
  };
  const save = useAction(async () => {
    await api.put("/outbound/settings", form);
    await done();
  });
  const saveHolidays = useAction(async () => {
    await api.put("/outbound/holidays", { holidays: holidays.filter((h) => h.date && h.name) });
    await done();
  });
  if (outbound.isPending || !form) return <Spinner />;
  if (outbound.isError) return <ErrorState error={outbound.error} />;
  const legal = outbound.data.legalWindow;
  const set = <K extends keyof OutboundSettingsBody>(k: K, v: OutboundSettingsBody[K]) =>
    setForm({ ...form, [k]: v });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("campaigns.outbound.title")} intro={t("campaigns.outbound.intro")} />
      <StopAllCard />
      {note && <Alert tone="success">{note}</Alert>}
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          setNote(null);
          void save.run();
        }}
      >
        {save.error && <Alert tone="error">{save.error}</Alert>}
        <fieldset disabled={!editable} className="flex flex-col gap-6">
          <Card title={t("campaigns.outbound.window")}>
            <div className="flex flex-col gap-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t("campaigns.outbound.legal", {
                  start: minuteToTime(legal.startMinute),
                  end: minuteToTime(legal.endMinute),
                })}
              </p>
              <div className="grid grid-cols-2 gap-4">
                <Input
                  type="time"
                  label={t("campaigns.outbound.start")}
                  min={minuteToTime(legal.startMinute)}
                  max={minuteToTime(legal.endMinute)}
                  value={minuteToTime(form.callStartMinute)}
                  onChange={(e) => set("callStartMinute", timeToMinute(e.target.value))}
                />
                <Input
                  type="time"
                  label={t("campaigns.outbound.end")}
                  min={minuteToTime(legal.startMinute)}
                  max={minuteToTime(legal.endMinute)}
                  value={minuteToTime(form.callEndMinute)}
                  onChange={(e) => set("callEndMinute", timeToMinute(e.target.value))}
                />
              </div>
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{t("campaigns.outbound.days")}</legend>
                <div className="flex flex-wrap gap-4">
                  {days.map((name, d) => (
                    <Checkbox
                      key={d}
                      label={name}
                      checked={form.callDays.includes(d)}
                      onChange={(e) =>
                        set(
                          "callDays",
                          e.target.checked
                            ? [...form.callDays, d]
                            : form.callDays.filter((x) => x !== d),
                        )
                      }
                    />
                  ))}
                </div>
              </fieldset>
            </div>
          </Card>
          {(Object.keys(NUMBER_FIELDS) as Array<keyof typeof NUMBER_FIELDS>).map((group) => (
            <Card key={group} title={t(`campaigns.outbound.${group}`)}>
              <div className="flex flex-col gap-4">
                {group === "autoPause" && (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {t("campaigns.outbound.autoPauseHint")}
                  </p>
                )}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {NUMBER_FIELDS[group].map((f) => (
                    <Input
                      key={f}
                      type="number"
                      min={0}
                      label={t(`campaigns.outbound.${f}`)}
                      value={form[f]}
                      onChange={(e) => set(f, Number(e.target.value))}
                    />
                  ))}
                </div>
                {group === "contactRules" && (
                  <fieldset className="flex flex-col gap-2">
                    <legend className="text-sm font-medium">
                      {t("campaigns.outbound.excludedStages")}
                    </legend>
                    <div className="flex flex-wrap gap-4">
                      {(stages.data ?? [])
                        .filter((s) => s.type === "OPEN")
                        .map((s) => (
                          <Checkbox
                            key={s.id}
                            label={stageName(s)}
                            checked={form.excludedDealStageIds.includes(s.id)}
                            onChange={(e) =>
                              set(
                                "excludedDealStageIds",
                                e.target.checked
                                  ? [...form.excludedDealStageIds, s.id]
                                  : form.excludedDealStageIds.filter((x) => x !== s.id),
                              )
                            }
                          />
                        ))}
                    </div>
                  </fieldset>
                )}
              </div>
            </Card>
          ))}
          {editable && (
            <div>
              <Button type="submit" loading={save.busy}>
                {t("campaigns.outbound.save")}
              </Button>
            </div>
          )}
        </fieldset>
      </form>

      <Card title={t("campaigns.outbound.holidays")}>
        <fieldset disabled={!editable} className="flex flex-col gap-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t("campaigns.outbound.holidaysHint")}
          </p>
          {saveHolidays.error && <Alert tone="error">{saveHolidays.error}</Alert>}
          {holidays.map((h, i) => (
            <div key={i} className="grid grid-cols-1 items-end gap-3 md:grid-cols-[12rem_1fr_auto]">
              <Input
                type="date"
                label={t("campaigns.outbound.date")}
                value={h.date}
                onChange={(e) =>
                  setHolidays(
                    holidays.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)),
                  )
                }
              />
              <Input
                label={t("campaigns.outbound.holidayName")}
                value={h.name}
                maxLength={80}
                onChange={(e) =>
                  setHolidays(
                    holidays.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                  )
                }
              />
              <Button
                type="button"
                variant="ghost"
                onClick={() => setHolidays(holidays.filter((_, j) => j !== i))}
              >
                {t("campaigns.outbound.removeHoliday")}
              </Button>
            </div>
          ))}
          {editable && (
            <div className="flex gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setHolidays([...holidays, { date: "", name: "" }])}
              >
                {t("campaigns.outbound.addHoliday")}
              </Button>
              <Button
                type="button"
                loading={saveHolidays.busy}
                onClick={() => {
                  setNote(null);
                  void saveHolidays.run();
                }}
              >
                {t("campaigns.outbound.saveHolidays")}
              </Button>
            </div>
          )}
        </fieldset>
      </Card>
    </div>
  );
}
