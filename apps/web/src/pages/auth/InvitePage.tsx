import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { Locale, PasswordProblem } from "@eigen/shared";
import { PasswordField } from "../../components/auth/PasswordField.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, ErrorState, Input, Spinner } from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";
import { api, takeLinkToken } from "../../lib/api.ts";
import { useAction, useDynamicT } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { AcceptTerms } from "./SignupPage.tsx";

interface Preview {
  organizationName: string;
  email: string;
  role: string;
  status: "PENDING" | "EXPIRED" | "ACCEPTED" | "REVOKED" | "COMPANY_SUSPENDED";
  accountExists: boolean;
}

const INVITE_TOKEN_KEY = "eigen.inviteToken";

/** Keeps the invitation link across a login (in this tab only). */
function useInviteToken(): string | null {
  const [token] = useState(() => {
    const fromLink = takeLinkToken();
    if (fromLink) sessionStorage.setItem(INVITE_TOKEN_KEY, fromLink);
    return fromLink ?? sessionStorage.getItem(INVITE_TOKEN_KEY);
  });
  return token;
}

export function InvitePage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const navigate = useNavigate();
  const { session, refresh } = useSession();
  const token = useInviteToken();
  const preview = useQuery({
    queryKey: ["invite-preview", token],
    queryFn: () => api.post<Preview>("/invitations/preview", { token }),
    enabled: !!token,
    retry: false,
  });
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const done = async () => {
    sessionStorage.removeItem(INVITE_TOKEN_KEY);
    await refresh();
    navigate("/");
  };
  const acceptExisting = useAction(async () => {
    await api.post("/invitations/accept", { token });
    await done();
  });
  const acceptNew = useAction(async () => {
    await api.post("/invitations/accept-new", {
      token,
      name,
      password,
      locale: currentLocale() as Locale,
      acceptTerms: accept,
    });
    await done();
  });

  if (!token) return <Alert tone="error">{t("auth.linkMissing")}</Alert>;
  if (preview.isPending) return <Spinner />;
  if (preview.isError) return <ErrorState error={preview.error} />;
  const p = preview.data;
  const role = dt(`roles.${p.role}`);

  let body;
  if (p.status !== "PENDING") {
    body = <Alert tone="error">{t(`invite.status.${p.status}`)}</Alert>;
  } else if (session) {
    body =
      session.user.email !== p.email ? (
        <Alert tone="error">{t("invite.wrongAccount", { email: p.email })}</Alert>
      ) : (
        <div className="flex flex-col gap-3">
          {acceptExisting.error && <Alert tone="error">{acceptExisting.error}</Alert>}
          <Button loading={acceptExisting.busy} onClick={() => void acceptExisting.run()}>
            {t("invite.accept")}
          </Button>
        </div>
      );
  } else if (p.accountExists) {
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-sm">{t("invite.loginFirst", { email: p.email })}</p>
        <Link
          to={`/login?next=${encodeURIComponent("/invite")}`}
          className="text-brand-700 underline dark:text-brand-500"
        >
          {t("invite.login")}
        </Link>
      </div>
    );
  } else {
    const serverProblems =
      acceptNew.errorCode === "PASSWORD_REJECTED"
        ? (acceptNew.details as { problems?: PasswordProblem[] } | null)?.problems
        : undefined;
    const submit = (e: FormEvent) => {
      e.preventDefault();
      if (!accept) return acceptNew.setError(t("auth.signup.mustAccept"));
      void acceptNew.run();
    };
    body = (
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <p className="text-sm">{t("invite.createAccount", { email: p.email })}</p>
        {acceptNew.error && <Alert tone="error">{acceptNew.error}</Alert>}
        <Input
          label={t("auth.fields.name")}
          autoComplete="name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <PasswordField
          value={password}
          onChange={setPassword}
          email={p.email}
          name={name}
          serverProblems={serverProblems}
        />
        <AcceptTerms checked={accept} onChange={setAccept} />
        <Button type="submit" loading={acceptNew.busy}>
          {t("invite.acceptAndCreate")}
        </Button>
      </form>
    );
  }
  return (
    <>
      <AuthHeading
        title={t("invite.title", { company: p.organizationName })}
        intro={t("invite.intro", { company: p.organizationName, role })}
      />
      {body}
    </>
  );
}
