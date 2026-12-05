import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  DUPLICATE_MODES,
  type ImportJobDto,
  type ImportPreviewDto,
  IMPORT_KINDS,
  type ImportKind,
  type SearchResultDto,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, TextLink, useProjects } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction, useDynamicT } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

function JobProgress({ jobId }: { jobId: string }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const job = useQuery({
    queryKey: ["crm", "import", jobId],
    queryFn: () => api.get<ImportJobDto>(`/crm/imports/${jobId}`),
    refetchInterval: (q) =>
      q.state.data && (q.state.data.status === "QUEUED" || q.state.data.status === "RUNNING")
        ? 1500
        : false,
  });
  if (!job.data) return <Spinner />;
  const j = job.data;
  return (
    <div className="flex flex-col gap-2" role="status" data-testid="import-progress">
      <p className="text-sm">
        <Badge tone={j.status === "DONE" ? "green" : j.status === "FAILED" ? "red" : "blue"}>
          {enumT("importStatus", j.status)}
        </Badge>{" "}
        {t("crm.import.progress", { done: j.processedRows, total: j.totalRows })}
      </p>
      <progress className="w-full" max={Math.max(1, j.totalRows)} value={j.processedRows} />
      <p className="text-sm">
        {t("crm.import.counts", {
          created: j.createdCount,
          updated: j.updatedCount,
          skipped: j.skippedCount,
          failed: j.failedCount,
        })}
      </p>
      {j.failedCount > 0 && (
        <a
          href={`/api/v1/crm/imports/${j.id}/errors.csv`}
          className="text-sm font-medium text-brand-700 underline dark:text-brand-100"
        >
          {t("crm.import.downloadErrors")}
        </a>
      )}
    </div>
  );
}

