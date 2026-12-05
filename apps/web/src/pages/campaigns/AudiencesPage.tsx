import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type AudienceFilter,
  type AudienceView,
  CAMPAIGN_CHANNELS,
  CONTACT_TYPES,
  ENQUIRY_STATUSES,
  LEAD_SOURCES,
  SUPPORTED_LOCALES,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { AUDIENCES_KEY, useAudiences, useCampaignT } from "../../campaigns/common.tsx";
import { EligibilityCard } from "../../campaigns/EligibilityCard.tsx";
import { useEnumOptions, useFmt } from "../../crm/format.ts";
import { TextLink, useMemberOptions, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

interface UploadResult {
  rows: number;
  matched: number;
  added: number;
  unmatched: number;
  invalid: number;
}

/** The audience builder: a live filter or an uploaded list, with exclusions. */
function AudienceForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const enumOptions = useEnumOptions();
  const members = useMemberOptions(t("campaigns.audiences.any"));
  const audiences = useAudiences();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"FILTER" | "LIST">("FILTER");
  const [filter, setFilter] = useState<AudienceFilter>({});
  const [exclude, setExclude] = useState<string[]>([]);
  const setF = (k: keyof AudienceFilter, v: string) =>
    setFilter((f) => {
      const next = { ...f } as Record<string, string>;
      if (v) next[k] = v;
      else delete next[k];
      return next as AudienceFilter;
    });
  const save = useAction(async () => {
    await api.post("/audiences", { name, kind, filter, excludeAudienceIds: exclude });
    await client.invalidateQueries({ queryKey: [...AUDIENCES_KEY] });
    onDone();
  });
  return (
    <Card title={t("campaigns.audiences.new")}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save.run();
        }}
      >
        {save.error && <Alert tone="error">{save.error}</Alert>}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            label={t("campaigns.audiences.name")}
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Select
            label={t("campaigns.audiences.kind")}
            value={kind}
            onChange={(e) => setKind(e.target.value as "FILTER" | "LIST")}
            options={(["FILTER", "LIST"] as const).map((k) => ({
              value: k,
              label: t(`campaigns.audiences.kinds.${k}`),
            }))}
          />
        </div>
        {kind === "FILTER" && (
          <fieldset className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <legend className="mb-2 text-sm font-medium">{t("campaigns.audiences.filters")}</legend>
            <Input
              label={t("campaigns.audiences.q")}
              value={filter.q ?? ""}
              onChange={(e) => setF("q", e.target.value)}
            />
            <Select
              label={t("campaigns.audiences.type")}
              value={filter.type ?? ""}
              onChange={(e) => setF("type", e.target.value)}
              options={enumOptions("contactType", CONTACT_TYPES, t("campaigns.audiences.any"))}
            />
            <Select
              label={t("campaigns.audiences.source")}
              value={filter.source ?? ""}
              onChange={(e) => setF("source", e.target.value)}
              options={enumOptions("source", LEAD_SOURCES, t("campaigns.audiences.any"))}
            />
            <Select
              label={t("campaigns.audiences.enquiryStatus")}
              value={filter.enquiryStatus ?? ""}
              onChange={(e) => setF("enquiryStatus", e.target.value)}
              options={enumOptions("enquiryStatus", ENQUIRY_STATUSES, t("campaigns.audiences.any"))}
            />
            <Select
              label={t("campaigns.audiences.locale")}
              value={filter.locale ?? ""}
              onChange={(e) => setF("locale", e.target.value)}
              options={[
                { value: "", label: t("campaigns.audiences.any") },
                ...SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName })),
              ]}
            />
            <Select
              label={t("crm.contacts.owner")}
              value={filter.ownerUserId ?? ""}
              onChange={(e) => setF("ownerUserId", e.target.value)}
              options={members}
            />
            <Input
              label={t("campaigns.audiences.tag")}
              value={filter.tag ?? ""}
              onChange={(e) => setF("tag", e.target.value)}
            />
            <Input
              label={t("campaigns.audiences.city")}
              value={filter.city ?? ""}
              onChange={(e) => setF("city", e.target.value)}
            />
            <Input
              type="date"
              label={t("campaigns.audiences.createdFrom")}
              value={filter.createdFrom ?? ""}
              onChange={(e) => setF("createdFrom", e.target.value)}
            />
            <Input
              type="date"
              label={t("campaigns.audiences.createdTo")}
              value={filter.createdTo ?? ""}
              onChange={(e) => setF("createdTo", e.target.value)}
            />
            <Input
              type="date"
              label={t("campaigns.audiences.inactiveSince")}
              value={filter.inactiveSince ?? ""}
              onChange={(e) => setF("inactiveSince", e.target.value)}
            />
          </fieldset>
        )}
        {(audiences.data ?? []).length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">{t("campaigns.audiences.exclude")}</legend>
            <div className="flex flex-wrap gap-4">
              {(audiences.data ?? []).map((a) => (
                <Checkbox
                  key={a.id}
                  label={a.name}
                  checked={exclude.includes(a.id)}
                  onChange={(e) =>
                    setExclude(
                      e.target.checked ? [...exclude, a.id] : exclude.filter((x) => x !== a.id),
                    )
                  }
                />
              ))}
            </div>
          </fieldset>
        )}
        <div className="flex gap-3">
          <Button type="submit" loading={save.busy}>
            {t("campaigns.audiences.save")}
          </Button>
          <Button type="button" variant="secondary" onClick={onDone}>
            {t("campaigns.edit.cancel")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function UploadList({ audience }: { audience: AudienceView }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [result, setResult] = useState<UploadResult | null>(null);
  const upload = useAction(async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    setResult(await api.upload<UploadResult>(`/audiences/${audience.id}/list`, form));
    await client.invalidateQueries({ queryKey: [...AUDIENCES_KEY] });
  });
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium" htmlFor={`upload-${audience.id}`}>
        {t("campaigns.audiences.upload")}
      </label>
      <input
        id={`upload-${audience.id}`}
        type="file"
        accept=".csv,text/csv"
        className="text-sm"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload.run(f);
          e.target.value = "";
        }}
      />
      <p className="text-xs text-slate-600 dark:text-slate-300">
        {t("campaigns.audiences.uploadHint")}
      </p>
      <p className="text-xs">
        <TextLink to={`/data?kind=CONTACTS&audienceId=${audience.id}`}>
          {t("campaigns.audiences.importNew")}
        </TextLink>
      </p>
      {upload.error && <Alert tone="error">{upload.error}</Alert>}
      {result && <Alert tone="success">{t("campaigns.audiences.uploaded", { ...result })}</Alert>}
    </div>
  );
}

