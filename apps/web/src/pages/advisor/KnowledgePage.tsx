import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  KNOWLEDGE_KINDS,
  type KnowledgeSourceView,
  type knowledgeSearchResultSchema,
  LOCALE_CODES,
} from "@eigen/shared";
import type { z } from "zod";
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
import { ADVISOR_KEY } from "../../advisor/common.tsx";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Disclosure, TextArea, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { localeName } from "../../notify/common.tsx";

const KEY = [...ADVISOR_KEY, "knowledge"] as const;
const localeOptions = LOCALE_CODES.map((c) => ({ value: c, label: localeName(c) }));

function FaqForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const run = useRun();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [locale, setLocale] = useState("en");
  const [shareable, setShareable] = useState(true);
  return (
    <form
      className="flex max-w-2xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            api.post("/advisor/knowledge/faqs", { question, answer, locale, shareable, tags: [] }),
          t("advisor.knowledge.faqAdded"),
          [KEY],
        ).then((ok) => {
          if (!ok) return;
          setQuestion("");
          setAnswer("");
          onDone();
        });
      }}
    >
      <Input
        label={t("advisor.knowledge.question")}
        required
        minLength={3}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <TextArea
        label={t("advisor.knowledge.answer")}
        required
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
      />
      <Select
        label={t("advisor.knowledge.language")}
        value={locale}
        onChange={(e) => setLocale(e.target.value)}
        options={localeOptions}
      />
      <Checkbox
        label={t("advisor.knowledge.shareable")}
        checked={shareable}
        onChange={(e) => setShareable(e.target.checked)}
      />
      <div>
        <Button type="submit">{t("advisor.knowledge.addFaq")}</Button>
      </div>
    </form>
  );
}

function FileForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const run = useRun();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [locale, setLocale] = useState("en");
  const [shareable, setShareable] = useState(true);
  return (
    <form
      className="flex max-w-2xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!file) return;
        const form = new FormData();
        form.append("title", title);
        form.append("locale", locale);
        form.append("shareable", String(shareable));
        form.append("file", file, file.name);
        void run(
          () => api.upload("/advisor/knowledge/files", form),
          t("advisor.knowledge.fileAdded"),
          [KEY],
        ).then((ok) => ok && onDone());
      }}
    >
      <Input
        label={t("advisor.knowledge.file")}
        hint={t("advisor.knowledge.fileHint")}
        type="file"
        required
        accept="application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <Input
        label={t("advisor.knowledge.title")}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Select
        label={t("advisor.knowledge.language")}
        value={locale}
        onChange={(e) => setLocale(e.target.value)}
        options={localeOptions}
      />
      <Checkbox
        label={t("advisor.knowledge.shareable")}
        checked={shareable}
        onChange={(e) => setShareable(e.target.checked)}
      />
      <div>
        <Button type="submit">{t("advisor.knowledge.upload")}</Button>
      </div>
    </form>
  );
}

