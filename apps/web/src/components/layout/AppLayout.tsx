import { useState } from "react";
import { Link, Outlet } from "react-router";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@eigen/shared";
import { currentLocale } from "../../i18n/index.ts";
import { cn } from "../../lib/cn.ts";
import { useSession } from "../../lib/session.tsx";
import { Button } from "../ui/Button.tsx";
import { CompanySwitcher } from "./CompanySwitcher.tsx";
import { LanguageSwitcher } from "./LanguageSwitcher.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";
import { UserMenu } from "./UserMenu.tsx";
import { NotificationBell } from "../../notify/NotificationBell.tsx";
import { BillingBanner } from "../../pages/billing/BillingPages.tsx";
import { IncidentBanner } from "../../support/Banners.tsx";
import { HelpButton } from "../../support/HelpPanel.tsx";

/** Shown to everyone in a company while Eigen Estate support may view its data. */
function SupportBanner() {
  const { t } = useTranslation();
  const { session, can } = useSession();
  const until = session?.activeOrganization?.supportAccessUntil;
  if (!until) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
    >
      <span>
        {t("banner.supportAccess", { until: formatDateTime(until, { locale: currentLocale() }) })}
      </span>
      {can("support_access.manage") && (
        <Link to="/settings/security" className="font-medium underline">
          {t("banner.manage")}
        </Link>
      )}
    </div>
  );
}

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
      <IncidentBanner />
      <SupportBanner />
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
        <div className="flex min-w-0 items-center gap-3">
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
            <span className="text-lg font-semibold whitespace-nowrap text-brand-700 dark:text-brand-500">
              {t("app.name")}
            </span>
          </Link>
          <CompanySwitcher />
        </div>
        <div className="flex items-center gap-2">
          <HelpButton />
          <NotificationBell />
          <LanguageSwitcher />
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>
      <div className="flex">
        <aside
          id="sidebar"
          className={cn(
            "w-60 shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950",
            "fixed inset-y-14 left-0 z-20 overflow-y-auto md:static md:block md:min-h-[calc(100vh-3.5rem)]",
            menuOpen ? "block" : "hidden",
          )}
        >
          <Sidebar onNavigate={() => setMenuOpen(false)} />
        </aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 md:p-8">
          <BillingBanner />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
