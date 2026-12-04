import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Input, PageHeader } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

interface Setup {
  secret: string;
  otpauthUri: string;
  qrSvg: string;
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <Alert tone="warning">{t("twoStep.recovery.warning")}</Alert>
      <ol className="grid grid-cols-2 gap-2 font-mono text-sm" data-testid="recovery-codes">
        {codes.map((c) => (
          <li key={c} className="rounded bg-slate-100 px-2 py-1 dark:bg-slate-800">
            {c}
          </li>
        ))}
      </ol>
      <div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void navigator.clipboard?.writeText(codes.join("\n"))}
        >
          {t("twoStep.recovery.copy")}
        </Button>
      </div>
    </div>
  );
}

export function TwoStepSetupPage() {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState("");
  const start = useAction(async () => setSetup(await api.post<Setup>("/account/two-step/setup")));
  const enable = useAction(async () => {
    const res = await api.post<{ recoveryCodes: string[] }>("/account/two-step/enable", { code });
    setCodes(res.recoveryCodes);
    setSetup(null);
    setCode("");
    await refresh();
  });
  const regenerate = useAction(async () => {
    const res = await api.post<{ recoveryCodes: string[] }>("/account/two-step/recovery-codes", {
      code,
    });
    setCodes(res.recoveryCodes);
    setCode("");
  });
  const disable = useAction(async () => {
    await api.post("/account/two-step/disable", { password });
    setPassword("");
    setCodes(null);
    await refresh();
  });
  if (!session) return null;
  const enabled = session.user.twoStepEnabled;
  const submit = (fn: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    void fn();
  };
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeader title={t("twoStep.title")} intro={t("twoStep.intro")} />
      {session.twoStepSetupRequired && <Alert tone="warning">{t("twoStep.required")}</Alert>}
      {codes && (
        <Card title={t("twoStep.recovery.title")}>
          <RecoveryCodes codes={codes} />
        </Card>
      )}
      {!enabled ? (
        <Card title={t("twoStep.setup.title")}>
          {!setup ? (
            <div className="flex flex-col gap-3">
              {start.error && <Alert tone="error">{start.error}</Alert>}
              <p className="text-sm">{t("twoStep.setup.needApp")}</p>
              <div>
                <Button loading={start.busy} onClick={() => void start.run()}>
                  {t("twoStep.setup.start")}
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit(enable.run)} className="flex flex-col gap-4">
              <p className="text-sm">{t("twoStep.setup.scan")}</p>
              <img
                src={`data:image/svg+xml;base64,${btoa(setup.qrSvg)}`}
                alt={t("twoStep.setup.qrAlt")}
                width={200}
                height={200}
                className="rounded bg-white p-2"
              />
              <p className="text-sm">
                {t("twoStep.setup.manual")}{" "}
                <code
                  className="rounded bg-slate-100 px-1 font-mono break-all dark:bg-slate-800"
                  data-testid="totp-secret"
                >
                  {setup.secret}
                </code>
              </p>
              {enable.error && <Alert tone="error">{enable.error}</Alert>}
              <Input
                label={t("twoStep.setup.code")}
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <div>
                <Button type="submit" loading={enable.busy}>
                  {t("twoStep.setup.enable")}
                </Button>
              </div>
            </form>
          )}
        </Card>
      ) : (
        <>
          <Alert tone="success">{t("twoStep.enabled")}</Alert>
          <Card title={t("twoStep.recovery.newTitle")}>
            <form onSubmit={submit(regenerate.run)} className="flex flex-col gap-3">
              {regenerate.error && <Alert tone="error">{regenerate.error}</Alert>}
              <Input
                label={t("twoStep.setup.code")}
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <div>
                <Button type="submit" variant="secondary" loading={regenerate.busy}>
                  {t("twoStep.recovery.regenerate")}
                </Button>
              </div>
            </form>
          </Card>
          <Card title={t("twoStep.disable.title")}>
            <form onSubmit={submit(disable.run)} className="flex flex-col gap-3">
              {disable.error && <Alert tone="error">{disable.error}</Alert>}
              <Input
                label={t("auth.fields.password")}
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <div>
                <Button type="submit" variant="danger" loading={disable.busy}>
                  {t("twoStep.disable.submit")}
                </Button>
              </div>
            </form>
          </Card>
        </>
      )}
    </div>
  );
}
