import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { Bell } from "lucide-react";
import { API_PREFIX, type NotificationView } from "@eigen/shared";
import { Button } from "../components/ui/index.ts";
import { useFmt } from "../crm/format.ts";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { useSession } from "../lib/session.tsx";

export const NOTIFICATIONS_KEY = ["notifications"] as const;

/**
 * Keeps the bell up to date: the server says "changed" (no content) over server-sent events
 * and the list is fetched again. EventSource reconnects by itself.
 */
export function useLiveNotifications(enabled: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const source = new EventSource(`${API_PREFIX}/notifications/stream`, { withCredentials: true });
    const refresh = () => {
      void client.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
      void client.invalidateQueries({ queryKey: ["inbox"] });
    };
    source.addEventListener("changed", refresh);
    return () => source.close();
  }, [enabled, client]);
}

export function NotificationList({
  items,
  onOpen,
}: {
  items: NotificationView[];
  onOpen: (n: NotificationView) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFmt();
  if (!items.length) return <p className="p-3 text-sm text-ink-muted">{t("notify.bell.empty")}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border " data-testid="notification-list">
      {items.map((n) => (
        <li key={n.id}>
          <button
            type="button"
            onClick={() => onOpen(n)}
            className={cn(
              "flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-focus-ring ",
              !n.read && "bg-brand-marigold-soft/60 ",
            )}
          >
            <span className={cn(!n.read && "font-semibold")}>
              {!n.read && <span className="sr-only">{t("notify.bell.unreadLabel")} </span>}
              {n.title}
            </span>
            {n.body && <span className="text-ink-muted ">{n.body}</span>}
            <span className="text-xs text-ink-muted">{fmt.dateTime(n.createdAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The bell in the header: unread count, the newest notifications, live updates. */
export function NotificationBell() {
  const { t } = useTranslation();
  const { session } = useSession();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const enabled = !!session?.activeOrganization;
  useLiveNotifications(enabled);
  const list = useQuery({
    queryKey: [...NOTIFICATIONS_KEY, "bell"],
    queryFn: () =>
      api.get<{ items: NotificationView[]; unread: number }>("/notifications?limit=10"),
    enabled,
    refetchInterval: 120_000,
  });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !panel.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  if (!enabled) return null;
  const unread = list.data?.unread ?? 0;
  const openOne = async (n: NotificationView) => {
    setOpen(false);
    if (!n.read) await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
    void client.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
    if (n.link?.startsWith("/")) void navigate(n.link);
  };
  return (
    <div className="relative" ref={panel}>
      <Button
        variant="ghost"
        size="sm"
        className="relative min-h-control-md min-w-control-md md:min-h-control-sm md:min-w-control-sm px-2"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={t("notify.bell.label", { count: unread })}
        onClick={() => setOpen((o) => !o)}
      >
        <Bell className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            data-testid="bell-count"
            className="rounded-pill bg-brand-marigold px-1.5 py-0.5 text-[11px] leading-none font-semibold text-on-marigold tabular-nums"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label={t("notify.bell.title")}
          className="absolute right-0 z-40 mt-2 w-80 max-w-[90vw] rounded-md border border-border bg-surface-100 shadow-lg "
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2 ">
            <span className="text-sm font-semibold">{t("notify.bell.title")}</span>
            {unread > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void api
                    .post("/notifications/read-all")
                    .then(() => client.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }))
                }
              >
                {t("notify.bell.readAll")}
              </Button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            <NotificationList items={list.data?.items ?? []} onOpen={(n) => void openOne(n)} />
          </div>
          <Link
            to="/notifications"
            onClick={() => setOpen(false)}
            className="block border-t border-border px-3 py-2 text-center text-sm font-medium text-brand-marigold hover:underline "
          >
            {t("notify.bell.seeAll")}
          </Link>
        </div>
      )}
    </div>
  );
}
