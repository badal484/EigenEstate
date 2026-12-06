import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { API_PREFIX } from "@eigen/shared";
import { AuthHeading } from "../../components/layout/AuthLayout.tsx";
import { Alert, Button, Input, Spinner } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";

/**
 * Development and tests only: stands in for Google's account chooser (GOOGLE_SIGNIN_PROVIDER=fake).
 * Type any email; the API signs a short-lived answer and the browser goes back to the callback,
 * exactly as it would from Google. Production has no FAKE provider, so this page refuses there.
 */
export function FakeGooglePage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => api.get<{ google: true; fake: boolean }>("/auth/providers"),
  });
  const action = useAction(async () => {
    const { code } = await api.post<{ code: string }>("/auth/google/fake-code", {
      email,
      name: name || email.split("@")[0],
      nonce: params.get("nonce") ?? "",
    });
    // Always our own callback (never an address from the link).
    const back = new URLSearchParams({ code, state: params.get("state") ?? "" });
    window.location.assign(`${API_PREFIX}/auth/google/callback?${back.toString()}`);
  });
  if (providers.isPending) return <Spinner />;
  if (!providers.data?.fake) return <Alert tone="error">{t("auth.fakeGoogle.off")}</Alert>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <>
      <AuthHeading title={t("auth.fakeGoogle.title")} intro={t("auth.fakeGoogle.intro")} />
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
        <Input
          label={t("auth.fields.name")}
          autoComplete="name"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" loading={action.busy}>
          {t("auth.fakeGoogle.submit")}
        </Button>
      </form>
    </>
  );
}
