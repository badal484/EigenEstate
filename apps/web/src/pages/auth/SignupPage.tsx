import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Trans, useTranslation } from "react-i18next";
import {
  GoogleButton,
  GoogleProblem,
  googleStartUrl,
} from "../../components/auth/GoogleSignIn.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Checkbox } from "../../components/ui/index.ts";

/** The Terms and Privacy pages on our public website (apps/site, English). */
export const LEGAL_LINKS = {
  terms: `${__WEBSITE_URL__}/en/legal/terms`,
  privacy: `${__WEBSITE_URL__}/en/legal/privacy`,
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
  const [accept, setAccept] = useState(false);
  const [mustAccept, setMustAccept] = useState(false);
  return (
    <>
      <AuthHeading title={t("auth.signup.title")} intro={t("auth.signup.intro")} />
      <div className="flex flex-col gap-4">
        <GoogleProblem />
        {mustAccept && !accept && <Alert tone="error">{t("auth.signup.mustAccept")}</Alert>}
        <AcceptTerms checked={accept} onChange={setAccept} />
        <GoogleButton
          url={googleStartUrl({ intent: "signup", next, termsAccepted: accept })}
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
