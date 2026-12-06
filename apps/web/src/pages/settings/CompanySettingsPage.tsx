import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OrganizationResponse } from "@eigen/shared";
import { CompanyProfileForm, profileBody } from "../../components/CompanyProfileForm.tsx";
import { Alert, Button, Card, ErrorState, PageHeader, Spinner } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

function LogoCard({ org }: { org: OrganizationResponse }) {
  const { t } = useTranslation();
  const { can, refresh } = useSession();
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState(0);
  const upload = useAction(async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    const updated = await api.upload<OrganizationResponse>("/organization/logo", form);
    client.setQueryData(["organization"], updated);
    setVersion((v) => v + 1);
    await refresh();
  });
  return (
    <Card title={t("settings.company.logo")}>
      <div className="flex flex-wrap items-center gap-4">
        {org.hasLogo ? (
          <img
            src={`/api/v1/organization/logo?v=${version}`}
            alt={t("settings.company.logoAlt", { company: org.name })}
            className="size-20 rounded border border-border object-contain"
          />
        ) : (
          <div className="flex size-20 items-center justify-center rounded border border-dashed border-border-control text-xs text-ink-muted">
            {t("settings.company.noLogo")}
          </div>
        )}
        {can("org.edit") && (
          <div className="flex flex-col gap-2">
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              aria-label={t("settings.company.chooseLogo")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file && file.size > 1_000_000)
                  upload.setError(t("settings.company.logoTooLarge"));
                else if (file) void upload.run(file);
                e.target.value = "";
              }}
            />
            <Button
              variant="secondary"
              loading={upload.busy}
              onClick={() => input.current?.click()}
            >
              {t("settings.company.chooseLogo")}
            </Button>
            <p className="text-xs text-ink-muted">{t("settings.company.logoHint")}</p>
          </div>
        )}
      </div>
      {upload.error && (
        <Alert tone="error" className="mt-3">
          {upload.error}
        </Alert>
      )}
    </Card>
  );
}

export function CompanySettingsPage() {
  const { t } = useTranslation();
  const { can, refresh } = useSession();
  const client = useQueryClient();
  const org = useQuery({
    queryKey: ["organization"],
    queryFn: () => api.get<OrganizationResponse>("/organization"),
  });
  const [saved, setSaved] = useState(false);
  const save = useAction(async (values: Parameters<typeof profileBody>[0]) => {
    setSaved(false);
    const updated = await api.put<OrganizationResponse>("/organization", profileBody(values));
    client.setQueryData(["organization"], updated);
    await refresh();
    setSaved(true);
  });
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader title={t("settings.company.title")} />
      {org.isPending ? (
        <Spinner />
      ) : org.isError ? (
        <ErrorState error={org.error} onRetry={() => void org.refetch()} />
      ) : (
        <>
          <Card title={t("settings.company.profile")}>
            {saved && (
              <Alert tone="success" className="mb-3">
                {t("common.saved")}
              </Alert>
            )}
            <CompanyProfileForm
              key={org.data.id}
              initial={{
                name: org.data.name,
                type: org.data.type,
                city: org.data.city,
                state: org.data.state,
                reraNumber: org.data.reraNumber ?? "",
                gstin: org.data.gstin ?? "",
                pan: org.data.pan ?? "",
              }}
              submitLabel={t("common.save")}
              onSubmit={(v) => void save.run(v)}
              busy={save.busy}
              error={save.error}
              disabled={!can("org.edit")}
            />
          </Card>
          <LogoCard org={org.data} />
        </>
      )}
    </div>
  );
}
