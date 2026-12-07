import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { Avatar, Popover, ThemeSwitcher } from "@eigen/ui";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { useTheme } from "../../lib/theme.tsx";
import { Button } from "../ui/Button.tsx";

export function UserMenu() {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const { choice, setChoice } = useTheme();
  const navigate = useNavigate();
  if (!session) return null;
  return (
    <Popover
      trigger={
        <button
          type="button"
          data-testid="user-menu-trigger"
          className="inline-flex min-h-control-md min-w-control-md md:min-h-control-sm md:min-w-0 items-center justify-center gap-space-2 rounded-pill border border-border-control bg-surface-100 px-2 py-1 hover:bg-surface-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <Avatar name={session.user.name} size="sm" />
          <span className="hidden body text-ink md:inline">{session.user.name}</span>
        </button>
      }
    >
      <div className="w-64 space-y-space-3">
        <div className="border-b border-border pb-space-2">
          <div className="body-strong text-ink">{session.user.name}</div>
          <div className="caption text-ink-muted truncate">{session.user.email}</div>
        </div>
        <ThemeSwitcher
          value={choice}
          onChange={setChoice}
          labels={{
            system: t("header.theme.system"),
            light: t("header.theme.light"),
            dark: t("header.theme.dark"),
          }}
        />
        <div className="flex flex-col gap-1 border-t border-border pt-space-2">
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => navigate("/account")}
          >
            {t("nav.profile")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => navigate("/account/sessions")}
          >
            {t("nav.sessions")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="justify-start text-danger hover:bg-danger-soft"
            onClick={async () => {
              await api.post("/auth/logout").catch(() => undefined);
              await refresh();
              navigate("/login");
            }}
          >
            {t("header.logout")}
          </Button>
        </div>
      </div>
    </Popover>
  );
}
