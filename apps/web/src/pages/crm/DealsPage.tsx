import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { DealDto, Paged, SavedViewDto } from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
} from "../../components/ui/index.ts";
import { ContactPicker } from "../../crm/ContactPicker.tsx";
import { rupeesToPaise, useFmt, useStageName } from "../../crm/format.ts";
import {
  Badge,
  Disclosure,
  type Stage,
  Tabs,
  TextLink,
  useMemberOptions,
  useProjects,
  useRun,
  useStages,
} from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

interface Filters {
  stageId: string;
  ownerUserId: string;
  projectId: string;
  tag: string;
  q: string;
}
const EMPTY: Filters = { stageId: "", ownerUserId: "", projectId: "", tag: "", q: "" };

function NewDealForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [contact, setContact] = useState<{ id: string; name: string } | null>(null);
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [close, setClose] = useState("");
  const action = useAction(async () => {
    if (!contact) throw new Error(t("crm.deals.pickContact"));
    const deal = await api.post<DealDto>("/crm/deals", {
      title: title || contact.name,
      contactIds: [contact.id],
      valueMinor: rupeesToPaise(value),
      expectedCloseDate: close || null,
    });
    void navigate(`/deals/${deal.id}`);
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-2">
          <Alert tone="error">{contact ? action.error : t("crm.deals.pickContact")}</Alert>
        </div>
      )}
      <div className="md:col-span-2">
        <ContactPicker value={contact} onChange={setContact} label={t("crm.deals.mainBuyer")} />
      </div>
      <Input
        label={t("crm.deals.dealTitle")}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Input
        label={t("crm.deals.value")}
        hint={t("crm.common.rupeesHint")}
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Input
        label={t("crm.deals.expectedClose")}
        type="date"
        value={close}
        onChange={(e) => setClose(e.target.value)}
      />
      <div className="md:col-span-2">
        <Button type="submit" loading={action.busy}>
          {t("crm.deals.create")}
        </Button>
      </div>
    </form>
  );
}

function DealCard({ deal, stages }: { deal: DealDto; stages: Stage[] }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const stageName = useStageName();
  const run = useRun();
  const { can } = useSession();
  return (
    <li className="rounded-md border border-slate-200 bg-white p-3 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <TextLink to={`/deals/${deal.id}`}>{deal.title}</TextLink>
      <p className="text-xs text-slate-600 dark:text-slate-400">
        {fmt.words(deal.valueMinor)}
        {deal.unitLabel ? ` · ${deal.unitLabel}` : ""}
      </p>
      <p className="text-xs text-slate-500">{deal.ownerName ?? t("crm.common.nobody")}</p>
      {can("crm.deals.edit") && deal.stageType === "OPEN" && (
        <label className="mt-2 flex flex-col gap-1 text-xs">
          <span className="sr-only">{t("crm.deals.moveTo", { title: deal.title })}</span>
          <select
            value={deal.stageId}
            onChange={(e) => {
              const target = stages.find((s) => s.id === e.target.value);
              if (target?.type === "LOST") {
                // Lost needs a reason: handled on the deal page.
                return;
              }
              void run(
                () => api.patch(`/crm/deals/${deal.id}`, { stageId: e.target.value }),
                t("crm.deals.moved"),
                [["crm", "deals"]],
              );
            }}
            className="h-8 rounded-md border border-slate-300 bg-white px-1 dark:border-slate-700 dark:bg-slate-900"
          >
            {stages
              .filter((s) => s.isActive && s.type !== "LOST")
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {stageName(s)}
                </option>
              ))}
          </select>
        </label>
      )}
    </li>
  );
}

