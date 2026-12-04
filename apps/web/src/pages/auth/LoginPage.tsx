import { type FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, Input } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { refresh } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction(async () => {
    const res = await api.post<{ status: string }>("/auth/login", { email, password });
    await refresh();
    // Signed in: GuestOnly sends the person on (to "?next=" or home). Only the two-step
    // case needs a page change here, because GuestOnly keeps showing this page meanwhile.
    if (res.status === "TWO_STEP_REQUIRED") {
      const next = params.get("next");
      navigate(`/two-step${next ? `?next=${encodeURIComponent(next)}` : ""}`);
    }
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <>
      <AuthHeading title={t("auth.login.title")} />
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {action.error && <Alert tone="error">{action.error}</Alert>}
        <Input
          label={t("auth.fields.email")}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          label={t("auth.fields.password")}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" loading={action.busy}>
          {t("auth.login.submit")}
        </Button>
      </form>
      <div className="mt-4 flex flex-col gap-2 text-sm">
        <Link to="/forgot-password" className="text-brand-700 underline dark:text-brand-500">
          {t("auth.login.forgot")}
        </Link>
        <p>
          {t("auth.login.noAccount")}{" "}
          <Link to="/signup" className="text-brand-700 underline dark:text-brand-500">
            {t("auth.login.signup")}
          </Link>
        </p>
      </div>
    </>
  );
}
