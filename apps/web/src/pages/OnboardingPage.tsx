import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { type Locale, type OrganizationResponse, SUPPORTED_LOCALES } from "@eigen/shared";
import {
  CompanyProfileForm,
  emptyProfile,
  profileBody,
} from "../components/CompanyProfileForm.tsx";
import { InviteForm } from "../components/InviteForm.tsx";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  PageHeader,
  Select,
  Spinner,
} from "../components/ui/index.ts";
import { api } from "../lib/api.ts";
import { useAction } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";

const STEPS = ["COMPANY", "LANGUAGES", "TEAM"] as const;

function Steps({ current }: { current: (typeof STEPS)[number] }) {
  const { t } = useTranslation();
  return (
    <ol className="flex flex-wrap gap-2 text-sm" aria-label={t("onboarding.progress")}>
      {STEPS.map((s, i) => (
        <li
          key={s}
          aria-current={s === current ? "step" : undefined}
          className={
            s === current
              ? "rounded-full bg-brand-700 px-3 py-1 text-white"
              : "rounded-full bg-slate-100 px-3 py-1 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
          }
        >
          {i + 1}. {t(`onboarding.steps.${s}`)}
        </li>
      ))}
    </ol>
  );
}

function LanguagesStep() {
  const org = useQuery({
    queryKey: ["organization"],
    queryFn: () => api.get<OrganizationResponse>("/organization"),
  });
  if (org.isPending) return <Spinner />;
  return (
    <LanguagesForm
      initialDefault={org.data?.defaultLocale ?? "en"}
      initialLanguages={org.data?.languages ?? ["en"]}
    />
  );
}

function LanguagesForm({
  initialDefault,
  initialLanguages,
}: {
  initialDefault: Locale;
  initialLanguages: Locale[];
}) {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const [def, setDefault] = useState<Locale>(initialDefault);
  const [langs, setLanguages] = useState<Locale[]>(initialLanguages);
  const action = useAction(async (defaultLocale: Locale, languages: Locale[]) => {
    await api.put("/organization/languages", { defaultLocale, languages });
    await refresh();
  });
  const toggle = (code: Locale) =>
    setLanguages(langs.includes(code) ? langs.filter((l) => l !== code) : [...langs, code]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!langs.includes(def)) return action.setError(t("onboarding.languages.defaultMissing"));
    void action.run(def, langs);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {action.error && <Alert tone="error">{action.error}</Alert>}
      <Select
        label={t("onboarding.languages.default")}
        value={def}
        onChange={(e) => setDefault(e.target.value as Locale)}
        options={SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName }))}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("onboarding.languages.working")}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {SUPPORTED_LOCALES.map((l) => (
            <Checkbox
              key={l.code}
              label={l.nativeName}
              checked={langs.includes(l.code)}
              onChange={() => toggle(l.code)}
            />
          ))}
        </div>
      </fieldset>
      <div>
        <Button type="submit" loading={action.busy}>
          {t("onboarding.next")}
        </Button>
      </div>
    </form>
  );
}

function TeamStep() {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [sent, setSent] = useState<string[]>([]);
  const finish = useAction(async () => {
    await api.post("/organization/onboarding", { step: "DONE" });
    await refresh();
    navigate("/");
  });
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("onboarding.team.intro")}</p>
      <InviteForm onInvited={(email) => setSent((s) => [...s, email])} />
      {sent.length > 0 && (
        <Alert tone="success">{t("onboarding.team.sent", { emails: sent.join(", ") })}</Alert>
      )}
      {finish.error && <Alert tone="error">{finish.error}</Alert>}
      <div className="flex gap-2">
        <Button loading={finish.busy} onClick={() => void finish.run()}>
          {sent.length ? t("onboarding.finish") : t("onboarding.team.skip")}
        </Button>
      </div>
    </div>
  );
}

export function OnboardingPage() {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const create = useAction(async (values: typeof emptyProfile) => {
    await api.post("/organizations", profileBody(values));
    await refresh();
  });
  if (!session) return null;
  const org = session.activeOrganization;
  if (org && org.onboardingStep === "DONE") return <Navigate to="/" replace />;
  const step = !org ? "COMPANY" : org.onboardingStep === "LANGUAGES" ? "LANGUAGES" : "TEAM";
  const canManage = !org || org.permissions.includes("onboarding.manage");
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeader title={t("onboarding.title")} intro={t("onboarding.intro")} />
      {!session.user.emailVerified && !org ? (
        <VerifyEmailNotice />
      ) : !canManage ? (
        <Alert tone="info">{t("onboarding.waitForOwner")}</Alert>
      ) : (
        <>
          <Steps current={step} />
          <Card title={t(`onboarding.steps.${step}`)}>
            {step === "COMPANY" && (
              <CompanyProfileForm
                initial={emptyProfile}
                submitLabel={t("onboarding.company.submit")}
                onSubmit={(v) => void create.run(v)}
                busy={create.busy}
                error={create.error}
              />
            )}
            {step === "LANGUAGES" && <LanguagesStep />}
            {step === "TEAM" && <TeamStep />}
          </Card>
        </>
      )}
    </div>
  );
}

/** Shown until the email address is confirmed. */
export function VerifyEmailNotice() {
  const { t } = useTranslation();
  const { session } = useSession();
  const [sent, setSent] = useState(false);
  const resend = useAction(async () => {
    await api.post("/auth/resend-verification");
    setSent(true);
  });
  return (
    <Alert tone="warning" className="flex flex-col gap-2">
      <p>{t("verifyNotice.body", { email: session?.user.email ?? "" })}</p>
      {sent ? (
        <p>{t("verifyNotice.sent")}</p>
      ) : (
        <div>
          <Button
            size="sm"
            variant="secondary"
            loading={resend.busy}
            onClick={() => void resend.run()}
          >
            {t("verifyNotice.resend")}
          </Button>
        </div>
      )}
      {resend.error && <p>{resend.error}</p>}
    </Alert>
  );
}
