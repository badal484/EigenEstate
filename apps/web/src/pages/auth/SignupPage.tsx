import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Trans, useTranslation } from "react-i18next";
import { type Locale, type PasswordProblem, SUPPORTED_LOCALES } from "@eigen/shared";
import { PasswordField } from "../../components/auth/PasswordField.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, Checkbox, Input, Select } from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

export const LEGAL_LINKS = {
  terms: "https://github.com/badal484/EigenEstate/blob/main/docs/legal/terms.md",
  privacy: "https://github.com/badal484/EigenEstate/blob/main/docs/legal/privacy.md",
};

/** "I accept the Terms and the Privacy notice" with links. */
export function AcceptTerms({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Checkbox
      required
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      label={
        <Trans
          i18nKey="auth.signup.accept"
          components={{
            terms: (
              <a href={LEGAL_LINKS.terms} target="_blank" rel="noreferrer" className="underline" />
            ),
            privacy: (
              <a
                href={LEGAL_LINKS.privacy}
                target="_blank"
                rel="noreferrer"
                className="underline"
              />
            ),
          }}
        />
      }
    />
  );
}

export function SignupPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [locale, setLocale] = useState<Locale>(currentLocale());
  const [accept, setAccept] = useState(false);
  const action = useAction(async () => {
    await api.post("/auth/signup", { name, email, password, locale, acceptTerms: accept });
    await refresh();
    navigate("/");
  });
  const serverProblems =
    action.errorCode === "PASSWORD_REJECTED"
      ? (action.details as { problems?: PasswordProblem[] } | null)?.problems
      : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!accept) {
      action.setError(t("auth.signup.mustAccept"));
      return;
    }
    void action.run();
  };
  return (
    <>
      <AuthHeading title={t("auth.signup.title")} intro={t("auth.signup.intro")} />
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {action.error && <Alert tone="error">{action.error}</Alert>}
        <Input
          label={t("auth.fields.name")}
          autoComplete="name"
          required
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Input
          label={t("auth.fields.email")}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <PasswordField
          value={password}
          onChange={setPassword}
          email={email}
          name={name}
          serverProblems={serverProblems}
        />
        <Select
          label={t("auth.fields.language")}
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          options={SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName }))}
        />
        <AcceptTerms checked={accept} onChange={setAccept} />
        <Button type="submit" loading={action.busy}>
          {t("auth.signup.submit")}
        </Button>
      </form>
      <p className="mt-4 text-sm">
        {t("auth.signup.haveAccount")}{" "}
        <Link to="/login" className="text-brand-700 underline dark:text-brand-500">
          {t("auth.signup.login")}
        </Link>
      </p>
    </>
  );
}