function ImportWizard() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const enumOptions = useEnumOptions();
  const projects = useProjects();
  const [params] = useSearchParams();
  const [kind, setKind] = useState<ImportKind>((params.get("kind") as ImportKind) || "CONTACTS");
  const [chosenProject, setProjectId] = useState(params.get("projectId") ?? "");
  const projectId = chosenProject || projects.data?.[0]?.id || "";
  // Opened from a campaign list audience: imported and matched contacts join that list.
  const audienceId = params.get("audienceId");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreviewDto | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState("SKIP");
  const [evidence, setEvidence] = useState("");
  const [checked, setChecked] = useState<ImportJobDto | null>(null);
  const [queuedId, setQueuedId] = useState<string | null>(null);
  const upload = useAction(async () => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    const qs = new URLSearchParams({ kind });
    if (kind === "UNITS") qs.set("projectId", projectId);
    else if (audienceId) qs.set("audienceId", audienceId);
    const p = await api.upload<ImportPreviewDto>(`/crm/imports?${qs}`, form);
    setPreview(p);
    setMapping(p.suggestedMapping);
    setChecked(null);
    setQueuedId(null);
  });
  const confirm = useAction(async (dryRun: boolean) => {
    if (!preview) return;
    const job = await api.post<ImportJobDto>(`/crm/imports/${preview.job.id}/confirm`, {
      mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)),
      duplicateMode: mode,
      consentEvidence: evidence || null,
      dryRun,
    });
    if (dryRun) setChecked(job);
    else setQueuedId(job.id);
  });
  if (queuedId) {
    return (
      <div className="flex flex-col gap-3">
        <Alert tone="success">{t("crm.import.queued")}</Alert>
        <JobProgress jobId={queuedId} />
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setPreview(null);
              setQueuedId(null);
              setFile(null);
            }}
          >
            {t("crm.import.another")}
          </Button>
        </div>
      </div>
    );
  }
  if (!preview) {
    return (
      <form
        className="grid grid-cols-1 items-end gap-3 md:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          void upload.run();
        }}
      >
        <p className="text-sm text-slate-600 md:col-span-4 dark:text-slate-400">
          {t("crm.import.intro")}
        </p>
        {audienceId && kind !== "UNITS" && (
          <div className="md:col-span-4">
            <Alert tone="info">{t("crm.import.intoAudience")}</Alert>
          </div>
        )}
        {upload.error && (
          <div className="md:col-span-4">
            <Alert tone="error">{upload.error}</Alert>
          </div>
        )}
        <Select
          label={t("crm.import.kind")}
          value={kind}
          onChange={(e) => setKind(e.target.value as ImportKind)}
          options={enumOptions("importKind", IMPORT_KINDS)}
        />
        {kind === "UNITS" && (
          <Select
            label={t("crm.visits.project")}
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        <Input
          label={t("crm.import.file")}
          hint={t("crm.import.fileHint")}
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <div>
          <Button
            type="submit"
            loading={upload.busy}
            disabled={!file || (kind === "UNITS" && !projectId)}
          >
            {t("crm.import.upload")}
          </Button>
        </div>
      </form>
    );
  }
  const used = new Set(Object.values(mapping).filter(Boolean));
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        {t("crm.import.fileSummary", { name: preview.job.fileName, rows: preview.job.totalRows })}
      </p>
      <div className="overflow-x-auto">
        <table className="text-xs" data-testid="import-sample">
          <caption className="sr-only">{t("crm.import.sample")}</caption>
          <thead>
            <tr>
              {preview.headers.map((h) => (
                <th key={h} scope="col" className="border-b px-2 py-1 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.sampleRows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className="border-b border-slate-100 px-2 py-1 dark:border-slate-800">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <fieldset className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <legend className="mb-2 text-sm font-medium">{t("crm.import.mapping")}</legend>
        {preview.fields.map((f) => (
          <Select
            key={f.field}
            label={`${dt(`crm.importFields.${f.field}`, f.field)}${f.required ? " *" : ""}`}
            value={mapping[f.field] ?? ""}
            onChange={(e) => setMapping((m) => ({ ...m, [f.field]: e.target.value }))}
            options={[
              { value: "", label: t("crm.import.notInFile") },
              ...preview.headers
                .filter((h) => h === mapping[f.field] || !used.has(h))
                .map((h) => ({ value: h, label: h })),
            ]}
          />
        ))}
      </fieldset>
      {kind !== "UNITS" && (
        <Select
          label={t("crm.import.duplicates")}
          hint={t(`crm.import.modeHint.${mode as "SKIP"}`)}
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          options={enumOptions("duplicateMode", DUPLICATE_MODES)}
        />
      )}
      {mapping.consent && (
        <Input
          label={t("crm.import.consentEvidence")}
          hint={t("crm.import.consentHint")}
          required
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
        />
      )}
      {confirm.error && <Alert tone="error">{confirm.error}</Alert>}
      {checked && (
        <Alert tone={checked.failedCount ? "warning" : "success"}>
          {t("crm.import.checkResult", {
            ok: checked.totalRows - checked.failedCount,
            failed: checked.failedCount,
          })}
          {checked.failedCount > 0 && (
            <>
              {" "}
              <a
                href={`/api/v1/crm/imports/${checked.id}/errors.csv`}
                className="font-medium underline"
              >
                {t("crm.import.downloadErrors")}
              </a>
            </>
          )}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" loading={confirm.busy} onClick={() => void confirm.run(true)}>
          {t("crm.import.check")}
        </Button>
        <Button loading={confirm.busy} onClick={() => void confirm.run(false)}>
          {t("crm.import.confirm")}
        </Button>
        <Button variant="ghost" onClick={() => setPreview(null)}>
          {t("common.cancel")}
        </Button>
      </div>
      <p className="text-xs text-slate-500">{t("crm.import.nothingSaved")}</p>
    </div>
  );
}

function RecentImports() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const jobs = useQuery({
    queryKey: ["crm", "imports"],
    queryFn: () => api.get<ImportJobDto[]>("/crm/imports"),
  });
  if (!jobs.data) return null;
  return (
    <Table
      caption={t("crm.import.recent")}
      captionHidden
      rows={jobs.data}
      rowKey={(j) => j.id}
      empty={t("crm.import.none")}
      columns={[
        { key: "file", header: t("crm.import.file"), cell: (j) => j.fileName },
        { key: "kind", header: t("crm.import.kind"), cell: (j) => enumT("importKind", j.kind) },
        {
          key: "status",
          header: t("crm.bookings.status"),
          cell: (j) => enumT("importStatus", j.status),
        },
        {
          key: "counts",
          header: t("crm.import.result"),
          cell: (j) =>
            t("crm.import.counts", {
              created: j.createdCount,
              updated: j.updatedCount,
              skipped: j.skippedCount,
              failed: j.failedCount,
            }),
        },
        { key: "when", header: t("crm.common.created"), cell: (j) => fmt.dateTime(j.createdAt) },
      ]}
    />
  );
}

function SearchBox() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const results = useQuery({
    queryKey: ["crm", "search", search],
    queryFn: () => api.get<SearchResultDto>(`/crm/search?q=${encodeURIComponent(search)}`),
    enabled: search.length >= 2,
  });
  const r = results.data;
  const none = r && !r.contacts.length && !r.deals.length && !r.units.length && !r.listings.length;
  return (
    <div className="flex flex-col gap-3">
      <form
        role="search"
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q.trim());
        }}
      >
        <Input
          label={t("crm.search.label")}
          placeholder={t("crm.search.hint")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button type="submit" variant="secondary">
          {t("crm.common.searchButton")}
        </Button>
      </form>
      {results.isError && <ErrorState error={results.error} />}
      {none && <p className="text-sm text-slate-500">{t("crm.search.none")}</p>}
      {r && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="search-results">
          {r.contacts.length > 0 && (
            <section aria-label={t("crm.contacts.title")}>
              <h3 className="font-medium">{t("crm.contacts.title")}</h3>
              <ul className="text-sm">
                {r.contacts.map((c) => (
                  <li key={c.id}>
                    <TextLink to={`/contacts/${c.id}`}>{c.name}</TextLink> {c.primaryPhone ?? ""}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.deals.length > 0 && (
            <section aria-label={t("crm.deals.title")}>
              <h3 className="font-medium">{t("crm.deals.title")}</h3>
              <ul className="text-sm">
                {r.deals.map((d) => (
                  <li key={d.id}>
                    <TextLink to={`/deals/${d.id}`}>{d.title}</TextLink>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.units.length > 0 && (
            <section aria-label={t("crm.units.title")}>
              <h3 className="font-medium">{t("crm.units.title")}</h3>
              <ul className="text-sm">
                {r.units.map((u) => (
                  <li key={u.id}>
                    <TextLink to={`/units/${u.id}`}>{u.label}</TextLink>{" "}
                    {enumT("unitStatus", u.status)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.listings.length > 0 && (
            <section aria-label={t("crm.listings.title")}>
              <h3 className="font-medium">{t("crm.listings.title")}</h3>
              <ul className="text-sm">
                {r.listings.map((l) => (
                  <li key={l.id}>
                    <TextLink to={`/listings?open=${l.id}`}>{l.title}</TextLink> {l.city}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export function SearchPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader title={t("crm.search.title")} intro={t("crm.search.intro")} />
      <Card>
        <SearchBox />
      </Card>
    </div>
  );
}

export function DataPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader title={t("crm.data.title")} intro={t("crm.data.intro")} />
      {can("crm.import") && (
        <Card title={t("crm.import.title")}>
          <ImportWizard />
        </Card>
      )}
      {can("crm.import") && (
        <Card title={t("crm.import.recent")}>
          <RecentImports />
        </Card>
      )}
      {can("crm.export") && (
        <Card title={t("crm.export.title")}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
            {can("crm.export.full") ? t("crm.export.full") : t("crm.export.masked")}
          </p>
          <div className="flex flex-wrap gap-3">
            {(["CONTACTS", "ENQUIRIES", "DEALS"] as const).map((e) => (
              <a
                key={e}
                href={`/api/v1/crm/export?entity=${e}`}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-600 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                {t(`crm.export.${e}`)}
              </a>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
