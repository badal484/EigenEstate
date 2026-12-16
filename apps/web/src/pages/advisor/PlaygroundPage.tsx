import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BrandLoader } from "@eigen/ui";
import { LOCALE_CODES, type turnResultSchema } from "@eigen/shared";
import type { z } from "zod";
import { Alert, Button, Card, PageHeader, Select } from "../../components/ui/index.ts";
import { GroundingBadge, ToolCalls, useCost } from "../../advisor/common.tsx";
import { ContactPicker } from "../../crm/ContactPicker.tsx";
import { useEnumT } from "../../crm/format.ts";
import { Badge, TextArea } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { useAction } from "../../lib/forms.ts";
import { localeName, MessageText } from "../../notify/common.tsx";

type TurnResult = z.infer<typeof turnResultSchema>;
type Line = { id: string; from: "you" | "advisor"; text: string; result?: TurnResult };

/**
 * Try the advisor as a customer would. A dry run: tools run against real data but every
 * change is rolled back and nothing is sent to anyone.
 */
export function PlaygroundPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const cost = useCost();
  const [contact, setContact] = useState<{ id: string; name: string } | null>(null);
  const [locale, setLocale] = useState("en");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const start = useAction(async () => {
    const s = await api.post<{ sessionId: string }>("/advisor/playground/sessions", {
      contactId: contact?.id ?? null,
      locale,
    });
    setSessionId(s.sessionId);
    setLines([]);
  });
  const send = useAction(async (message: string) => {
    setLines((l) => [...l, { id: `you-${l.length}`, from: "you", text: message }]);
    const result = await api.post<TurnResult>(
      `/advisor/playground/sessions/${sessionId}/messages`,
      { text: message },
    );
    setLines((l) => [
      ...l,
      { id: result.turnId, from: "advisor", text: result.reply?.text ?? "", result },
    ]);
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("advisor.playground.title")} intro={t("advisor.playground.intro")} />
      <Alert tone="info">{t("advisor.playground.dryRun")}</Alert>
      <Card title={t("advisor.playground.setup")}>
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-64">
            <ContactPicker
              label={t("advisor.playground.actAs")}
              value={contact}
              onChange={setContact}
            />
          </div>
          <Select
            label={t("advisor.playground.language")}
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
            options={LOCALE_CODES.map((c) => ({ value: c, label: localeName(c) }))}
          />
          <Button onClick={() => void start.run()} loading={start.busy} brandLoader>
            {sessionId ? t("advisor.playground.restart") : t("advisor.playground.start")}
          </Button>
        </div>
        {start.error && <Alert tone="error">{start.error}</Alert>}
      </Card>
      {sessionId && (
        <Card title={t("advisor.playground.chat")}>
          <ol
            className="flex flex-col gap-3 rounded-md bg-surface-200 p-3 "
            data-testid="playground-chat"
          >
            {lines.map((line) => (
              <li
                key={line.id}
                className={cn(
                  "flex max-w-[90%] flex-col gap-1 rounded-lg px-3 py-2",
                  line.from === "you"
                    ? "self-end bg-brand-marigold-soft "
                    : "self-start bg-surface-100 shadow-sm ",
                )}
              >
                <span className="text-xs font-medium text-ink-muted">
                  {line.from === "you"
                    ? t("advisor.playground.you")
                    : t("advisor.playground.advisor")}
                </span>
                {line.text ? <MessageText>{line.text}</MessageText> : null}
                {line.result && (
                  <div className="flex flex-col gap-1 border-t border-border pt-1 ">
                    <span className="flex flex-wrap items-center gap-1">
                      <Badge tone="violet">{enumT("turnOutcome", line.result.outcome)}</Badge>
                      <GroundingBadge value={line.result.grounding} />
                      {line.result.handover && (
                        <Badge tone="amber">
                          {enumT("handoverReason", line.result.handover.reason)}
                        </Badge>
                      )}
                      <span className="text-xs text-ink-muted">{cost(line.result.costMinor)}</span>
                    </span>
                    <ToolCalls calls={line.result.toolCalls} />
                    {line.result.reply?.media.map((m) => (
                      <a
                        key={m.url}
                        href={m.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs underline"
                      >
                        {m.fileName}
                      </a>
                    ))}
                    {!!line.result.reply?.quickReplies.length && (
                      <span className="flex flex-wrap gap-1">
                        {line.result.reply.quickReplies.map((q) => (
                          <Button
                            key={q}
                            size="sm"
                            variant="secondary"
                            onClick={() => void send.run(q)}
                          >
                            {q}
                          </Button>
                        ))}
                      </span>
                    )}
                  </div>
                )}
              </li>
            ))}
            {send.busy && (
              <li className="self-start flex items-center gap-2 rounded-lg bg-surface-100 px-3 py-2 shadow-sm">
                <BrandLoader
                  variant="inline"
                  size="sm"
                  label={t("advisor.playground.advisor")}
                  showLabel
                />
              </li>
            )}
          </ol>
          {send.error && <Alert tone="error">{send.error}</Alert>}
          <form
            className="mt-3 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const message = text.trim();
              if (!message) return;
              setText("");
              void send.run(message);
            }}
          >
            <TextArea
              label={t("advisor.playground.message")}
              hint={t("advisor.playground.messageHint")}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div>
              <Button type="submit" loading={send.busy} brandLoader>
                {t("advisor.playground.send")}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
