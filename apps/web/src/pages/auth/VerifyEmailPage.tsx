import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Spinner } from "../../components/ui/index.ts";
import { api, takeLinkToken } from "../../lib/api.ts";
import { useErrorText } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

export function VerifyEmailPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { session, refresh } = useSession();
  const [token] = useState(takeLinkToken);
  const [state, setState] = useState<"working" | "done" | { error: string }>("working");
  const started = useRef(false);
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api
      .post("/auth/verify-email", { token })
      .then(async () => {
        setState("done");
        await refresh();
      })
      .catch((e: unknown) => setState({ error: errorText(e) }));
  }, [token, refresh, errorText]);
  return (
    <>
      <AuthHeading title={t("auth.verify.title")} />
      {!token ? (
        <Alert tone="error">{t("auth.linkMissing")}</Alert>
      ) : state === "working" ? (
        <Spinner />
      ) : state === "done" ? (
        <Alert tone="success">{t("auth.verify.done")}</Alert>
      ) : (
        <Alert tone="error">{state.error}</Alert>
      )}
      <p className="mt-4 text-sm">
        <Link
          to={session ? "/" : "/login"}
          className="text-brand-700 underline dark:text-brand-500"
        >
          {session ? t("auth.verify.continue") : t("auth.backToLogin")}
        </Link>
      </p>
    </>
  );
}
