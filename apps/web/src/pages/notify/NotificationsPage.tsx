import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  NOTIFICATION_DELIVERIES,
  type NotificationPreferences,
  type NotificationView,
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
  useToast,
} from "../../components/ui/index.ts";
import { useEnumOptions, useEnumT } from "../../crm/format.ts";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { NOTIFICATIONS_KEY, NotificationList } from "../../notify/NotificationBell.tsx";

const toTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const fromTime = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

function Preferences() {
  const prefs = useQuery({
    queryKey: [...NOTIFICATIONS_KEY, "preferences"],
    queryFn: () => api.get<NotificationPreferences>("/notifications/preferences"),
  });
  if (prefs.isPending) return <Spinner />;
  if (prefs.isError) return <ErrorState error={prefs.error} onRetry={() => void prefs.refetch()} />;
  return <PreferencesForm initial={prefs.data} />;
}

function PreferencesForm({ initial }: { initial: NotificationPreferences }) {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const toast = useToast();
  const [draft, setDraft] = useState<NotificationPreferences>(initial);
  const save = useAction(async () => {
    await api.put("/notifications/preferences", draft);
    toast.show(t("common.saved"), "success");
  });
  return (
    <Card title={t("notify.prefs.title")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save.run();
        }}
      >
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("notify.prefs.intro")}</p>
        {save.error && <Alert tone="error">{save.error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          {draft.kinds.map((k) => (
            <Select
              key={k.kind}
              label={enumT("notificationKind", k.kind)}
              value={k.delivery}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  kinds: draft.kinds.map((x) =>
                    x.kind === k.kind ? { ...x, delivery: e.target.value as typeof x.delivery } : x,
                  ),
                })
              }
              options={enumOptions("notificationDelivery", NOTIFICATION_DELIVERIES)}
            />
          ))}
        </div>
        <div className="max-w-xs">
          <Input
            label={t("notify.prefs.digestTime")}
            hint={t("notify.prefs.digestHint")}
            type="time"
            value={toTime(draft.digestMinute)}
            onChange={(e) => setDraft({ ...draft, digestMinute: fromTime(e.target.value) })}
          />
        </div>
        <div>
          <Button type="submit" loading={save.busy}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** All my notifications, and how I want to get them. */
export function NotificationsPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: [...NOTIFICATIONS_KEY, "all"],
    queryFn: () =>
      api.get<{ items: NotificationView[]; unread: number }>("/notifications?limit=100"),
  });
  const refresh = () => client.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("notify.page.title")}
        intro={t("notify.page.intro")}
        actions={
          (list.data?.unread ?? 0) > 0 ? (
            <Button
              variant="secondary"
              onClick={() => void api.post("/notifications/read-all").then(refresh)}
            >
              {t("notify.bell.readAll")}
            </Button>
          ) : undefined
        }
      />
      <Card>
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <NotificationList
            items={list.data.items}
            onOpen={(n) =>
              void (async () => {
                if (!n.read) await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
                await refresh();
                if (n.link?.startsWith("/")) void navigate(n.link);
              })()
            }
          />
        )}
      </Card>
      <Preferences />
    </div>
  );
}
