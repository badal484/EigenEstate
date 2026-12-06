import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Locale, SUPPORTED_LOCALES } from "@eigen/shared";
import { Alert, Button, Card, Input, PageHeader, Select } from "../../components/ui/index.ts";
import { i18n } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

function ProfileForm() {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const [name, setName] = useState(session!.user.name);
  const [locale, setLocale] = useState<Locale>(session!.user.locale);
  const [saved, setSaved] = useState(false);
  const action = useAction(async () => {
    await api.patch("/account/profile", { name, locale });
    await i18n.changeLanguage(locale);
    await refresh();
    setSaved(true);
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    void action.run();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {action.error && <Alert tone="error">{action.error}</Alert>}
      {saved && <Alert tone="success">{t("common.saved")}</Alert>}
      <Input
        label={t("auth.fields.name")}
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Input label={t("auth.fields.email")} value={session!.user.email} readOnly disabled />
      <Select
        label={t("auth.fields.language")}
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        options={SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName }))}
      />
      <div>
        <Button type="submit" loading={action.busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeader title={t("account.title")} />
      <Card title={t("account.profile.title")}>
        <ProfileForm />
      </Card>
    </div>
  );
}
