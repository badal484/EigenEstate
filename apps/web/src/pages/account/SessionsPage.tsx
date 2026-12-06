import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@eigen/shared";
import {
  Button,
  Card,
  ConfirmButton,
  ErrorState,
  PageHeader,
  Spinner,
  Table,
  useToast,
} from "../../components/ui/index.ts";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useErrorText } from "../../lib/forms.ts";

interface SessionRow {
  id: string;
  current: boolean;
  device: string;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export function SessionsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const errorText = useErrorText();
  const locale = currentLocale();
  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api.get<SessionRow[]>("/account/sessions"),
  });
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast.show(t("account.sessions.loggedOut"), "success");
      await sessions.refetch();
    } catch (e) {
      toast.show(errorText(e), "error");
    }
  };
  const others = sessions.data?.filter((s) => !s.current).length ?? 0;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader title={t("account.sessions.title")} intro={t("account.sessions.intro")} />
      <Card
        title={t("account.sessions.list")}
        actions={
          others > 0 && (
            <ConfirmButton
              size="sm"
              variant="secondary"
              question={t("account.sessions.allOthersConfirm")}
              onConfirm={() => act(() => api.post("/account/sessions/revoke-others"))}
            >
              {t("account.sessions.allOthers")}
            </ConfirmButton>
          )
        }
      >
        {sessions.isPending ? (
          <Spinner />
        ) : sessions.isError ? (
          <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
        ) : (
          <Table
            caption={t("account.sessions.list")}
            captionHidden
            rows={sessions.data}
            rowKey={(s) => s.id}
            columns={[
              {
                key: "device",
                header: t("account.sessions.device"),
                cell: (s) => (
                  <span>
                    {s.device}
                    {s.current && (
                      <span className="ml-2 rounded bg-brand-marigold-soft px-1.5 py-0.5 text-xs text-brand-marigold">
                        {t("account.sessions.thisDevice")}
                      </span>
                    )}
                  </span>
                ),
              },
              { key: "ip", header: t("account.sessions.ip"), cell: (s) => s.ip ?? "—" },
              {
                key: "created",
                header: t("account.sessions.signedIn"),
                cell: (s) => formatDateTime(s.createdAt, { locale }),
              },
              {
                key: "seen",
                header: t("account.sessions.lastSeen"),
                cell: (s) => formatDateTime(s.lastSeenAt, { locale }),
              },
              {
                key: "actions",
                header: t("team.members.actions"),
                cell: (s) =>
                  s.current ? null : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void act(() => api.delete(`/account/sessions/${s.id}`))}
                    >
                      {t("account.sessions.logOut")}
                    </Button>
                  ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
