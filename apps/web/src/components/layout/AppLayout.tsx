import { useState } from "react";
import { Link, Outlet } from "react-router";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/cn.ts";
import { Button } from "../ui/Button.tsx";
import { LanguageSwitcher } from "./LanguageSwitcher.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

export function AppLayout() {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow dark:focus:bg-slate-900"
      >
        {t("a11y.skipToContent")}
      </a>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="md:hidden"
            aria-expanded={menuOpen}
            aria-controls="sidebar"
            aria-label={menuOpen ? t("nav.closeMenu") : t("nav.openMenu")}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span aria-hidden="true">☰</span>
          </Button>
          <Link
            to="/"
            className="flex items-baseline gap-2 rounded focus-visible:outline-2 focus-visible:outline-brand-600"
          >
            <span className="text-lg font-semibold text-brand-700 dark:text-brand-500">
              {t("app.name")}
            </span>
            <span className="hidden text-xs text-slate-500 sm:inline">{t("app.tagline")}</span>
          </Link>
        </div>
        <div className="flex items-center gap-2">
          <LanguageSwitcher />
          <ThemeToggle />
        </div>
      </header>
      <div className="flex">
        <aside
          id="sidebar"
          className={cn(
            "w-60 shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950",
            "fixed inset-y-14 left-0 z-20 md:static md:block md:min-h-[calc(100vh-3.5rem)]",
            menuOpen ? "block" : "hidden",
          )}
        >
          <Sidebar onNavigate={() => setMenuOpen(false)} />
        </aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
