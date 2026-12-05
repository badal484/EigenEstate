import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TASK_PRIORITIES, type TaskDto, todayIn } from "@eigen/shared";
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
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import { Badge, Disclosure, Tabs, TextLink, useMemberOptions, useRun } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

export function TasksList({
  tasks,
  invalidate,
}: {
  tasks: TaskDto[];
  invalidate: ReadonlyArray<readonly unknown[]>;
}) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const run = useRun();
  const { can } = useSession();
  const today = todayIn();
  if (!tasks.length) return <p className="text-sm text-slate-500">{t("crm.tasks.empty")}</p>;
  return (
    <ul
      className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800"
      data-testid="tasks"
    >
      {tasks.map((task) => (
        <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="flex flex-col">
            <span className={task.status === "DONE" ? "line-through" : "font-medium"}>
              {task.title}
            </span>
            <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {fmt.date(task.dueDate)}
              {task.status === "OPEN" && task.dueDate < today && (
                <Badge tone="red">{t("crm.tasks.overdue")}</Badge>
              )}
              <Badge tone={task.priority === "HIGH" ? "amber" : "slate"}>
                {enumT("priority", task.priority)}
              </Badge>
              {task.contactId && (
                <TextLink to={`/contacts/${task.contactId}`}>{t("crm.tasks.contact")}</TextLink>
              )}
              {task.dealId && (
                <TextLink to={`/deals/${task.dealId}`}>{t("crm.tasks.deal")}</TextLink>
              )}
            </span>
          </div>
          {task.status === "OPEN" && can("crm.contacts.edit") && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                void run(
                  () => api.post(`/crm/tasks/${task.id}/done`),
                  t("crm.tasks.doneToast"),
                  invalidate,
                )
              }
            >
              {t("crm.tasks.markDone")}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function NewTaskForm({
  target,
  onDone,
}: {
  target: { contactId?: string; dealId?: string };
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const { can } = useSession();
  const owners = useMemberOptions(t("crm.tasks.me"));
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState<string>(todayIn());
  const [priority, setPriority] = useState("MEDIUM");
  const [owner, setOwner] = useState("");
  const action = useAction(async () => {
    await api.post("/crm/tasks", {
      title,
      dueDate,
      priority,
      ...target,
      ...(owner ? { ownerUserId: owner } : {}),
    });
    setTitle("");
    onDone();
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && <Alert tone="error">{action.error}</Alert>}
      <Input
        label={t("crm.tasks.taskTitle")}
        required
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Input
        label={t("crm.tasks.due")}
        type="date"
        required
        value={dueDate}
        onChange={(e) => setDueDate(e.target.value)}
      />
      <Select
        label={t("crm.tasks.priority")}
        value={priority}
        onChange={(e) => setPriority(e.target.value)}
        options={enumOptions("priority", TASK_PRIORITIES)}
      />
      {can("crm.assign") && (
        <Select
          label={t("crm.tasks.owner")}
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          options={owners}
        />
      )}
      <div>
        <Button type="submit" size="sm" loading={action.busy}>
          {t("crm.tasks.add")}
        </Button>
      </div>
    </form>
  );
}

type Scope = "MY_TODAY" | "MY_OPEN" | "ALL_OPEN";

export function TasksPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const [scope, setScope] = useState<Scope>("MY_TODAY");
  const tasks = useQuery({
    queryKey: ["crm", "tasks", scope],
    queryFn: () => api.get<TaskDto[]>(`/crm/tasks?scope=${scope}`),
  });
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader title={t("crm.tasks.pageTitle")} intro={t("crm.tasks.intro")} />
      <Card>
        <div className="mb-4">
          <Tabs<Scope>
            label={t("crm.tasks.pageTitle")}
            value={scope}
            onChange={setScope}
            tabs={[
              { key: "MY_TODAY", label: t("crm.tasks.myToday") },
              { key: "MY_OPEN", label: t("crm.tasks.myOpen") },
              ...(can("crm.records.view_all")
                ? [{ key: "ALL_OPEN" as const, label: t("crm.tasks.allOpen") }]
                : []),
            ]}
          />
        </div>
        {tasks.isPending ? (
          <Spinner />
        ) : tasks.isError ? (
          <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
        ) : (
          <TasksList tasks={tasks.data} invalidate={[["crm", "tasks"]]} />
        )}
        {can("crm.contacts.edit") && (
          <div className="mt-4">
            <Disclosure label={t("crm.tasks.new")}>
              {(close) => (
                <NewTaskForm
                  target={{}}
                  onDone={() => {
                    close();
                    void tasks.refetch();
                  }}
                />
              )}
            </Disclosure>
          </div>
        )}
      </Card>
    </div>
  );
}
