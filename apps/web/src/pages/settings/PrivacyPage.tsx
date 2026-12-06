import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useAction, useDynamicT } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

interface PrivacyRequest {
  id: string;
  type: "EXPORT" | "DELETION";
  status: string;
  requestedBy: string | null;
  scheduledFor?: string | null;
  exportReady?: boolean;
  createdAt: string;
}

interface PrincipalRequest {
  id: string;
  contactId: string | null;
  contactName: string;
  kind: string;
  status: string;
  dueAt: string;
  createdAt: string;
}

interface PrincipalData {
  contact: { id: string; name: string; consents: unknown[] };
  messages: unknown[];
  calls: unknown[];
  documents: unknown[];
  bookings: unknown[];
}

export function PrivacyPage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const { can } = useSession();
  const locale = currentLocale();
  const [contactId, setContactId] = useState("");
  const [newName, setNewName] = useState("");
  const [principal, setPrincipal] = useState<PrincipalData | null>(null);
  const [eraseResult, setEraseResult] = useState<{
    status: string;
    blocks: Array<{ recordType: string; reason: string }>;
  } | null>(null);

  const list = useQuery({
    queryKey: ["privacy"],
    queryFn: () => api.get<PrivacyRequest[]>("/privacy-requests"),
  });
  const principalLog = useQuery({
    queryKey: ["privacy-principals"],
    queryFn: () => api.get<PrincipalRequest[]>("/privacy/principals"),
  });

  const create = useAction(async (type: "EXPORT" | "DELETION") => {
    await api.post("/privacy-requests", { type });
    await list.refetch();
  });
  const cancelDeletion = useAction(async (id: string) => {
    await api.post(`/privacy-requests/${id}/cancel`, {});
    await list.refetch();
  });
  const lookupPrincipal = useAction(async () => {
    setEraseResult(null);
    const data = await api.get<PrincipalData>(`/privacy/principals/${contactId.trim()}`);
    setPrincipal(data);
    setNewName(data.contact.name);
  });
  const exportPrincipal = useAction(async () => {
    const bundle = await api.post<unknown>(`/privacy/principals/${contactId.trim()}/export`, {});
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `buyer-${contactId.trim().slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    await principalLog.refetch();
  });
  const correctPrincipal = useAction(async () => {
    await api.post(`/privacy/principals/${contactId.trim()}/correct`, { name: newName });
    await lookupPrincipal.run();
    await principalLog.refetch();
  });
  const erasePrincipal = useAction(async () => {
    const res = await api.post<{
      status: string;
      blocks: Array<{ recordType: string; reason: string }>;
    }>(`/privacy/principals/${contactId.trim()}/erase`, {});
    setEraseResult(res);
    await principalLog.refetch();
  });

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader title={t("privacy.title")} intro={t("privacy.intro")} />
      {create.error && <Alert tone="error">{create.error}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card title={t("privacy.export.title")}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
            {t("privacy.export.body")}
          </p>
          {can("privacy.export.request") ? (
            <Button loading={create.busy} onClick={() => void create.run("EXPORT")}>
              {t("privacy.export.submit")}
            </Button>
          ) : (
            <p className="text-sm text-slate-500">{t("privacy.ownerOnly")}</p>
          )}
        </Card>
        <Card title={t("privacy.deletion.title")}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
            {t("privacy.deletion.body")}
          </p>
          {can("privacy.deletion.request") ? (
            <ConfirmButton
              variant="danger"
              question={t("privacy.deletion.confirm")}
              onConfirm={() => create.run("DELETION")}
            >
              {t("privacy.deletion.submit")}
            </ConfirmButton>
          ) : (
            <p className="text-sm text-slate-500">{t("privacy.ownerOnly")}</p>
          )}
        </Card>
      </div>
      <Card title={t("privacy.requests")}>
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <Table
            caption={t("privacy.requests")}
            captionHidden
            rows={list.data}
            rowKey={(r) => r.id}
            empty={t("privacy.empty")}
            columns={[
              {
                key: "type",
                header: t("privacy.type"),
                cell: (r) => dt(`privacy.types.${r.type}`),
              },
              {
                key: "status",
                header: t("team.members.status"),
                cell: (r) => (
                  <span>
                    {dt(`privacy.statuses.${r.status}`)}
                    {r.scheduledFor && r.status === "REQUESTED"
                      ? ` (${t("privacy.deletion.graceUntil", {
                          date: formatDateTime(r.scheduledFor, { locale }),
                        })})`
                      : ""}
                  </span>
                ),
              },
              { key: "by", header: t("privacy.requestedBy"), cell: (r) => r.requestedBy ?? "—" },
              {
                key: "when",
                header: t("audit.when"),
                cell: (r) => formatDateTime(r.createdAt, { locale }),
              },
              {
                key: "actions",
                header: "",
                cell: (r) => (
                  <div className="flex gap-2">
                    {r.type === "EXPORT" && r.exportReady && can("privacy.export.request") && (
                      <a
                        className="text-sm font-medium text-indigo-600 underline dark:text-indigo-400"
                        href={`/api/v1/privacy-requests/${r.id}/download`}
                      >
                        {t("privacy.export.download")}
                      </a>
                    )}
                    {r.type === "DELETION" &&
                      r.status === "REQUESTED" &&
                      can("privacy.deletion.request") && (
                        <Button
                          variant="secondary"
                          loading={cancelDeletion.busy}
                          onClick={() => void cancelDeletion.run(r.id)}
                        >
                          {t("privacy.deletion.cancel")}
                        </Button>
                      )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>

      <Card title={t("privacy.principals.title")}>
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
          {t("privacy.principals.intro")}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label={t("privacy.principals.contactIdLabel")}
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
            placeholder="00000000-0000-0000-0000-000000000000"
          />
          <Button
            loading={lookupPrincipal.busy}
            disabled={!contactId.trim()}
            onClick={() => void lookupPrincipal.run()}
          >
            {t("privacy.principals.lookup")}
          </Button>
        </div>
        {lookupPrincipal.error && (
          <Alert tone="error" className="mt-3">
            {lookupPrincipal.error}
          </Alert>
        )}
        {principal && (
          <div className="mt-4 flex flex-col gap-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <div className="text-sm font-medium">{principal.contact.name}</div>
            <div className="text-sm text-slate-600 dark:text-slate-400">
              {t("privacy.principals.summary", {
                messages: principal.messages.length,
                calls: principal.calls.length,
                documents: principal.documents.length,
                bookings: principal.bookings.length,
                consents: principal.contact.consents.length,
              })}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              {can("privacy.export.request") && (
                <Button
                  variant="secondary"
                  loading={exportPrincipal.busy}
                  onClick={() => void exportPrincipal.run()}
                >
                  {t("privacy.principals.export")}
                </Button>
              )}
              {can("crm.contacts.edit") && (
                <>
                  <Input
                    label={t("privacy.principals.newNameLabel")}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                  <Button
                    variant="secondary"
                    loading={correctPrincipal.busy}
                    onClick={() => void correctPrincipal.run()}
                  >
                    {t("privacy.principals.correct")}
                  </Button>
                </>
              )}
              {can("privacy.deletion.request") && (
                <ConfirmButton
                  variant="danger"
                  question={t("privacy.principals.eraseConfirm")}
                  onConfirm={() => erasePrincipal.run()}
                >
                  {t("privacy.principals.erase")}
                </ConfirmButton>
              )}
            </div>
            {eraseResult && (
              <Alert tone={eraseResult.blocks.length ? "warning" : "success"}>
                {eraseResult.blocks.length ? (
                  <div>
                    <div>{t("privacy.principals.blockedTitle")}</div>
                    <ul className="mt-1 list-disc pl-5 text-sm">
                      {eraseResult.blocks.map((b) => (
                        <li key={b.recordType}>
                          {b.recordType}: {b.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  t("privacy.principals.erasedOk")
                )}
              </Alert>
            )}
          </div>
        )}
      </Card>

      <Card title={t("privacy.principals.logTitle")}>
        {principalLog.isPending ? (
          <Spinner />
        ) : principalLog.isError ? (
          <ErrorState error={principalLog.error} onRetry={() => void principalLog.refetch()} />
        ) : (
          <Table
            caption={t("privacy.principals.logTitle")}
            captionHidden
            rows={principalLog.data}
            rowKey={(r) => r.id}
            empty={t("privacy.empty")}
            columns={[
              {
                key: "contact",
                header: t("privacy.principals.contactIdLabel"),
                cell: (r) => r.contactName,
              },
              { key: "kind", header: t("privacy.principals.kind"), cell: (r) => r.kind },
              { key: "status", header: t("team.members.status"), cell: (r) => r.status },
              {
                key: "due",
                header: t("privacy.principals.due"),
                cell: (r) => formatDateTime(r.dueAt, { locale }),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
