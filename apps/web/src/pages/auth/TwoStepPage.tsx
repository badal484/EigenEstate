import { type FormEvent, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, Input } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

export function TwoStepPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { session, refresh } = useSession();
  const [code, setCode] = useState("");
  const action = useAction(async () => {
    await api.post("/auth/two-step", { code });
    await refresh();
    navigate(params.get("next") || "/");
  });
  if (!session) return <Navigate to="/login" replace />;
  if (!session.twoStepPending) return <Navigate to="/" replace />;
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
