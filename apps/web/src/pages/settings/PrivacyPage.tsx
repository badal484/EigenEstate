import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  ErrorState,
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
  createdAt: string;
}

export function PrivacyPage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const { can } = useSession();
  const locale = currentLocale();
  const list = useQuery({
    queryKey: ["privacy"],
    queryFn: () => api.get<PrivacyRequest[]>("/privacy-requests"),
  });
  const create = useAction(async (type: "EXPORT" | "DELETION") => {
    await api.post("/privacy-requests", { type });
    await list.refetch();
  });
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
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
                cell: (r) => dt(`privacy.statuses.${r.status}`),
              },
              { key: "by", header: t("privacy.requestedBy"), cell: (r) => r.requestedBy ?? "—" },
              {
                key: "when",
                header: t("audit.when"),
                cell: (r) => formatDateTime(r.createdAt, { locale }),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