function Board({ deals, stages }: { deals: DealDto[]; stages: Stage[] }) {
  const { t } = useTranslation();
  const stageName = useStageName();
  const active = stages.filter((s) => s.isActive);
  return (
    <div
      className="flex gap-3 overflow-x-auto pb-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      data-testid="kanban"
      tabIndex={0}
      role="region"
      aria-label={t("crm.deals.title")}
    >
      {active.map((s) => {
        const inStage = deals.filter((d) => d.stageId === s.id);
        return (
          <section
            key={s.id}
            aria-label={stageName(s)}
            className="flex w-64 shrink-0 flex-col gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800/50"
          >
            <h2 className="flex items-center justify-between px-1 text-sm font-semibold">
              {stageName(s)}
              <span className="text-xs font-normal text-slate-500">{inStage.length}</span>
            </h2>
            <ul className="flex flex-col gap-2">
              {inStage.map((d) => (
                <DealCard key={d.id} deal={d} stages={stages} />
              ))}
              {inStage.length === 0 && (
                <li className="px-1 text-xs text-slate-600 dark:text-slate-300">
                  {t("crm.deals.noneInStage")}
                </li>
              )}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function ListView({ deals, stages }: { deals: DealDto[]; stages: Stage[] }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const stageName = useStageName();
  const run = useRun();
  const { can } = useSession();
  const owners = useMemberOptions();
  const [selected, setSelected] = useState<string[]>([]);
  const [action, setAction] = useState<"MOVE_STAGE" | "ASSIGN" | "ADD_TAG">("MOVE_STAGE");
  const [stageId, setStageId] = useState("");
  const [owner, setOwner] = useState("");
  const [tag, setTag] = useState("");
  const [reason, setReason] = useState("");
  const all = selected.length === deals.length && deals.length > 0;
  const bulk = () =>
    run(
      () =>
        api.post("/crm/deals/bulk", {
          dealIds: selected,
          action,
          ...(action === "MOVE_STAGE" ? { stageId: stageId || stages[0]?.id } : {}),
          ...(action === "ASSIGN" ? { ownerUserId: owner || owners[0]?.value, reason } : {}),
          ...(action === "ADD_TAG" ? { tag } : {}),
        }),
      t("crm.deals.bulkDone"),
      [["crm", "deals"]],
    ).then((ok) => ok && setSelected([]));
  const canBulk = can("crm.deals.edit");
  return (
    <div className="flex flex-col gap-3">
      {canBulk && selected.length > 0 && (
        <form
          className="flex flex-wrap items-end gap-3 rounded-md border border-slate-200 p-3 dark:border-slate-700"
          aria-label={t("crm.deals.bulk")}
          onSubmit={(e) => {
            e.preventDefault();
            void bulk();
          }}
        >
          <span className="text-sm font-medium">
            {t("crm.deals.selected", { count: selected.length })}
          </span>
          <Select
            label={t("crm.deals.bulkAction")}
            value={action}
            onChange={(e) => setAction(e.target.value as typeof action)}
            options={[
              { value: "MOVE_STAGE", label: t("crm.deals.bulkMove") },
              ...(can("crm.assign") ? [{ value: "ASSIGN", label: t("crm.deals.bulkAssign") }] : []),
              { value: "ADD_TAG", label: t("crm.deals.bulkTag") },
            ]}
          />
          {action === "MOVE_STAGE" && (
            <Select
              label={t("crm.deals.stage")}
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              options={stages
                .filter((s) => s.isActive && s.type !== "LOST")
                .map((s) => ({ value: s.id, label: stageName(s) }))}
            />
          )}
          {action === "ASSIGN" && (
            <>
              <Select
                label={t("crm.assign.to")}
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                options={owners}
              />
              <Input
                label={t("crm.assign.reason")}
                required
                minLength={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </>
          )}
          {action === "ADD_TAG" && (
            <Input
              label={t("crm.deals.tag")}
              required
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
          )}
          <Button type="submit" size="sm">
            {t("crm.deals.apply")}
          </Button>
        </form>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("crm.deals.title")}</caption>
          <thead>
            <tr className="border-b border-slate-200 text-left dark:border-slate-800">
              {canBulk && (
                <th scope="col" className="py-2 pr-2">
                  <input
                    type="checkbox"
                    aria-label={t("crm.deals.selectAll")}
                    checked={all}
                    onChange={(e) => setSelected(e.target.checked ? deals.map((d) => d.id) : [])}
                  />
                </th>
              )}
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("crm.deals.dealTitle")}
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("crm.deals.stage")}
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("crm.deals.value")}
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("crm.deals.unit")}
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("crm.contacts.owner")}
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("crm.deals.expectedClose")}
              </th>
            </tr>
          </thead>
          <tbody>
            {deals.length === 0 && (
              <tr>
                <td colSpan={7} className="py-6 text-center text-slate-500">
                  {t("crm.deals.empty")}
                </td>
              </tr>
            )}
            {deals.map((d) => {
              const stage = stages.find((s) => s.id === d.stageId);
              return (
                <tr key={d.id} className="border-b border-slate-100 dark:border-slate-800">
                  {canBulk && (
                    <td className="py-2 pr-2">
                      <input
                        type="checkbox"
                        aria-label={t("crm.deals.select", { title: d.title })}
                        checked={selected.includes(d.id)}
                        onChange={(e) =>
                          setSelected((cur) =>
                            e.target.checked ? [...cur, d.id] : cur.filter((x) => x !== d.id),
                          )
                        }
                      />
                    </td>
                  )}
                  <td className="py-2 pr-4">
                    <TextLink to={`/deals/${d.id}`}>{d.title}</TextLink>
                    {d.tags.length > 0 && (
                      <span className="ml-2 inline-flex gap-1">
                        {d.tags.map((tg) => (
                          <Badge key={tg}>{tg}</Badge>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-4">{stage ? stageName(stage) : "—"}</td>
                  <td className="py-2 pr-4 tabular-nums">{fmt.words(d.valueMinor)}</td>
                  <td className="py-2 pr-4">{d.unitLabel ?? "—"}</td>
                  <td className="py-2 pr-4">{d.ownerName ?? "—"}</td>
                  <td className="py-2 pr-4">{fmt.date(d.expectedCloseDate)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DealsPage() {
  const { t } = useTranslation();
  const stageName = useStageName();
  const { can } = useSession();
  const run = useRun();
  const stages = useStages();
  const projects = useProjects();
  const owners = useMemberOptions(t("crm.common.anyone"));
  const [view, setView] = useState<"BOARD" | "LIST">("BOARD");
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [viewName, setViewName] = useState("");
  const params = new URLSearchParams({ limit: "500" });
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  const deals = useQuery({
    queryKey: ["crm", "deals", params.toString()],
    queryFn: () => api.get<Paged<DealDto>>(`/crm/deals?${params}`),
  });
  const views = useQuery({
    queryKey: ["crm", "saved-views", "DEALS"],
    queryFn: () => api.get<SavedViewDto[]>("/crm/saved-views?entity=DEALS"),
  });
  const set = (k: keyof Filters) => (e: { target: { value: string } }) =>
    setDraft((f) => ({ ...f, [k]: e.target.value }));
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6">
      <PageHeader title={t("crm.deals.title")} intro={t("crm.deals.intro")} />
      {can("crm.deals.edit") && (
        <Card>
          <Disclosure label={t("crm.deals.new")}>{() => <NewDealForm />}</Disclosure>
        </Card>
      )}
      <Card>
        <form
          className="grid grid-cols-1 items-end gap-3 md:grid-cols-3 lg:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault();
            setFilters(draft);
          }}
        >
          <Input label={t("crm.contacts.search")} value={draft.q} onChange={set("q")} />
          <Select
            label={t("crm.deals.stage")}
            value={draft.stageId}
            onChange={set("stageId")}
            options={[
              { value: "", label: t("crm.common.all") },
              ...(stages.data ?? []).map((s) => ({ value: s.id, label: stageName(s) })),
            ]}
          />
          {can("crm.records.view_all") && (
            <Select
              label={t("crm.contacts.owner")}
              value={draft.ownerUserId}
              onChange={set("ownerUserId")}
              options={owners}
            />
          )}
          <Select
            label={t("crm.deals.project")}
            value={draft.projectId}
            onChange={set("projectId")}
            options={[
              { value: "", label: t("crm.common.all") },
              ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          <Input label={t("crm.deals.tag")} value={draft.tag} onChange={set("tag")} />
          <div className="flex gap-2">
            <Button type="submit" variant="secondary">
              {t("crm.common.filter")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDraft(EMPTY);
                setFilters(EMPTY);
              }}
            >
              {t("crm.common.clear")}
            </Button>
          </div>
        </form>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          {(views.data ?? []).map((v) => (
            <span key={v.id} className="inline-flex items-center gap-1">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const f = { ...EMPTY, ...(v.filters as Partial<Filters>) };
                  setDraft(f);
                  setFilters(f);
                }}
              >
                {v.name}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={t("crm.deals.deleteView", { name: v.name })}
                onClick={() =>
                  void run(
                    () => api.delete(`/crm/saved-views/${v.id}`),
                    t("crm.deals.viewDeleted"),
                    [["crm", "saved-views"]],
                  )
                }
              >
                ×
              </Button>
            </span>
          ))}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () => api.post("/crm/saved-views", { entity: "DEALS", name: viewName, filters }),
                t("crm.deals.viewSaved"),
                [["crm", "saved-views"]],
              ).then((ok) => ok && setViewName(""));
            }}
          >
            <Input
              label={t("crm.deals.viewName")}
              required
              value={viewName}
              onChange={(e) => setViewName(e.target.value)}
            />
            <Button type="submit" size="sm" variant="secondary">
              {t("crm.deals.saveView")}
            </Button>
          </form>
        </div>
      </Card>
      <Tabs<"BOARD" | "LIST">
        label={t("crm.deals.viewAs")}
        value={view}
        onChange={setView}
        tabs={[
          { key: "BOARD", label: t("crm.deals.board") },
          { key: "LIST", label: t("crm.deals.list") },
        ]}
      />
      {deals.isPending || stages.isPending ? (
        <Spinner />
      ) : deals.isError ? (
        <ErrorState error={deals.error} onRetry={() => void deals.refetch()} />
      ) : stages.isError ? (
        <ErrorState error={stages.error} />
      ) : view === "BOARD" ? (
        <Board deals={deals.data.items} stages={stages.data} />
      ) : (
        <ListView deals={deals.data.items} stages={stages.data} />
      )}
    </div>
  );
}
