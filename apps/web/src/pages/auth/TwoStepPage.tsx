import { type FormEvent, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { safeNext } from "../../components/layout/Guards.tsx";
import { useTranslation } from "react-i18next";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, Input, Spinner } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

export function TwoStepPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const { session, loading, refresh } = useSession();
  const [code, setCode] = useState("");
  const action = useAction(async () => {
    await api.post("/auth/two-step", { code });
    await refresh();
  });
  // After Google the browser arrives here on a fresh page load: wait for the session.
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (!session.twoStepPending) return <Navigate to={safeNext(location.search)} replace />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <>
      <AuthHeading title={t("auth.twoStep.title")} intro={t("auth.twoStep.intro")} />
      <form onSubmit={submit} className="flex flex-col gap-4">
        {action.error && <Alert tone="error">{action.error}</Alert>}
        <Input
          label={t("auth.twoStep.code")}
          hint={t("auth.twoStep.hint")}
          inputMode="text"
          autoComplete="one-time-code"
          autoFocus
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Button type="submit" loading={action.busy}>
          {t("auth.twoStep.submit")}
        </Button>
      </form>
    </>
  );
}
