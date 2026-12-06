import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ENQUIRY_PURPOSES,
  FIRM_STATUSES,
  type FirmDto,
  type LeadRegistrationDto,
  type LeadRegistrationResult,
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
import { Badge, Disclosure, Facts, TextArea, TextLink, useProjects } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

function FirmForm({ firm, onDone }: { firm?: FirmDto; onDone: () => void }) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const [f, setF] = useState({
    name: firm?.name ?? "",
    contactPerson: firm?.contactPerson ?? "",
    phone: firm?.phone ?? "",
    email: firm?.email ?? "",
    reraAgentNumber: firm?.reraAgentNumber ?? "",
    reraState: firm?.reraState ?? "",
    gstin: firm?.gstin ?? "",
    pan: firm?.pan ?? "",
    status: firm?.status ?? "APPLIED",
    commissionTerms: firm?.commissionTerms ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const action = useAction(async () => {
    const body = Object.fromEntries(
      Object.entries(f).map(([k, v]) => [k, k === "name" || k === "status" ? v : v || null]),
    );
    if (firm) await api.put(`/crm/partner-firms/${firm.id}`, body);
    else await api.post("/crm/partner-firms", body);
    onDone();
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-3">
          <Alert tone="error">{action.error}</Alert>
        </div>
      )}
      <Input label={t("crm.partners.firmName")} required value={f.name} onChange={set("name")} />
      <Input
        label={t("crm.partners.contactPerson")}
        value={f.contactPerson}
        onChange={set("contactPerson")}
      />
      <Input label={t("crm.contacts.phone")} type="tel" value={f.phone} onChange={set("phone")} />
      <Input label={t("crm.contacts.email")} type="email" value={f.email} onChange={set("email")} />
      <Input
        label={t("crm.partners.rera")}
        value={f.reraAgentNumber}
        onChange={set("reraAgentNumber")}
      />
      <Input label={t("crm.partners.reraState")} value={f.reraState} onChange={set("reraState")} />
      <Input label={t("company.fields.gstin")} value={f.gstin} onChange={set("gstin")} />
      <Input label={t("company.fields.pan")} value={f.pan} onChange={set("pan")} />
      <Select
        label={t("crm.partners.status")}
        value={f.status}
        onChange={set("status")}
        options={enumOptions("firmStatus", FIRM_STATUSES)}
      />
      <div className="md:col-span-3">
        <TextArea
          label={t("crm.partners.commission")}
          value={f.commissionTerms}
          onChange={set("commissionTerms")}
        />
      </div>
      <div>
        <Button type="submit" loading={action.busy}>
          {firm ? t("common.save") : t("crm.partners.createFirm")}
        </Button>
      </div>
    </form>
  );
}

/** Register a customer for a partner firm. A rejection never says who already has the lead. */
export function RegisterLeadForm({ firms, onDone }: { firms?: FirmDto[]; onDone: () => void }) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const projects = useProjects();
  const [f, setF] = useState({
    name: "",
    phone: "",
    email: "",
    projectId: "",
    purpose: "BUY_SELF_USE",
    firmId: firms?.[0]?.id ?? "",
    consentEvidence: "",
  });
  const [result, setResult] = useState<LeadRegistrationResult | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const action = useAction(async () => {
    setResult(null);
    const r = await api.post<LeadRegistrationResult>("/crm/lead-registrations", {
      name: f.name,
      phone: f.phone,
      email: f.email || null,
      projectId: f.projectId || null,
      purpose: f.purpose,
      consentEvidence: f.consentEvidence,
      ...(firms ? { firmId: f.firmId } : {}),
    });
    setResult(r);
    if (r.result === "REGISTERED") {
      setF((x) => ({ ...x, name: "", phone: "", email: "" }));
      onDone();
    }
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-2">
          <Alert tone="error">{action.error}</Alert>
        </div>
      )}
      {result && (
        <div className="md:col-span-2" data-testid="registration-result">
          {result.result === "REGISTERED" && (
            <Alert tone="success">
              {t("crm.registration.accepted", {
                until: fmt.dateTime(result.registration.protectionEndsAt),
              })}
            </Alert>
          )}
          {result.result === "ALREADY_YOURS" && (
            <Alert tone="info">
              {t("crm.registration.alreadyYours", { until: fmt.dateTime(result.protectionEndsAt) })}
            </Alert>
          )}
          {result.result === "NOT_ACCEPTED" && (
            <Alert tone="warning">{t("crm.registration.notAccepted")}</Alert>
          )}
        </div>
      )}
      {firms && (
        <Select
          label={t("crm.partners.firm")}
          value={f.firmId}
          onChange={set("firmId")}
          options={firms.map((x) => ({ value: x.id, label: x.name }))}
        />
      )}
      <Input label={t("crm.contacts.name")} required value={f.name} onChange={set("name")} />
      <Input
        label={t("crm.contacts.phone")}
        hint={t("crm.contacts.phoneHint")}
        required
        type="tel"
        value={f.phone}
        onChange={set("phone")}
      />
      <Input label={t("crm.contacts.email")} type="email" value={f.email} onChange={set("email")} />
      <Select
        label={t("crm.visits.project")}
        value={f.projectId}
        onChange={set("projectId")}
        options={[
          { value: "", label: t("crm.common.notSet") },
          ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
        ]}
      />
      <Select
        label={t("crm.enquiries.purpose")}
        value={f.purpose}
        onChange={set("purpose")}
        options={enumOptions("enquiryPurpose", ENQUIRY_PURPOSES)}
      />
      <div className="md:col-span-2">
        <Input
          label={t("crm.registration.consent")}
          hint={t("crm.registration.consentHint")}
          required
          minLength={3}
          value={f.consentEvidence}
          onChange={set("consentEvidence")}
        />
      </div>
      <div>
        <Button type="submit" loading={action.busy}>
          {t("crm.registration.submit")}
        </Button>
      </div>
    </form>
  );
}

