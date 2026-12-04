import { NavLink } from "react-router";
import { useTranslation } from "react-i18next";
import type { TranslationShape } from "../../i18n/index.ts";
import { cn } from "../../lib/cn.ts";

type NavKey = keyof Pick<TranslationShape["nav"], "home" | "leads" | "properties" | "documents">;

/** Modules arrive in later prompts; until then they are listed as "coming soon". */
const ITEMS: Array<{ key: NavKey; to?: string }> = [
  { key: "home", to: "/" },
  { key: "leads" },
  { key: "properties" },
  { key: "documents" },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("nav.label")} className="flex flex-col gap-1 p-3">
      {ITEMS.map((item) =>
        item.to ? (
          <NavLink
            key={item.key}
            to={item.to}
            end
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-600",
                isActive
                  ? "bg-brand-50 text-brand-800 dark:bg-brand-800/30 dark:text-brand-100"
                  : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
              )
            }
          >
            {t(`nav.${item.key}`)}
          </NavLink>
        ) : (
          <span
            key={item.key}
            aria-disabled="true"
            className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-slate-400 dark:text-slate-500"
          >
            {t(`nav.${item.key}`)}
            <span className="text-xs">{t("nav.comingSoon")}</span>
          </span>
        ),
      )}
    </nav>
  );
}
