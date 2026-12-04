import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { Button } from "../ui/Button.tsx";

export function UserMenu() {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const navigate = useNavigate();
  if (!session) return null;
  return (
    <div className="flex items-center gap-2">
      <span className="hidden text-sm text-slate-600 md:inline dark:text-slate-400">
        {session.user.name}
      </span>
      <Button
        variant="secondary"
        size="sm"
        onClick={async () => {
          await api.post("/auth/logout").catch(() => undefined);
          await refresh();
          navigate("/login");
        }}
      >
        {t("header.logout")}
      </Button>
    </div>
  );
}
