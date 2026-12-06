import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Trans, useTranslation } from "react-i18next";
import { type Locale, SUPPORTED_LOCALES } from "@eigen/shared";
import {
  GoogleButton,
  GoogleProblem,
  googleStartUrl,
} from "../../components/auth/GoogleSignIn.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Checkbox, Select } from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";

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

/** Sign up with Google: the Terms and Privacy tick comes first (recorded with its version). */
export function SignupPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const next = params.get("next");
  const [locale, setLocale] = useState<Locale>(currentLocale());
  const [accept, setAccept] = useState(false);
  const [mustAccept, setMustAccept] = useState(false);
  return (
    <>
      <AuthHeading title={t("auth.signup.title")} intro={t("auth.signup.intro")} />
      <div className="flex flex-col gap-4">
        <GoogleProblem />
        {mustAccept && !accept && <Alert tone="error">{t("auth.signup.mustAccept")}</Alert>}
        <Select
          label={t("auth.fields.language")}
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          options={SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName }))}
        />
        <AcceptTerms checked={accept} onChange={setAccept} />
        <GoogleButton
          url={googleStartUrl({ intent: "signup", next, locale, termsAccepted: accept })}
          label={t("auth.google.signUp")}
          disabled={!accept}
          onBlocked={() => setMustAccept(true)}
        />
      </div>
      <p className="mt-4 text-sm">
        {t("auth.signup.haveAccount")}{" "}
        <Link
          to={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="text-brand-marigold underline "
        >
          {t("auth.signup.login")}
        </Link>
      </p>
    </>
  );
}
