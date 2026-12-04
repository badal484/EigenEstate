import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { PasswordProblem } from "@eigen/shared";
import { PasswordField } from "../../components/auth/PasswordField.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button } from "../../components/ui/index.ts";
import { api, takeLinkToken } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";

export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [token] = useState(takeLinkToken);
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const action = useAction(async () => {
    await api.post("/auth/reset-password", { token, password });
    setDone(true);
  });
  const serverProblems =
    action.errorCode === "PASSWORD_REJECTED"
      ? (action.details as { problems?: PasswordProblem[] } | null)?.problems
      : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <>
      <AuthHeading title={t("auth.reset.title")} intro={t("auth.reset.intro")} />
      {!token ? (
        <Alert tone="error">{t("auth.linkMissing")}</Alert>
      ) : done ? (
        <Alert tone="success">{t("auth.reset.done")}</Alert>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {action.error && <Alert tone="error">{action.error}</Alert>}
          <PasswordField
            value={password}
            onChange={setPassword}
            serverProblems={serverProblems}
            label={t("auth.reset.newPassword")}
          />
          <Button type="submit" loading={action.busy}>
            {t("auth.reset.submit")}
          </Button>
        </form>
      )}
      <p className="mt-4 text-sm">
        <Link to="/login" className="text-brand-700 underline dark:text-brand-500">
          {t("auth.backToLogin")}
        </Link>
      </p>
    </>
  );
}
