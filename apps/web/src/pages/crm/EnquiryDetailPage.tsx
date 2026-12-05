import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  type DealDto,
  ENQUIRY_STATUSES,
  type EnquiryDto,
  type MatchDto,
  REQUIREMENT_FIELDS,
  type RequirementVersionDto,
  type SuggestionDto,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import {
  draftFromRequirement,
  RequirementFields,
  requirementFromDraft,
  type RequirementDraft,
  useRequirementText,
} from "../../crm/RequirementForm.tsx";
import { Badge, Facts, TextLink, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction, useDynamicT } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { AssignForm, NoteForm } from "./ContactDetailPage.tsx";

function RequirementEditor({ enquiry }: { enquiry: EnquiryDto }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<RequirementDraft>(() =>
    draftFromRequirement(enquiry.requirement),
  );
  const client = useQueryClient();
  const action = useAction(async () => {
    await api.put(`/crm/enquiries/${enquiry.id}/requirement`, {
      requirement: requirementFromDraft(draft),
      baseVersion: enquiry.requirementVersion,
    });
    await client.invalidateQueries({ queryKey: ["crm", "enquiry", enquiry.id] });
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("crm.enquiries.editIntro")}</p>
      {action.error && (
        <Alert tone="error">
          {action.error}
          {action.errorCode === "VERSION_CONFLICT" && ` ${t("crm.enquiries.reload")}`}
        </Alert>
      )}
      <RequirementFields
        draft={draft}
        onChange={setDraft}
        rent={enquiry.purpose === "RENT" || enquiry.purpose === "LET_OUT"}
      />
      <div>
        <Button type="submit" loading={action.busy}>
          {t("crm.enquiries.saveRequirement")}
        </Button>
      </div>
    </form>
  );
}

function StartDeal({ enquiry, match }: { enquiry: EnquiryDto; match?: MatchDto }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const action = useAction(async () => {
    const deal = await api.post<DealDto>("/crm/deals", {
      title: match ? `${enquiry.contactName} · ${match.title}` : enquiry.contactName,
      enquiryId: enquiry.id,
      contactIds: [enquiry.contactId],
      unitId: match?.kind === "UNIT" ? match.id : null,
      listingId: match?.kind === "LISTING" ? match.id : null,
      valueMinor: match?.priceMinor ?? null,
    });
    void navigate(`/deals/${deal.id}`);
  });
  return (
    <span className="inline-flex flex-col gap-1">
      <Button size="sm" variant="secondary" loading={action.busy} onClick={() => void action.run()}>
        {t("crm.enquiries.startDeal")}
      </Button>
      {action.error && <span className="text-xs text-red-700">{action.error}</span>}
    </span>
  );
}

