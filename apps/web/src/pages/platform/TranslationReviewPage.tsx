import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LOCALE_CODES, type Locale } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  Spinner,
} from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";

interface ProgressRow {
  locale: string;
  total: number;
  approved: number;
  needsReview: number;
}

interface EntryRow {
  key: string;
  en: string;
  text: string;
  status: string;
}

export function TranslationReviewPage() {
  const { t } = useTranslation();
  const [locale, setLocale] = useState<Locale>("mr");
  const [edits, setEdits] = useState<Record<string, string>>({});

  const progress = useQuery({
    queryKey: ["platform-translations-progress"],
    queryFn: () => api.get<ProgressRow[]>("/platform/translations"),
  });
  const entries = useQuery({
    queryKey: ["platform-translations", locale],
    queryFn: () => api.get<EntryRow[]>(`/platform/translations/${locale}`),
  });

  const save = useAction(async (key: string, text: string) => {
    await api.put(`/platform/translations/${locale}`, { key, text, approve: true });
    await Promise.all([progress.refetch(), entries.refetch()]);
  });

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader
        title={t("platform.translations.title")}
        intro={t("platform.translations.intro")}
      />
      {progress.data && (
        <div className="grid gap-3 sm:grid-cols-5">
          {progress.data.map((p) => (
            <Card key={p.locale} title={p.locale.toUpperCase()}>
              <div className="text-lg font-semibold">
                {p.approved}/{p.total}
              </div>
              <div className="text-xs text-ink-muted">
                {t("platform.translations.needsReview", { count: p.needsReview })}
              </div>
            </Card>
          ))}
        </div>
      )}
      <div className="max-w-xs">
        <Select
          label={t("platform.translations.language")}
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          options={LOCALE_CODES.filter((c) => c !== "en").map((c) => ({
            value: c,
            label: c.toUpperCase(),
          }))}
        />
      </div>
      {save.error && <Alert tone="error">{save.error}</Alert>}
      {entries.isPending ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          {(entries.data ?? []).slice(0, 50).map((row) => {
            const val = edits[row.key] ?? row.text;
            return (
              <Card key={row.key} title={`${row.key} (${row.status})`}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0 break-words rounded bg-surface-200 p-2 text-sm">
                    {row.en}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <Input
                        label={locale.toUpperCase()}
                        value={val}
                        onChange={(e) =>
                          setEdits((prev) => ({ ...prev, [row.key]: e.target.value }))
                        }
                      />
                    </div>
                    <Button loading={save.busy} onClick={() => void save.run(row.key, val)}>
                      {t("platform.translations.approve")}
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
