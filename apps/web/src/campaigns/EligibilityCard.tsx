import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { EligibilityView } from "@eigen/shared";
import { Alert, Button, Card, Table } from "../components/ui/index.ts";
import { useFmt } from "../crm/format.ts";
import { TextLink } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import { useAction } from "../lib/forms.ts";
import { useCampaignT } from "./common.tsx";

/**
 * "Who can be reached": the same checks as a real send (exclusions, then canContact per
 * channel), judged at the campaign's first allowed time. Counts by reason and a sample of 20.
 */
export function EligibilityCard(props: {
  audienceId: string;
  channels: string[];
  purpose: "MARKETING" | "SERVICE";
  startAt?: string;
  allowedDays?: number[];
  campaignId?: string;
}) {
  const { t } = useTranslation();
  const ct = useCampaignT();
  const fmt = useFmt();
  const [result, setResult] = useState<EligibilityView | null>(null);
  const check = useAction(async () => {
    setResult(
      await api.post<EligibilityView>(`/audiences/${props.audienceId}/eligibility`, {
        channels: props.channels,
        purpose: props.purpose,
        startAt: props.startAt,
        allowedDays: props.allowedDays?.length ? props.allowedDays : undefined,
        campaignId: props.campaignId,
      }),
    );
  });
  return (
    <Card
      title={t("campaigns.eligibility.title")}
      actions={
        <Button
          type="button"
          size="sm"
          variant="secondary"
          loading={check.busy}
          disabled={!props.channels.length}
          onClick={() => void check.run()}
        >
          {t("campaigns.eligibility.run")}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {props.channels.length
            ? t("campaigns.eligibility.intro")
            : t("campaigns.eligibility.chooseChannels")}
        </p>
        {check.error && <Alert tone="error">{check.error}</Alert>}
        {result && (
          <>
            <p className="text-sm">
              {t("campaigns.eligibility.checkedAt", { when: fmt.dateTime(result.checkedAt) })}
            </p>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <dt className="text-sm text-slate-600 dark:text-slate-300">
                  {t("campaigns.eligibility.size")}
                </dt>
                <dd className="text-xl font-semibold">{fmt.number(result.audienceSize)}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-600 dark:text-slate-300">
                  {t("campaigns.eligibility.reachable")}
                </dt>
                <dd className="text-xl font-semibold">{fmt.number(result.reachable)}</dd>
              </div>
            </dl>
            {result.truncated && (
              <Alert tone="warning">{t("campaigns.eligibility.truncated")}</Alert>
            )}
            {result.channels.map((c) => (
              <div key={c.channel} className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold">
                  {ct("channel", c.channel)}: {t("campaigns.eligibility.eligible")}{" "}
                  {fmt.number(c.eligible)}
                </h3>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {Object.entries(c.blocked)
                    .sort((a, b) => b[1] - a[1])
                    .map(([reason, n]) => (
                      <li key={reason}>
                        {ct("reason", reason)}: {fmt.number(n)}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
            <Table<EligibilityView["sample"][number]>
              caption={t("campaigns.eligibility.sample")}
              rowKey={(r) => r.contactId}
              rows={result.sample}
              columns={[
                {
                  key: "contact",
                  header: t("campaigns.eligibility.contact"),
                  cell: (r) => <TextLink to={`/contacts/${r.contactId}`}>{r.name}</TextLink>,
                },
                ...props.channels.map((ch) => ({
                  key: ch,
                  header: ct("channel", ch),
                  cell: (r: EligibilityView["sample"][number]) =>
                    ct("reason", r.results[ch] ?? "OK"),
                })),
              ]}
            />
          </>
        )}
      </div>
    </Card>
  );
}
