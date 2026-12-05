import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Input } from "../components/ui/index.ts";
import { api } from "../lib/api.ts";
import { useAction } from "../lib/forms.ts";

interface Emergency {
  emergencyStop: boolean;
  reason: string | null;
  changedAt: string | null;
}

/** Staff only: the platform-wide emergency stop of every automated message and call. */
export function EmergencyStopCard() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const state = useQuery({
    queryKey: ["platform-outbound-stop"],
    queryFn: () => api.get<Emergency>("/platform/outbound-stop"),
  });
  const [reason, setReason] = useState("");
  const change = useAction(async (emergencyStop: boolean) => {
    await api.post("/platform/outbound-stop", { emergencyStop, reason });
    setReason("");
    await client.invalidateQueries({ queryKey: ["platform-outbound-stop"] });
  });
  if (!state.data) return null;
  const on = state.data.emergencyStop;
  return (
    <Card title={t("campaigns.platform.title")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void change.run(!on);
        }}
      >
        <p className="text-sm">{t("campaigns.platform.intro")}</p>
        <Alert tone={on ? "error" : "info"}>
          {on ? t("campaigns.platform.on") : t("campaigns.platform.off")}
          {on && state.data.reason ? ` (${state.data.reason})` : ""}
        </Alert>
        {change.error && <Alert tone="error">{change.error}</Alert>}
        <Input
          label={t("campaigns.platform.reason")}
          required
          minLength={5}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div>
          <Button type="submit" variant={on ? "secondary" : "danger"} loading={change.busy}>
            {on ? t("campaigns.platform.turnOff") : t("campaigns.platform.turnOn")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