export function AudiencesPage() {
  const { t } = useTranslation();
  const { can, session } = useSession();
  const ct = useCampaignT();
  const fmt = useFmt();
  const run = useRun();
  const audiences = useAudiences();
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<"MARKETING" | "SERVICE">("MARKETING");
  const mine = (a: AudienceView) => a.createdBy?.id === session?.user.id || can("campaigns.manage");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("campaigns.audiences.title")}
        intro={t("campaigns.audiences.intro")}
        actions={
          can("audiences.manage") && !creating ? (
            <Button onClick={() => setCreating(true)}>{t("campaigns.audiences.new")}</Button>
          ) : undefined
        }
      />
      {creating && <AudienceForm onDone={() => setCreating(false)} />}
      <Card>
        {audiences.isPending ? (
          <Spinner />
        ) : audiences.isError ? (
          <ErrorState error={audiences.error} onRetry={() => void audiences.refetch()} />
        ) : (
          <Table<AudienceView>
            caption={t("campaigns.audiences.caption")}
            captionHidden
            rowKey={(a) => a.id}
            rows={audiences.data}
            empty={t("campaigns.audiences.empty")}
            columns={[
              { key: "name", header: t("campaigns.audiences.name"), cell: (a) => a.name },
              {
                key: "kind",
                header: t("campaigns.audiences.kind"),
                cell: (a) => t(`campaigns.audiences.kinds.${a.kind}`),
              },
              {
                key: "members",
                header: t("campaigns.audiences.members"),
                numeric: true,
                cell: (a) =>
                  a.members === null ? t("campaigns.audiences.live") : fmt.number(a.members),
              },
              {
                key: "by",
                header: t("campaigns.audiences.createdBy"),
                cell: (a) => a.createdBy?.name ?? "—",
              },
              {
                key: "actions",
                header: t("campaigns.detail.actions"),
                cell: (a) => (
                  <div className="flex flex-col items-start gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setChecking(checking === a.id ? null : a.id)}
                    >
                      {checking === a.id
                        ? t("campaigns.audiences.close")
                        : t("campaigns.audiences.check")}
                    </Button>
                    {a.kind === "LIST" && can("audiences.manage") && mine(a) && (
                      <UploadList audience={a} />
                    )}
                    {can("audiences.manage") && mine(a) && (
                      <ConfirmButton
                        size="sm"
                        variant="ghost"
                        question={t("campaigns.audiences.archiveConfirm")}
                        onConfirm={async () => {
                          await run(
                            () => api.delete(`/audiences/${a.id}`),
                            t("campaigns.audiences.archived"),
                            [AUDIENCES_KEY],
                          );
                        }}
                      >
                        {t("campaigns.audiences.archive")}
                      </ConfirmButton>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      {checking && (
        <div className="flex flex-col gap-3">
          <Select
            label={t("campaigns.edit.purpose")}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value as "MARKETING" | "SERVICE")}
            options={(["MARKETING", "SERVICE"] as const).map((p) => ({
              value: p,
              label: ct("purpose", p),
            }))}
          />
          <EligibilityCard
            key={`${checking}:${purpose}`}
            audienceId={checking}
            channels={[...CAMPAIGN_CHANNELS]}
            purpose={purpose}
          />
        </div>
      )}
    </div>
  );
}
