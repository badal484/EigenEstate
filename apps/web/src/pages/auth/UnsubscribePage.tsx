import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, Spinner } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";

interface Info {
  companyName: string;
  email: string | null;
  unsubscribed: boolean;
}

/** The link at the bottom of marketing emails: one click to stop them, no login needed. */
export function UnsubscribePage() {
  const { t } = useTranslation();
  const [token] = useState(() => new URLSearchParams(window.location.search).get("t"));
  const path = `/public/unsubscribe?t=${encodeURIComponent(token ?? "")}`;
  const info = useQuery({
    queryKey: ["unsubscribe", token],
    queryFn: () => api.get<Info>(path),
    enabled: !!token,
    retry: false,
  });
  const [done, setDone] = useState<Info | null>(null);
  const action = useAction(async () => {
    setDone(await api.post<Info>(path));
  });
  const current = done ?? info.data;
  return (
    <>
      <AuthHeading title={t("notify.unsubscribe.title")} />
      {!token ? (
        <Alert tone="error">{t("auth.linkMissing")}</Alert>
      ) : info.isPending ? (
        <Spinner />
      ) : info.isError ? (
        <Alert tone="error">{t("notify.unsubscribe.invalid")}</Alert>
      ) : current?.unsubscribed ? (
        <Alert tone="success">
          {t("notify.unsubscribe.done", { company: current.companyName })}
        </Alert>
      ) : (
        <div className="flex flex-col gap-4">
          <p>
            {t("notify.unsubscribe.question", {
              company: current?.companyName ?? "",
              email: current?.email ?? "",
            })}
          </p>
          {action.error && <Alert tone="error">{action.error}</Alert>}
          <div>
            <Button loading={action.busy} onClick={() => void action.run()}>
              {t("notify.unsubscribe.confirm")}
            </Button>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t("notify.unsubscribe.note")}
          </p>
        </div>
      )}
    </>
  );
}
