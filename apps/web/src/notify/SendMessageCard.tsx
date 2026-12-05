import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { MessageDetail, TemplateView } from "@eigen/shared";
import { Alert, Button, Card, Input, Select } from "../components/ui/index.ts";
import { useEnumT } from "../crm/format.ts";
import { TextLink } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import { useAction } from "../lib/forms.ts";
import { newIdempotencyKey, Reasons, StatusBadge } from "./common.tsx";

/** Send a template to one contact; every hub check applies and the result is shown. */
export function SendMessageCard({ contactId }: { contactId: string }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const client = useQueryClient();
  const templates = useQuery({
    queryKey: ["templates"],
    queryFn: () => api.get<TemplateView[]>("/templates"),
  });
  const [key, setKey] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<MessageDetail | null>(null);
  const usable = (templates.data ?? []).filter((tpl) => !tpl.archived);
  const chosen = usable.find((tpl) => tpl.key === key);
  const variables = [
    ...new Set((chosen?.versions ?? []).flatMap((v) => v.variables.map((x) => x.name))),
  ].filter((name) => !["name", "company"].includes(name));
  const send = useAction(async () => {
    if (!chosen) return;
    setResult(
      await api.post<MessageDetail>("/messages/send", {
        contactId,
        templateKey: chosen.key,
        purpose: chosen.purpose,
        variables: values,
        idempotencyKey: newIdempotencyKey(),
      }),
    );
    await client.invalidateQueries({ queryKey: ["messages"] });
  });
  return (
    <Card title={t("notify.send.title")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send.run();
        }}
      >
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("notify.send.intro")}</p>
        {send.error && <Alert tone="error">{send.error}</Alert>}
        <Select
          label={t("notify.inbox.template")}
          value={key}
          required
          onChange={(e) => {
            setKey(e.target.value);
            setValues({});
            setResult(null);
          }}
          options={[
            { value: "", label: t("notify.inbox.chooseTemplate") },
            ...usable.map((tpl) => ({
              value: tpl.key,
              label: `${tpl.name} (${enumT("purpose", tpl.purpose)})`,
            })),
          ]}
        />
        {variables.map((name) => (
          <Input
            key={name}
            label={name}
            required
            value={values[name] ?? ""}
            onChange={(e) => setValues({ ...values, [name]: e.target.value })}
          />
        ))}
        <div>
          <Button type="submit" loading={send.busy} disabled={!chosen}>
            {t("notify.inbox.send")}
          </Button>
        </div>
        {result && (
          <div
            className="flex flex-col gap-2 rounded-md bg-slate-50 p-3 dark:bg-slate-800"
            data-testid="send-result"
          >
            <span className="flex flex-wrap items-center gap-2 text-sm">
              {t("notify.send.result")} <StatusBadge group="messageStatus" value={result.status} />
              <TextLink to={`/messages/${result.id}`}>{t("notify.sim.open")}</TextLink>
            </span>
            <Reasons reasons={result.reasons} />
          </div>
        )}
      </form>
    </Card>
  );
}
