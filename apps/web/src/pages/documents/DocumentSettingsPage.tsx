import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DEADLINE_KINDS, DOCUMENT_TYPES } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { useFmt } from "../../crm/format.ts";
import { Badge, useRun } from "../../crm/ui.tsx";
import { useDocT } from "../../documents/common.tsx";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";

interface Settings {
  monthlyPageAllowance: number;
  pagesUsedThisMonth: number;
  dealRetentionYears: number;
  idRetentionDays: number;
  keepOriginals: boolean;
  keepOriginalsReason: string | null;
  buyerShareableTypes: string[];
  reminderDays: number[];
  escalateAfterDays: number;
  mutedKinds: string[];
  requireRegisteredAgreement: boolean;
}

interface LegalRule {
  id: string;
  code: string;
  version: number;
  name: Record<string, string>;
  explanation: Record<string, string>;
  law: string;
  section: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceUrl: string;
  reviewedByLawyer: boolean;
}

const KEY = ["documents", "settings"];

function SettingsForm({ s }: { s: Settings }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const dt = useDocT();
  const run = useRun();
  const [form, setForm] = useState(s);
  const [days, setDays] = useState(s.reminderDays.join(", "));
  const edit = can("org.edit");
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const { pagesUsedThisMonth: _used, ...body } = form;
        void run(
          () =>
            api.patch("/documents/settings", {
              ...body,
              keepOriginalsReason: form.keepOriginals ? form.keepOriginalsReason : null,
              reminderDays: days
                .split(/[,\s]+/)
                .filter(Boolean)
                .map((d) => Number.parseInt(d, 10))
                .filter((d) => Number.isInteger(d)),
            }),
          t("documents.settings.saved"),
          [KEY],
        );
      }}
    >
      <fieldset disabled={!edit} className="flex flex-col gap-4">
        <Input
          label={t("documents.settings.allowance")}
          hint={t("documents.settings.allowanceHint")}
          type="number"
          min={0}
          value={form.monthlyPageAllowance}
          onChange={(e) => setForm({ ...form, monthlyPageAllowance: Number(e.target.value) })}
        />
        <Input
          label={t("documents.settings.dealRetention")}
          type="number"
          min={1}
          max={30}
          value={form.dealRetentionYears}
          onChange={(e) => setForm({ ...form, dealRetentionYears: Number(e.target.value) })}
        />
        <Input
          label={t("documents.settings.idRetention")}
          hint={t("documents.settings.idRetentionHint")}
          type="number"
          min={1}
          value={form.idRetentionDays}
          onChange={(e) => setForm({ ...form, idRetentionDays: Number(e.target.value) })}
        />
        <Checkbox
          label={t("documents.settings.keepOriginals")}
          checked={form.keepOriginals}
          onChange={(e) => setForm({ ...form, keepOriginals: e.target.checked })}
        />
        {form.keepOriginals && (
          <Input
            label={t("documents.settings.keepOriginalsReason")}
            minLength={10}
            required
            value={form.keepOriginalsReason ?? ""}
            onChange={(e) => setForm({ ...form, keepOriginalsReason: e.target.value })}
          />
        )}
        <Checkbox
          label={t("documents.settings.requireRegistered")}
          checked={form.requireRegisteredAgreement}
          onChange={(e) => setForm({ ...form, requireRegisteredAgreement: e.target.checked })}
        />
        <Input
          label={t("documents.settings.reminderDays")}
          hint={t("documents.settings.reminderDaysHint")}
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
        <Input
          label={t("documents.settings.escalate")}
          type="number"
          min={1}
          max={30}
          value={form.escalateAfterDays}
          onChange={(e) => setForm({ ...form, escalateAfterDays: Number(e.target.value) })}
        />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{t("documents.settings.muted")}</legend>
          {DEADLINE_KINDS.map((k) => (
            <Checkbox
              key={k}
              label={dt("deadlineKind", k)}
              checked={form.mutedKinds.includes(k)}
              onChange={() => setForm({ ...form, mutedKinds: toggle(form.mutedKinds, k) })}
            />
          ))}
        </fieldset>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{t("documents.settings.shareable")}</legend>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t("documents.settings.shareableHint")}
          </p>
          {DOCUMENT_TYPES.filter((d) => d !== "ID_DOCUMENT").map((k) => (
            <Checkbox
              key={k}
              label={dt("type", k)}
              checked={form.buyerShareableTypes.includes(k)}
              onChange={() =>
                setForm({ ...form, buyerShareableTypes: toggle(form.buyerShareableTypes, k) })
              }
            />
          ))}
        </fieldset>
      </fieldset>
      {edit && (
        <div>
          <Button type="submit">{t("documents.settings.save")}</Button>
        </div>
      )}
    </form>
  );
}

function LegalRules() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const locale = currentLocale();
  const rules = useQuery({
    queryKey: ["legal-rules"],
    queryFn: () => api.get<{ items: LegalRule[] }>("/legal-rules"),
  });
  if (rules.isPending) return <Spinner />;
  if (rules.isError) return <ErrorState error={rules.error} />;
  return (
    <div className="flex flex-col gap-3">
      <Alert tone="warning">{t("documents.legal.notice")}</Alert>
      <Table<LegalRule>
        caption={t("documents.legal.title")}
        captionHidden
        rowKey={(r) => r.id}
        rows={rules.data.items}
        empty={t("documents.legal.empty")}
        columns={[
          {
            key: "name",
            header: t("documents.legal.rule"),
            cell: (r) => (
              <span className="flex flex-col gap-1">
                <span className="font-medium">{r.name[locale] ?? r.name.en}</span>
                <span className="text-xs text-slate-600 dark:text-slate-400">
                  {r.explanation[locale] ?? r.explanation.en}
                </span>
              </span>
            ),
          },
          {
            key: "law",
            header: t("documents.legal.law"),
            cell: (r) => (
              <a
                className="text-brand-700 underline dark:text-brand-100"
                href={r.sourceUrl}
                target="_blank"
                rel="noreferrer noopener"
              >
                {`${r.law} ${r.section}`}
              </a>
            ),
          },
          {
            key: "version",
            header: t("documents.legal.version"),
            cell: (r) =>
              t("documents.legal.from", {
                version: r.version,
                from: fmt.date(r.effectiveFrom),
                to: r.effectiveTo ? fmt.date(r.effectiveTo) : "—",
              }),
          },
          {
            key: "reviewed",
            header: t("documents.legal.reviewed"),
            cell: (r) =>
              r.reviewedByLawyer ? (
                <Badge tone="green">{t("documents.legal.yes")}</Badge>
              ) : (
                <Badge tone="amber">{t("documents.legal.pending")}</Badge>
              ),
          },
        ]}
      />
    </div>
  );
}

export function DocumentSettingsPage() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const s = useQuery({ queryKey: KEY, queryFn: () => api.get<Settings>("/documents/settings") });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("documents.settings.title")} intro={t("documents.settings.intro")} />
      <Card title={t("documents.settings.usage")}>
        {s.data && (
          <p className="text-sm">
            {t("documents.settings.used", {
              used: fmt.number(s.data.pagesUsedThisMonth),
              allowance: fmt.number(s.data.monthlyPageAllowance),
            })}
          </p>
        )}
      </Card>
      <Card>
        {s.isPending ? (
          <Spinner />
        ) : s.isError ? (
          <ErrorState error={s.error} onRetry={() => void s.refetch()} />
        ) : (
          <SettingsForm key={JSON.stringify(s.data)} s={s.data} />
        )}
      </Card>
      <Card title={t("documents.legal.title")}>
        <LegalRules />
      </Card>
    </div>
  );
}
