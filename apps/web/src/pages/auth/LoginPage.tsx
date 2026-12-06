import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  GoogleButton,
  GoogleProblem,
  googleStartUrl,
} from "../../components/auth/GoogleSignIn.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

/** "Try the demo": shown only when the API has demo login switched on (local work only). */
function DemoButton() {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => api.get<{ google: true; fake: boolean; demo?: boolean }>("/auth/providers"),
  });
  const demo = useAction(async () => {
    await api.post("/auth/demo-login");
    await refresh();
  });
  if (!providers.data?.demo) return null;
  return (
    <div className="flex flex-col gap-2">
      {demo.error && <Alert tone="error">{demo.error}</Alert>}
      <Button
        data-testid="demo-login"
        variant="brand"
        size="lg"
        loading={demo.busy}
        onClick={() => void demo.run()}
      >
        {t("auth.demo.button")}
      </Button>
      <p className="text-sm text-ink-muted">{t("auth.demo.note")}</p>
    </div>
  );
}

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
        <DemoButton />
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
