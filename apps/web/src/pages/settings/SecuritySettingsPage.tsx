import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime, SUPPORT_ACCESS_MAX_HOURS } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  Table,
  useToast,
} from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useAction, useErrorText } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

interface Security {
  requireTwoStepForAdmins: boolean;
  sessionIdleHours: number | null;
  sessionMaxDays: number | null;
  limits: { maxIdleHours: number; maxDays: number };
}
interface Grant {
  id: string;
  grantedBy: string | null;
  reason: string | null;
  expiresAt: string;
  revokedAt: string | null;
  active: boolean;
  createdAt: string;
}

function SecurityForm({ data, canEdit }: { data: Security; canEdit: boolean }) {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const [require2, setRequire2] = useState(data.requireTwoStepForAdmins);
  const [idle, setIdle] = useState(data.sessionIdleHours?.toString() ?? "");
  const [maxDays, setMaxDays] = useState(data.sessionMaxDays?.toString() ?? "");
  const [saved, setSaved] = useState(false);
  const action = useAction(async () => {
    setSaved(false);
    await api.put("/organization/security", {
      requireTwoStepForAdmins: require2,
      sessionIdleHours: idle ? Number(idle) : null,
      sessionMaxDays: maxDays ? Number(maxDays) : null,
    });
    await refresh();
    setSaved(true);
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {action.error && <Alert tone="error">{action.error}</Alert>}
      {saved && <Alert tone="success">{t("common.saved")}</Alert>}
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        <Checkbox
          label={t("settings.security.requireTwoStep")}
          checked={require2}
          onChange={(e) => setRequire2(e.target.checked)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label={t("settings.security.idleHours")}
            type="number"
            min={1}
            max={data.limits.maxIdleHours}
            value={idle}
            placeholder={String(data.limits.maxIdleHours)}
            onChange={(e) => setIdle(e.target.value)}
            hint={t("settings.security.limit", { max: data.limits.maxIdleHours })}
          />
          <Input
            label={t("settings.security.maxDays")}
            type="number"
            min={1}
            max={data.limits.maxDays}
            value={maxDays}
            placeholder={String(data.limits.maxDays)}
            onChange={(e) => setMaxDays(e.target.value)}
            hint={t("settings.security.limit", { max: data.limits.maxDays })}
          />
        </div>
      </fieldset>
      {canEdit && (
        <div>
          <Button type="submit" loading={action.busy}>
            {t("common.save")}
          </Button>
        </div>
      )}
    </form>
  );
}

function SupportAccess() {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const locale = currentLocale();
  const grants = useQuery({
    queryKey: ["support-access"],
    queryFn: () => api.get<Grant[]>("/support-access"),
  });
  const [hours, setHours] = useState("24");
  const [reason, setReason] = useState("");
  const grant = useAction(async () => {
    await api.post("/support-access", { hours: Number(hours), reason: reason || null });
    setReason("");
    await grants.refetch();
    await refresh();
  });
  const revoke = async (id: string) => {
    try {
      await api.delete(`/support-access/${id}`);
      toast.show(t("settings.support.revoked"), "success");
      await grants.refetch();
      await refresh();
    } catch (e) {
      toast.show(errorText(e), "error");
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void grant.run();
  };
  const active = grants.data?.find((g) => g.active);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("settings.support.intro")}</p>
      {active ? (
        <Alert tone="warning" className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {t("settings.support.activeUntil", {
              until: formatDateTime(active.expiresAt, { locale }),
            })}
          </span>
          <Button size="sm" variant="danger" onClick={() => void revoke(active.id)}>
            {t("settings.support.revoke")}
          </Button>
        </Alert>
      ) : (
        <Alert tone="info">{t("settings.support.none")}</Alert>
      )}
      <form onSubmit={submit} className="grid items-end gap-3 sm:grid-cols-[8rem_1fr_auto]">
        <Input
          label={t("settings.support.hours")}
          type="number"
          min={1}
          max={SUPPORT_ACCESS_MAX_HOURS}
          required
          value={hours}
          onChange={(e) => setHours(e.target.value)}
        />
        <Input
          label={t("settings.support.reason")}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button type="submit" loading={grant.busy}>
          {t("settings.support.grant")}
        </Button>
      </form>
      {grant.error && <Alert tone="error">{grant.error}</Alert>}
      {grants.isPending ? (
        <Spinner />
      ) : grants.isError ? (
        <ErrorState error={grants.error} onRetry={() => void grants.refetch()} />
      ) : (
        <Table
          caption={t("settings.support.history")}
          rows={grants.data}
          rowKey={(g) => g.id}
          empty={t("settings.support.empty")}
          columns={[
            { key: "by", header: t("settings.support.grantedBy"), cell: (g) => g.grantedBy ?? "—" },
            { key: "reason", header: t("settings.support.reason"), cell: (g) => g.reason ?? "—" },
            {
              key: "until",
              header: t("settings.support.until"),
              cell: (g) => formatDateTime(g.expiresAt, { locale }),
            },
            {
              key: "status",
              header: t("team.members.status"),
              cell: (g) =>
                g.active
                  ? t("settings.support.statusActive")
                  : g.revokedAt
                    ? t("settings.support.statusRevoked")
                    : t("settings.support.statusExpired"),
            },
          ]}
        />
      )}
    </div>
  );
}

export function SecuritySettingsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const security = useQuery({
    queryKey: ["security"],
    queryFn: () => api.get<Security>("/organization/security"),
  });
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader title={t("settings.security.title")} />
      <Card title={t("settings.security.sessions")}>
        {security.isPending ? (
          <Spinner />
        ) : security.isError ? (
          <ErrorState error={security.error} onRetry={() => void security.refetch()} />
        ) : (
          <SecurityForm data={security.data} canEdit={can("settings.security.edit")} />
        )}
      </Card>
      {can("support_access.manage") && (
        <Card title={t("settings.support.title")}>
          <SupportAccess />
        </Card>
      )}
    </div>
  );
}
