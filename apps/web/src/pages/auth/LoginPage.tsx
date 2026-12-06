import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  GoogleButton,
  GoogleProblem,
  googleStartUrl,
} from "../../components/auth/GoogleSignIn.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";

/** Sign in with Google: the only way in (ADR 0063). */
export function LoginPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const next = params.get("next");
  return (
    <>
      <AuthHeading title={t("auth.login.title")} intro={t("auth.login.intro")} />
      <div className="flex flex-col gap-4">
        <GoogleProblem />
        <GoogleButton
          url={googleStartUrl({ intent: "login", next })}
          label={t("auth.google.continue")}
        />
      </div>
      <p className="mt-4 text-sm">
        {t("auth.login.noAccount")}{" "}
        <Link
          to={`/signup${next ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="text-brand-marigold underline "
        >
          {t("auth.login.signup")}
        </Link>
      </p>
    </>
  );
}
