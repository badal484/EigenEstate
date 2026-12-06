import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  GoogleButton,
  GoogleProblem,
  googleStartUrl,
} from "../../components/auth/GoogleSignIn.tsx";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, ErrorState, Spinner } from "../../components/ui/index.ts";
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
  const { session, loading, refresh } = useSession();
  const token = useInviteToken();
  const preview = useQuery({
    queryKey: ["invite-preview", token],
    queryFn: () => api.post<Preview>("/invitations/preview", { token }),
    enabled: !!token,
    retry: false,
  });
  const [accept, setAccept] = useState(false);
  const [mustAccept, setMustAccept] = useState(false);
  const done = async () => {
    sessionStorage.removeItem(INVITE_TOKEN_KEY);
    await refresh();
    navigate("/");
  };
  const acceptExisting = useAction(async () => {
    await api.post("/invitations/accept", { token });
    await done();
  });

  if (!token) return <Alert tone="error">{t("auth.linkMissing")}</Alert>;
  if (preview.isPending || loading) return <Spinner />;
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
    // Sign in with Google (as the invited email), then come back here to accept.
    body = (
      <div className="flex flex-col gap-3">
        <GoogleProblem />
        <p className="text-sm">{t("invite.loginFirst", { email: p.email })}</p>
        <GoogleButton
          url={googleStartUrl({ intent: "login", next: "/invite" })}
          label={t("auth.google.continue")}
        />
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        <GoogleProblem />
        <p className="text-sm">{t("invite.createAccount", { email: p.email })}</p>
        {mustAccept && !accept && <Alert tone="error">{t("auth.signup.mustAccept")}</Alert>}
        <AcceptTerms checked={accept} onChange={setAccept} />
        <GoogleButton
          url={googleStartUrl({
            intent: "signup",
            next: "/invite",
            locale: currentLocale(),
            termsAccepted: accept,
          })}
          label={t("auth.google.signUp")}
          disabled={!accept}
          onBlocked={() => setMustAccept(true)}
        />
      </div>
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