export function RegistrationsTable({
  rows,
  firms,
}: {
  rows: LeadRegistrationDto[];
  firms?: FirmDto[];
}) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const projects = useProjects();
  const [now] = useState(() => Date.now());
  return (
    <Table
      caption={t("crm.registration.list")}
      captionHidden
      rows={rows}
      rowKey={(r) => r.id}
      empty={t("crm.registration.empty")}
      columns={[
        {
          key: "contact",
          header: t("crm.picker.contact"),
          cell: (r) => (
            <TextLink to={`/contacts/${r.contactId}`}>{t("crm.registration.openContact")}</TextLink>
          ),
        },
        ...(firms
          ? [
              {
                key: "firm",
                header: t("crm.partners.firm"),
                cell: (r: LeadRegistrationDto) => firms.find((f) => f.id === r.firmId)?.name ?? "—",
              },
            ]
          : []),
        {
          key: "project",
          header: t("crm.visits.project"),
          cell: (r) => projects.data?.find((p) => p.id === r.projectId)?.name ?? "—",
        },
        {
          key: "at",
          header: t("crm.registration.registeredAt"),
          cell: (r) => fmt.dateTime(r.registeredAt),
        },
        {
          key: "until",
          header: t("crm.registration.protectedUntil"),
          cell: (r) => (
            <span className="flex items-center gap-2">
              {fmt.dateTime(r.protectionEndsAt)}
              {new Date(r.protectionEndsAt).getTime() < now && (
                <Badge>{t("crm.registration.ended")}</Badge>
              )}
            </span>
          ),
        },
      ]}
    />
  );
}