function SearchTry() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<z.infer<typeof knowledgeSearchResultSchema> | null>(null);
  const search = useAction(async () => {
    setResult(await api.post("/advisor/knowledge/search", { query }));
  });
  return (
    <Card title={t("advisor.knowledge.tryTitle")}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search.run();
        }}
      >
        <Input
          label={t("advisor.knowledge.tryQuery")}
          required
          minLength={2}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" variant="secondary" loading={search.busy}>
          {t("advisor.knowledge.trySearch")}
        </Button>
      </form>
      {search.error && <Alert tone="error">{search.error}</Alert>}
      {result && (
        <ol className="mt-3 flex flex-col gap-2 text-sm" data-testid="knowledge-results">
          {result.passages.length === 0 && (
            <li className="text-slate-500">{t("advisor.knowledge.noResults")}</li>
          )}
          {result.passages.map((p, i) => (
            <li
              key={`${p.sourceId}-${i}`}
              className="rounded border border-slate-200 p-2 dark:border-slate-800"
            >
              <p className="font-medium">
                {p.title}
                {p.page ? ` · ${t("advisor.knowledge.page", { page: p.page })}` : ""}
              </p>
              <p className="text-slate-600 dark:text-slate-400">{p.content.slice(0, 300)}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/** What the advisor may quote: approved FAQs, reference files and automatic project facts. */
export function KnowledgePage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const run = useRun();
  const [kind, setKind] = useState("");
  const q = useQuery({
    queryKey: [...KEY, kind],
    queryFn: () =>
      api.get<{ items: KnowledgeSourceView[] }>(`/advisor/knowledge${kind ? `?kind=${kind}` : ""}`),
    refetchInterval: (query) =>
      query.state.data?.items.some((s) => s.status === "PENDING") ? 5_000 : false,
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("advisor.knowledge.pageTitle")}
        intro={t("advisor.knowledge.intro")}
        actions={
          <Button
            variant="secondary"
            onClick={() =>
              void run(
                () => api.post("/advisor/knowledge/projects/refresh"),
                t("advisor.knowledge.refreshed"),
                [KEY],
              )
            }
          >
            {t("advisor.knowledge.refreshProjects")}
          </Button>
        }
      />
      <Card title={t("advisor.knowledge.add")}>
        <div className="flex flex-col gap-4">
          <Disclosure label={t("advisor.knowledge.addFaq")}>
            {(close) => <FaqForm onDone={close} />}
          </Disclosure>
          <Disclosure label={t("advisor.knowledge.addFile")}>
            {(close) => <FileForm onDone={close} />}
          </Disclosure>
        </div>
      </Card>
      <Card title={t("advisor.knowledge.sources")}>
        <div className="mb-3">
          <Select
            label={t("advisor.knowledge.kind")}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            options={enumOptions("knowledgeKind", KNOWLEDGE_KINDS, t("advisor.sessions.any"))}
          />
        </div>
        {q.isPending ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <Table
            caption={t("advisor.knowledge.sources")}
            captionHidden
            rows={q.data.items}
            rowKey={(s) => s.id}
            empty={t("advisor.knowledge.empty")}
            columns={[
              {
                key: "title",
                header: t("advisor.knowledge.title"),
                cell: (s) => (
                  <span className="flex flex-col">
                    <span className="font-medium">{s.title}</span>
                    {s.answer && (
                      <span className="text-xs text-slate-500">{s.answer.slice(0, 120)}</span>
                    )}
                    {s.error && <span className="text-xs text-red-700">{s.error}</span>}
                  </span>
                ),
              },
              {
                key: "kind",
                header: t("advisor.knowledge.kind"),
                cell: (s) => enumT("knowledgeKind", s.kind),
              },
              {
                key: "lang",
                header: t("advisor.knowledge.language"),
                cell: (s) => localeName(s.locale),
              },
              {
                key: "status",
                header: t("advisor.knowledge.status"),
                cell: (s) => (
                  <Badge
                    tone={
                      s.status === "INDEXED" ? "green" : s.status === "FAILED" ? "red" : "amber"
                    }
                  >
                    {enumT("knowledgeStatus", s.status)}
                  </Badge>
                ),
              },
              {
                key: "share",
                header: t("advisor.knowledge.shareableShort"),
                cell: (s) => (
                  <Checkbox
                    label={<span className="sr-only">{t("advisor.knowledge.shareable")}</span>}
                    checked={s.shareable}
                    onChange={(e) =>
                      void run(
                        () =>
                          api.patch(`/advisor/knowledge/${s.id}`, { shareable: e.target.checked }),
                        t("common.saved"),
                        [KEY],
                      )
                    }
                  />
                ),
              },
              {
                key: "chunks",
                header: t("advisor.knowledge.chunks"),
                numeric: true,
                cell: (s) => fmt.number(s.chunks),
              },
              {
                key: "actions",
                header: <span className="sr-only">{t("advisor.knowledge.actions")}</span>,
                cell: (s) => (
                  <span className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void run(
                          () => api.post(`/advisor/knowledge/${s.id}/reindex`),
                          t("advisor.knowledge.reindexed"),
                          [KEY],
                        )
                      }
                    >
                      {t("advisor.knowledge.reindex")}
                    </Button>
                    {s.kind !== "PROJECT" && (
                      <ConfirmButton
                        size="sm"
                        variant="ghost"
                        question={t("advisor.knowledge.confirmDelete")}
                        onConfirm={async () => {
                          await run(
                            () => api.delete(`/advisor/knowledge/${s.id}`),
                            t("advisor.knowledge.deleted"),
                            [KEY],
                          );
                        }}
                      >
                        {t("advisor.knowledge.delete")}
                      </ConfirmButton>
                    )}
                  </span>
                ),
              },
            ]}
          />
        )}
      </Card>
      <SearchTry />
    </div>
  );
}
