import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@eigen/shared";
import { Banner, CommandPalette, type CommandItem } from "@eigen/ui";
import {
  Home,
  Inbox,
  LayoutGrid,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import { currentLocale } from "../../i18n/index.ts";
import { cn } from "../../lib/cn.ts";
import { useSession } from "../../lib/session.tsx";
import { useTheme } from "../../lib/theme.tsx";
import { Button } from "../ui/Button.tsx";
import { CompanySwitcher } from "./CompanySwitcher.tsx";
import {
  COMMAND_EXTRA_ITEMS,
  NAV_GROUPS,
  Sidebar,
  useAwaitingPayment,
  useVisibleNavItems,
} from "./Sidebar.tsx";
import { UserMenu } from "./UserMenu.tsx";
import { NotificationBell } from "../../notify/NotificationBell.tsx";
import { BillingBanner } from "../../pages/billing/BillingPages.tsx";
import { IncidentBanner } from "../../support/Banners.tsx";
import { HelpButton } from "../../support/HelpPanel.tsx";

const SIDEBAR_KEY = "eigen.sidebar.collapsed";

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(
    () =>
      typeof window !== "undefined" && Boolean(window.matchMedia?.("(max-width: 767px)")?.matches),
  );
  useEffect(() => {
    const mq = window.matchMedia?.("(max-width: 767px)");
    if (!mq) return;
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mobile;
}

/** Shown to everyone in a company while Eigen Estate support may view its data. */
function SupportBanner() {
  const { t } = useTranslation();
  const { session, can } = useSession();
  const until = session?.activeOrganization?.supportAccessUntil;
  if (!until) return null;
  return (
    <Banner
      tone="warning"
      action={
        can("support_access.manage") ? (
          <Link to="/settings/security" className="body-strong underline">
            {t("banner.manage")}
          </Link>
        ) : undefined
      }
    >
      {t("banner.supportAccess", { until: formatDateTime(until, { locale: currentLocale() }) })}
    </Banner>
  );
}

export function AppLayout() {
  const { t } = useTranslation();
  const { can } = useSession();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const visible = useVisibleNavItems();
  // Before the first plan is paid for only billing and the account open (ADR 0075), so the top
  // bar and the phone menu show nothing that would bounce back to the plans page.
  const awaitingPayment = useAwaitingPayment();

  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const isMobile = useIsMobile();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };

  const commandItems: CommandItem[] = [
    ...NAV_GROUPS.flatMap((g) =>
      g.items
        .filter((i) => i.to && visible(i))
        .map((i) => ({
          id: `${g.heading ?? "nav"}-${i.key}-${i.to}`,
          label: t(`nav.${i.key}`),
          group: g.heading ? t(`nav.${g.heading}`) : undefined,
          onSelect: () => navigate(i.to!),
        })),
    ),
    ...COMMAND_EXTRA_ITEMS.filter((i) => i.to && visible(i)).map((i) => ({
      id: `extra-${i.key}-${i.to}`,
      label: t(`nav.${i.key}`),
      onSelect: () => navigate(i.to!),
    })),
  ];

  const lockupSrc =
    theme === "dark"
      ? "/brand/eigen-estate-lockup-white.png"
      : "/brand/eigen-estate-lockup-black.png";
  const markSrc =
    theme === "dark" ? "/brand/eigen-estate-mark-white.png" : "/brand/eigen-estate-mark-black.png";

  return (
    <div className="min-h-screen overflow-x-clip bg-surface-0 text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-pill focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary focus:shadow-2"
      >
        {t("a11y.skipToContent")}
      </a>

      <div className="flex min-h-screen">
        {/* Desktop & slide-in mobile sidebar */}
        <aside
          id="sidebar"
          className={cn(
            "shrink-0 border-r border-border bg-surface-200 flex flex-col justify-between transition-all duration-150",
            "fixed inset-y-0 left-0 z-40 overflow-y-auto md:static",
            collapsed ? "md:w-16" : "md:w-sidebar-width",
            menuOpen ? "w-sidebar-width block" : "hidden md:flex",
          )}
        >
          <div>
            <div
              className={cn(
                "flex h-14 items-center border-b border-border px-space-3",
                collapsed ? "justify-center" : "justify-between",
              )}
            >
              <Link
                to="/"
                onClick={() => setMenuOpen(false)}
                className="flex items-center rounded-md focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                {collapsed ? (
                  <img src={markSrc} alt={t("app.name")} className="h-5 w-auto" />
                ) : (
                  <img src={lockupSrc} alt={t("app.name")} className="h-7 w-auto" />
                )}
              </Link>
              <button
                type="button"
                onClick={toggleCollapsed}
                aria-label={collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
                title={collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
                className="hidden md:inline-flex h-control-sm w-control-sm items-center justify-center rounded-pill text-ink-muted hover:bg-surface-300 hover:text-ink cursor-pointer"
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} />
                ) : (
                  <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} />
                )}
              </button>
            </div>
            <Sidebar collapsed={collapsed} onNavigate={() => setMenuOpen(false)} />
          </div>
        </aside>

        {menuOpen ? (
          <div
            className="fixed inset-0 z-30 bg-ink/40 md:hidden"
            onClick={() => setMenuOpen(false)}
          />
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          {/* No backdrop blur here: it would trap the Help panel and menus (position: fixed) inside the 56px bar. */}
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-space-3 border-b border-border bg-surface-100 px-space-4">
            <div className="flex min-w-0 items-center gap-space-2">
              <Button
                variant="ghost"
                size="sm"
                className="md:hidden"
                aria-expanded={menuOpen}
                aria-controls="sidebar"
                aria-label={menuOpen ? t("nav.closeMenu") : t("nav.openMenu")}
                onClick={() => setMenuOpen((o) => !o)}
              >
                <Menu className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              </Button>
              <CompanySwitcher />
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="hidden lg:inline-flex h-control-sm items-center gap-2 rounded-pill border border-border-control bg-surface-0 px-space-3 caption text-ink-muted hover:text-ink cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>{t("nav.commandSearch")}</span>
              </button>
            </div>

            <div className="flex items-center gap-space-2">
              {can("voice.test") && !awaitingPayment ? (
                <span className="hidden sm:inline-flex">
                  <Button variant="brand" size="sm" onClick={() => navigate("/voice/talk")}>
                    <Sparkles className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    <span>{t("nav.talk")}</span>
                  </Button>
                </span>
              ) : null}
              <HelpButton />
              {awaitingPayment ? null : <NotificationBell />}
              <UserMenu />
            </div>
          </header>

          <div className="space-y-space-2 px-space-4 pt-space-2 empty:hidden md:px-space-6">
            <IncidentBanner />
            <SupportBanner />
            <BillingBanner />
          </div>

          <main
            id="main"
            tabIndex={-1}
            className="min-w-0 flex-1 p-space-4 pb-20 md:p-space-6 md:pb-space-6"
          >
            <Outlet />
          </main>
        </div>
      </div>

      {/* Mobile bottom navigation */}
      {isMobile ? (
        <nav
          aria-label={t("nav.more")}
          className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t border-border bg-surface-100 md:hidden"
        >
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                "flex min-h-control-lg flex-col items-center justify-center gap-0.5 px-2 caption",
                isActive ? "text-brand-marigold font-semibold" : "text-ink-muted",
              )
            }
          >
            <Home className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
            <span>{t("nav.home")}</span>
          </NavLink>
          {can("inbox.view") && !awaitingPayment ? (
            <NavLink
              to="/inbox"
              className={({ isActive }) =>
                cn(
                  "flex min-h-control-lg flex-col items-center justify-center gap-0.5 px-2 caption",
                  isActive ? "text-brand-marigold font-semibold" : "text-ink-muted",
                )
              }
            >
              <Inbox className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              <span>{t("nav.inbox")}</span>
            </NavLink>
          ) : null}
          {can("crm.contacts.view") && !awaitingPayment ? (
            <NavLink
              to="/contacts"
              className={({ isActive }) =>
                cn(
                  "flex min-h-control-lg flex-col items-center justify-center gap-0.5 px-2 caption",
                  isActive ? "text-brand-marigold font-semibold" : "text-ink-muted",
                )
              }
            >
              <Users className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              <span>{t("nav.contacts")}</span>
            </NavLink>
          ) : null}
          {can("crm.deals.view") && !awaitingPayment ? (
            <NavLink
              to="/deals"
              className={({ isActive }) =>
                cn(
                  "flex min-h-control-lg flex-col items-center justify-center gap-0.5 px-2 caption",
                  isActive ? "text-brand-marigold font-semibold" : "text-ink-muted",
                )
              }
            >
              <LayoutGrid className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
              <span>{t("nav.deals")}</span>
            </NavLink>
          ) : null}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="flex min-h-control-lg flex-col items-center justify-center gap-0.5 px-2 caption text-ink-muted cursor-pointer"
          >
            <Menu className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
            <span>{t("nav.more")}</span>
          </button>
        </nav>
      ) : null}

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        items={commandItems}
        placeholder={t("nav.commandSearch")}
      />
    </div>
  );
}