export function EnquiryDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const dt = useDynamicT();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const reqText = useRequirementText();
  const { can } = useSession();
  const run = useRun();
  const key = ["crm", "enquiry", id] as const;
  const enquiry = useQuery({
    queryKey: key,
    queryFn: () => api.get<EnquiryDto>(`/crm/enquiries/${id}`),
  });
  const history = useQuery({
    queryKey: [...key, "history"],
    queryFn: () => api.get<RequirementVersionDto[]>(`/crm/enquiries/${id}/requirement-history`),
  });
  const suggestions = useQuery({
    queryKey: [...key, "suggestions"],
    queryFn: () => api.get<SuggestionDto[]>(`/crm/enquiries/${id}/suggestions`),
  });
  const matches = useQuery({
    queryKey: [...key, "matches"],
    queryFn: () => api.get<MatchDto[]>(`/crm/enquiries/${id}/matches`),
  });
  const [status, setStatus] = useState("");
  const [lostReason, setLostReason] = useState("");
  if (enquiry.isPending) return <Spinner />;
  if (enquiry.isError)
    return <ErrorState error={enquiry.error} onRetry={() => void enquiry.refetch()} />;
  const e = enquiry.data;
  const pending = (suggestions.data ?? []).filter((s) => s.status === "PENDING");
  const canEdit = can("crm.contacts.edit");
  const nextStatus = status || e.status;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title={t("crm.enquiries.detailTitle", {
          purpose: enumT("enquiryPurpose", e.purpose),
          name: e.contactName,
        })}
        intro={t("crm.enquiries.detailIntro")}
        actions={
          <TextLink to={`/contacts/${e.contactId}`}>{t("crm.enquiries.openContact")}</TextLink>
        }
      />
      {pending.length > 0 && (
        <Card title={t("crm.enquiries.suggestions")}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
            {t("crm.enquiries.suggestionsIntro")}
          </p>
          <ul className="flex flex-col gap-3" data-testid="suggestions">
            {pending.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  <strong>{dt(`crm.req.${s.field}`, s.field)}</strong>:{" "}
                  {t("crm.enquiries.suggestionText", {
                    current: reqText(s.field, s.currentValue),
                    suggested: reqText(s.field, s.suggestedValue),
                    source: enumT("reqSource", s.source),
                  })}
                </span>
                {canEdit && (
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        void run(
                          () => api.post(`/crm/suggestions/${s.id}/resolve`, { accept: true }),
                          t("crm.enquiries.accepted"),
                          [key],
                        )
                      }
                    >
                      {t("crm.enquiries.accept")}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void run(
                          () => api.post(`/crm/suggestions/${s.id}/resolve`, { accept: false }),
                          t("crm.enquiries.rejected"),
                          [key],
                        )
                      }
                    >
                      {t("crm.enquiries.reject")}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title={t("crm.enquiries.requirement")}>
            <Facts
              items={REQUIREMENT_FIELDS.map((f) => [
                dt(`crm.req.${f}`, f),
                reqText(f, e.requirement[f]),
              ])}
            />
            <p className="mt-2 text-xs text-slate-500">
              {t("crm.enquiries.version", { version: e.requirementVersion })}
            </p>
            {canEdit && (
              <details className="mt-4">
                <summary className="cursor-pointer text-sm font-medium">
                  {t("crm.enquiries.editRequirement")}
                </summary>
                <div className="mt-3">
                  <RequirementEditor key={e.requirementVersion} enquiry={e} />
                </div>
              </details>
            )}
          </Card>
          <Card title={t("crm.enquiries.matches")}>
            {matches.isPending ? (
              <Spinner />
            ) : matches.isError ? (
              <ErrorState error={matches.error} />
            ) : (
              <Table
                caption={t("crm.enquiries.matches")}
                captionHidden
                rows={matches.data}
                rowKey={(m) => `${m.kind}-${m.id}`}
                empty={t("crm.enquiries.noMatches")}
                columns={[
                  {
                    key: "title",
                    header: t("crm.enquiries.matchTitle"),
                    cell: (m) =>
                      m.kind === "UNIT" ? (
                        <TextLink to={`/units/${m.id}`}>{m.title}</TextLink>
                      ) : (
                        <TextLink to={`/listings?open=${m.id}`}>{m.title}</TextLink>
                      ),
                  },
                  {
                    key: "type",
                    header: t("crm.units.type"),
                    cell: (m) => enumT("unitType", m.unitType),
                  },
                  {
                    key: "price",
                    header: t("crm.units.price"),
                    cell: (m) => fmt.words(m.priceMinor),
                  },
                  {
                    key: "area",
                    header: t("crm.units.area"),
                    cell: (m) => fmt.area(m.areaHundredths),
                  },
                  {
                    key: "where",
                    header: t("crm.enquiries.where"),
                    cell: (m) => [m.locality, m.city].filter(Boolean).join(", ") || "—",
                  },
                  ...(can("crm.deals.edit")
                    ? [
                        {
                          key: "deal",
                          header: t("crm.common.actions"),
                          cell: (m: MatchDto) => <StartDeal enquiry={e} match={m} />,
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </Card>
          <Card title={t("crm.enquiries.history")}>
            {history.data && (
              <ol className="flex flex-col gap-3" data-testid="requirement-history">
                {[...history.data].reverse().map((v) => (
                  <li
                    key={v.version}
                    className="border-l-2 border-slate-200 pl-3 text-sm dark:border-slate-700"
                  >
                    <p className="text-xs text-slate-500">
                      {t("crm.enquiries.version", { version: v.version })} ·{" "}
                      {fmt.dateTime(v.createdAt)} · {enumT("reqSource", v.source)}
                    </p>
                    <p>
                      {v.changedFields.length
                        ? v.changedFields
                            .map(
                              (f) =>
                                `${dt(`crm.req.${f}`, f)}: ${reqText(f, v.requirement[f as keyof typeof v.requirement])}`,
                            )
                            .join(" · ")
                        : t("crm.enquiries.firstVersion")}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card title={t("crm.enquiries.summary")}>
            <Facts
              items={[
                [
                  t("crm.enquiries.status"),
                  <Badge key="s">{enumT("enquiryStatus", e.status)}</Badge>,
                ],
                [t("crm.contacts.source"), enumT("source", e.source)],
                [t("crm.contacts.owner"), e.ownerName ?? t("crm.common.nobody")],
                [t("crm.common.created"), fmt.dateTime(e.createdAt)],
              ]}
            />
            {e.lostReason && <p className="mt-2 text-sm">{e.lostReason}</p>}
            {canEdit && (
              <form
                className="mt-4 flex flex-col gap-2"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  void run(
                    () =>
                      api.patch(`/crm/enquiries/${e.id}`, {
                        status: nextStatus,
                        ...(nextStatus === "CLOSED_LOST" ? { lostReason } : {}),
                      }),
                    t("common.saved"),
                    [key],
                  );
                }}
              >
                <Select
                  label={t("crm.enquiries.changeStatus")}
                  value={nextStatus}
                  onChange={(ev) => setStatus(ev.target.value)}
                  options={enumOptions("enquiryStatus", ENQUIRY_STATUSES)}
                />
                {nextStatus === "CLOSED_LOST" && (
                  <Input
                    label={t("crm.enquiries.lostReason")}
                    required
                    value={lostReason}
                    onChange={(ev) => setLostReason(ev.target.value)}
                  />
                )}
                <div>
                  <Button type="submit" size="sm" variant="secondary">
                    {t("common.save")}
                  </Button>
                </div>
              </form>
            )}
            {can("crm.deals.edit") && (
              <div className="mt-4">
                <StartDeal enquiry={e} />
              </div>
            )}
          </Card>
          {can("crm.assign") && (
            <Card title={t("crm.assign.title")}>
              <AssignForm path={`/crm/enquiries/${e.id}`} invalidate={[key]} />
            </Card>
          )}
          {canEdit && (
            <Card title={t("crm.timeline.addTitle")}>
              <NoteForm target={{ enquiryId: e.id, contactId: e.contactId }} invalidate={[]} />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
