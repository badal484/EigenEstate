import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CALL_DIRECTIONS,
  CALL_OUTCOMES,
  type CallSummary,
  type PhoneNumberView,
} from "@eigen/shared";
import {
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { ContactPicker } from "../../crm/ContactPicker.tsx";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, TextLink } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { CallStatusBadge, OutcomeBadge, useDuration, VOICE_KEY } from "../../voice/common.tsx";

interface CallList {
  items: CallSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/** Calls with the voice advisor: phone calls in and out, and browser test calls. */
export function CallsPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const duration = useDuration();
  const { can } = useSession();
  const [direction, setDirection] = useState("");
  const [outcome, setOutcome] = useState("");
  const [numberId, setNumberId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [contact, setContact] = useState<{ id: string; name: string } | null>(null);
  const [tests, setTests] = useState("");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams();
  if (direction) params.set("direction", direction);
  if (outcome) params.set("outcome", outcome);
  if (numberId) params.set("phoneNumberId", numberId);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (contact) params.set("contactId", contact.id);
  if (tests) params.set("testMode", tests);
  params.set("page", String(page));
  const calls = useQuery({
    queryKey: [...VOICE_KEY, "calls", params.toString()],
    queryFn: () => api.get<CallList>(`/voice/calls?${params.toString()}`),
  });
  const numbers = useQuery({
    queryKey: [...VOICE_KEY, "numbers"],
    queryFn: () => api.get<{ items: PhoneNumberView[] }>("/voice/numbers"),
    enabled: can("voice.manage"),
  });
  const reset = () => setPage(1);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("voice.calls.title")}
        intro={t("voice.calls.intro")}
        actions={
          <div className="flex gap-2">
            {can("voice.test") && <TextLink to="/voice/talk">{t("voice.calls.talk")}</TextLink>}
            <TextLink to="/voice/quality">{t("voice.calls.quality")}</TextLink>
            <TextLink to="/voice/health">{t("voice.calls.health")}</TextLink>
          </div>
        }
      />
      <Card title={t("voice.calls.filters")}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            label={t("voice.calls.direction")}
            value={direction}
            onChange={(e) => {
              setDirection(e.target.value);
              reset();
            }}
            options={enumOptions("callDirection", CALL_DIRECTIONS, t("voice.calls.any"))}
          />
          <Select
            label={t("voice.calls.outcome")}
            value={outcome}
            onChange={(e) => {
              setOutcome(e.target.value);
              reset();
            }}
            options={enumOptions("callOutcome", CALL_OUTCOMES, t("voice.calls.any"))}
          />
          <Select
            label={t("voice.calls.number")}
            value={numberId}
            onChange={(e) => {
              setNumberId(e.target.value);
              reset();
            }}
            options={[
              { value: "", label: t("voice.calls.any") },
              ...(numbers.data?.items ?? []).map((n) => ({
                value: n.id,
                label: n.label ? `${n.label} (${n.e164})` : n.e164,
              })),
            ]}
          />
          <Select
            label={t("voice.calls.tests")}
            value={tests}
            onChange={(e) => {
              setTests(e.target.value);
              reset();
            }}
            options={[
              { value: "", label: t("voice.calls.allCalls") },
              { value: "false", label: t("voice.calls.realOnly") },
              { value: "true", label: t("voice.calls.testsOnly") },
            ]}
          />
          <Input
            type="date"
            label={t("voice.calls.from")}
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              reset();
            }}
          />
          <Input
            type="date"
            label={t("voice.calls.to")}
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              reset();
            }}
          />
          <div className="sm:col-span-2">
            <ContactPicker
              label={t("voice.calls.contact")}
              value={contact}
              onChange={(c) => {
                setContact(c);
                reset();
              }}
            />
          </div>
        </div>
      </Card>
      <Card>
        {calls.isPending ? (
          <Spinner />
        ) : calls.isError ? (
          <ErrorState error={calls.error} onRetry={() => void calls.refetch()} />
        ) : (
          <>
            <Table<CallSummary>
              caption={t("voice.calls.caption", { count: calls.data.total })}
              rowKey={(c) => c.id}
              rows={calls.data.items}
              empty={t("voice.calls.empty")}
              columns={[
                {
                  key: "when",
                  header: t("voice.calls.when"),
                  cell: (c) => (
                    <TextLink to={`/voice/calls/${c.id}`}>{fmt.dateTime(c.startedAt)}</TextLink>
                  ),
                },
                {
                  key: "direction",
                  header: t("voice.calls.direction"),
                  cell: (c) => (
                    <span className="flex flex-wrap gap-1">
                      {enumT("callDirection", c.direction)}
                      {c.testMode && <Badge tone="amber">{t("voice.calls.test")}</Badge>}
                    </span>
                  ),
                },
                {
                  key: "contact",
                  header: t("voice.calls.contact"),
                  cell: (c) =>
                    c.contact ? (
                      <TextLink to={`/contacts/${c.contact.id}`}>{c.contact.name}</TextLink>
                    ) : (
                      ((c.direction === "INBOUND" ? c.fromNumber : c.toNumber) ?? "—")
                    ),
                },
                {
                  key: "status",
                  header: t("voice.calls.status"),
                  cell: (c) => (
                    <span className="flex flex-wrap gap-1">
                      <CallStatusBadge status={c.status} />
                      <OutcomeBadge outcome={c.outcome} />
                      {(c.failureReason === "CALL_SCREENER" || c.failureReason === "VOICEMAIL") && (
                        <Badge tone="slate">{t(`campaigns.reason.${c.failureReason}`)}</Badge>
                      )}
                    </span>
                  ),
                },
                {
                  key: "duration",
                  header: t("voice.calls.duration"),
                  numeric: true,
                  cell: (c) => duration(c.durationSeconds),
                },
                {
                  key: "languages",
                  header: t("voice.calls.languages"),
                  cell: (c) => c.languages.join(", ") || "—",
                },
                {
                  key: "cost",
                  header: t("voice.calls.cost"),
                  numeric: true,
                  cell: (c) => fmt.money(c.costMinor),
                },
              ]}
            />
            {calls.data.total > calls.data.pageSize && (
              <div className="mt-3 flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t("voice.calls.previous")}
                </Button>
                <span className="text-sm">
                  {t("voice.calls.page", {
                    page,
                    pages: Math.ceil(calls.data.total / calls.data.pageSize),
                  })}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page * calls.data.pageSize >= calls.data.total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t("voice.calls.next")}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
