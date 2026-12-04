import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, Input } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const action = useAction(async () => {
    await api.post("/auth/forgot-password", { email });
    setSent(true);
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <>
      <AuthHeading title={t("auth.forgot.title")} intro={t("auth.forgot.intro")} />
      {sent ? (
        <Alert tone="success">{t("auth.forgot.sent")}</Alert>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          {action.error && <Alert tone="error">{action.error}</Alert>}
          <Input
            label={t("auth.fields.email")}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button type="submit" loading={action.busy}>
            {t("auth.forgot.submit")}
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
