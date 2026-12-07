import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CanCallResult } from "@eigen/shared";
import { Alert, Button, Card, Select } from "../components/ui/index.ts";
import { TextLink } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import { useAction } from "../lib/forms.ts";
import { CanCallNotice, VOICE_KEY } from "./common.tsx";

/**
 * "Call with AI" on a contact: one call now (a callback or follow-up), never a campaign.
 * The canContact answer (consent, do-not-contact, quiet hours, DND) and the calling number's
 * series are shown BEFORE the button, with the exact reason when the call is not allowed.
 */
export function CallWithAi({ contactId }: { contactId: string }) {
  const { t } = useTranslation();
  const [purpose, setPurpose] = useState<"SERVICE" | "MARKETING">("SERVICE");
  const [callId, setCallId] = useState<string | null>(null);
  const check = useQuery({
    queryKey: [...VOICE_KEY, "can-call", contactId, purpose],
    queryFn: () =>
      api.get<CanCallResult>(`/voice/contacts/${contactId}/can-call?purpose=${purpose}`),
    // Re-check now and then: a call ending or the pause between calls passing unlocks it.
    refetchInterval: 30_000,
  });
  const call = useAction(async () => {
    try {
      const r = await api.post<{ callId: string }>("/voice/calls", { contactId, purpose });
      setCallId(r.callId);
    } finally {
      // The notice above the button always shows the latest answer.
      void check.refetch();
    }
  });
  return (
    <Card title={t("voice.callWithAi.title")}>
      <div className="flex flex-col gap-3" data-testid="call-with-ai">
        <Select
          label={t("voice.callWithAi.purpose")}
          hint={t("voice.callWithAi.purposeHint")}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value as typeof purpose)}
          options={[
            { value: "SERVICE", label: t("voice.callWithAi.service") },
            { value: "MARKETING", label: t("voice.callWithAi.marketing") },
          ]}
        />
        {check.data && <CanCallNotice result={check.data} />}
        {check.isError && <Alert tone="error">{t("voice.callWithAi.checkFailed")}</Alert>}
        {call.error && <Alert tone="error">{call.error}</Alert>}
        {callId ? (
          <Alert tone="success">
            {t("voice.callWithAi.started")}{" "}
            <TextLink to={`/voice/calls/${callId}`}>{t("voice.callWithAi.open")}</TextLink>
          </Alert>
        ) : (
          <div>
            <Button
              onClick={() => void call.run()}
              loading={call.busy}
              disabled={!check.data?.allowed}
            >
              {t("voice.callWithAi.button")}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