export function PartnersPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const { can } = useSession();
  const [editing, setEditing] = useState<string | null>(null);
  const firms = useQuery({
    queryKey: ["crm", "firms"],
    queryFn: () => api.get<FirmDto[]>("/crm/partner-firms"),
  });
  const regs = useQuery({
    queryKey: ["crm", "registrations"],
    queryFn: () => api.get<LeadRegistrationDto[]>("/crm/lead-registrations"),
  });
  const editFirm = firms.data?.find((f) => f.id === editing);
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={t("crm.partners.title")} intro={t("crm.partners.intro")} />
      {can("partners.manage") && (
        <Card>
          <Disclosure label={t("crm.partners.newFirm")}>
            {(close) => (
              <FirmForm
                onDone={() => {
                  close();
                  void firms.refetch();
                }}
              />
            )}
          </Disclosure>
        </Card>
      )}
      {editFirm && (
        <Card
          title={editFirm.name}
          actions={
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
              {t("crm.common.close")}
            </Button>
          }
        >
          <FirmForm
            key={editFirm.id}
            firm={editFirm}
            onDone={() => {
              setEditing(null);
              void firms.refetch();
            }}
          />
        </Card>
      )}
      <Card title={t("crm.partners.firms")}>
        {firms.isPending ? (
          <Spinner />
        ) : firms.isError ? (
          <ErrorState error={firms.error} onRetry={() => void firms.refetch()} />
        ) : (
          <Table
            caption={t("crm.partners.firms")}
            captionHidden
            rows={firms.data}
            rowKey={(f) => f.id}
            empty={t("crm.partners.empty")}
            columns={[
              { key: "name", header: t("crm.partners.firmName"), cell: (f) => f.name },
              {
                key: "person",
                header: t("crm.partners.contactPerson"),
                cell: (f) => f.contactPerson ?? "—",
              },
              {
                key: "rera",
                header: t("crm.partners.rera"),
                cell: (f) => f.reraAgentNumber ?? "—",
              },
              {
                key: "status",
                header: t("crm.partners.status"),
                cell: (f) => (
                  <Badge tone={f.status === "EMPANELLED" ? "green" : "slate"}>
                    {enumT("firmStatus", f.status)}
                  </Badge>
                ),
              },
              {
                key: "members",
                header: t("crm.partners.members"),
                cell: (f) => String(f.memberCount),
                numeric: true,
              },
              ...(can("partners.manage")
                ? [
                    {
                      key: "edit",
                      header: t("crm.common.actions"),
                      cell: (f: FirmDto) => (
                        <Button size="sm" variant="secondary" onClick={() => setEditing(f.id)}>
                          {t("crm.partners.editFirm")}
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>
      {can("leads.register") && firms.data && firms.data.length > 0 && (
        <Card title={t("crm.registration.title")}>
          <p className="mb-3 text-sm text-ink-muted ">{t("crm.registration.intro")}</p>
          <RegisterLeadForm firms={firms.data} onDone={() => void regs.refetch()} />
        </Card>
      )}
      <Card title={t("crm.registration.list")}>
        {regs.data ? <RegistrationsTable rows={regs.data} firms={firms.data} /> : <Spinner />}
      </Card>
    </div>
  );
}

interface Portal {
  firm: FirmDto;
  registrations: LeadRegistrationDto[];
  counts: { enquiries: number; openDeals: number; siteVisitsDone: number; bookings: number };
}

/** A channel partner's own view, limited to their firm by the database. */
export function PartnerPortalPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const enumT = useEnumT();
  const isInternal = can("partners.view");
  const portal = useQuery({
    queryKey: ["crm", "portal"],
    queryFn: () => api.get<Portal>("/crm/partner-portal"),
    enabled: !isInternal,
  });
  if (isInternal) return <Navigate to="/partners" replace />;
  if (portal.isPending) return <Spinner />;
  if (portal.isError)
    return <ErrorState error={portal.error} onRetry={() => void portal.refetch()} />;
  const p = portal.data;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader
        title={t("crm.portal.title", { firm: p.firm.name })}
        intro={t("crm.portal.intro")}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(
          [
            ["enquiries", p.counts.enquiries],
            ["openDeals", p.counts.openDeals],
            ["siteVisitsDone", p.counts.siteVisitsDone],
            ["bookings", p.counts.bookings],
          ] as const
        ).map(([k, n]) => (
          <Card key={k}>
            <p className="text-2xl font-semibold tabular-nums">{n}</p>
            <p className="text-sm text-ink-muted ">{t(`crm.portal.${k}`)}</p>
          </Card>
        ))}
      </div>
      <Card title={t("crm.portal.firm")}>
        <Facts
          items={[
            [t("crm.partners.status"), enumT("firmStatus", p.firm.status)],
            [t("crm.partners.rera"), p.firm.reraAgentNumber ?? "—"],
            [t("crm.partners.commission"), p.firm.commissionTerms ?? "—"],
          ]}
        />
      </Card>
      <Card title={t("crm.registration.title")}>
        <p className="mb-3 text-sm text-ink-muted ">{t("crm.registration.intro")}</p>
        <RegisterLeadForm onDone={() => void portal.refetch()} />
      </Card>
      <Card title={t("crm.registration.list")}>
        <RegistrationsTable rows={p.registrations} />
      </Card>
      <p className="text-sm">
        <TextLink to="/deals">{t("crm.portal.seeDeals")}</TextLink> ·{" "}
        <TextLink to="/visits">{t("crm.portal.seeVisits")}</TextLink>
      </p>
    </div>
  );
}
