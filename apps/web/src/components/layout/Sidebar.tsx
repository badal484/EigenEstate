import { NavLink } from "react-router";
import { useTranslation } from "react-i18next";
import type { Permission } from "@eigen/shared";
import type { TranslationShape } from "../../i18n/index.ts";
import { cn } from "../../lib/cn.ts";
import { useSession } from "../../lib/session.tsx";

type NavKey = keyof Omit<
  TranslationShape["nav"],
  "label" | "comingSoon" | "openMenu" | "closeMenu"
>;

interface Item {
  key: NavKey;
  to?: string;
  permission?: Permission;
  /** Shown when the person has any of these permissions. */
  anyOf?: Permission[];
  /** Shown only without this permission (the partner portal is for partners, not managers). */
  notWith?: Permission;
  platform?: boolean;
  /** Development builds only (the message simulator). */
  devOnly?: boolean;
}

/** Modules from later prompts are listed as "coming soon". */
const GROUPS: Array<{ heading?: NavKey; items: Item[] }> = [
  {
    items: [
      { key: "home", to: "/" },
      { key: "search", to: "/search", anyOf: ["crm.contacts.view", "properties.view"] },
      {
        key: "partnerPortal",
        to: "/partner-portal",
        permission: "leads.register",
        notWith: "partners.view",
      },
    ],
  },
  {
    heading: "sales",
    items: [
      { key: "contacts", to: "/contacts", permission: "crm.contacts.view" },
      { key: "deals", to: "/deals", permission: "crm.deals.view" },
      { key: "tasks", to: "/tasks", permission: "crm.contacts.view" },
      { key: "visits", to: "/visits", permission: "crm.contacts.view" },
      { key: "partners", to: "/partners", permission: "partners.view" },
      { key: "data", to: "/data", anyOf: ["crm.import", "crm.export"] },
    ],
  },
  {
    heading: "messaging",
    items: [
      { key: "inbox", to: "/inbox", permission: "inbox.view" },
      { key: "messages", to: "/messages", permission: "messages.view" },
      { key: "templates", to: "/settings/templates", permission: "messages.view" },
      { key: "channels", to: "/settings/channels", permission: "channels.manage" },
      { key: "simulator", to: "/dev/simulator", permission: "channels.manage", devOnly: true },
    ],
  },
  {
    heading: "advisor",
    items: [
      { key: "advisorConversations", to: "/advisor", permission: "inbox.view" },
      { key: "knowledge", to: "/advisor/knowledge", permission: "advisor.knowledge.manage" },
      { key: "playground", to: "/advisor/playground", permission: "advisor.playground" },
      { key: "advisorSettings", to: "/settings/advisor", permission: "advisor.dashboard.view" },
    ],
  },
  {
    heading: "voice",
    items: [
      { key: "calls", to: "/voice/calls", permission: "voice.calls.view" },
      { key: "talk", to: "/voice/talk", permission: "voice.test" },
      { key: "voiceHealth", to: "/voice/health", permission: "voice.calls.view" },
      { key: "voiceSettings", to: "/settings/voice", permission: "voice.manage" },
      { key: "phoneNumbers", to: "/settings/voice/numbers", permission: "voice.manage" },
    ],
  },
  {
    heading: "campaignsGroup",
    items: [
      { key: "campaigns", to: "/campaigns", permission: "campaigns.view" },
      { key: "audiences", to: "/campaigns/audiences", permission: "campaigns.view" },
      { key: "journeys", to: "/journeys", permission: "campaigns.view" },
      { key: "outbound", to: "/settings/outbound", permission: "campaigns.view" },
    ],
  },
  {
    heading: "documents",
    items: [
      { key: "documentsList", to: "/documents", permission: "documents.view" },
      { key: "deadlines", to: "/deadlines", permission: "documents.view" },
      { key: "documentSettings", to: "/settings/documents", permission: "documents.view" },
    ],
  },
  {
    heading: "properties",
    items: [
      { key: "projects", to: "/projects", permission: "properties.view" },
      { key: "listings", to: "/listings", permission: "properties.view" },
      { key: "bookings", to: "/bookings", permission: "crm.deals.view" },
    ],
  },
  {
    heading: "supportGroup",
    items: [
      { key: "reports", to: "/reports", permission: "reports.view" },
      { key: "serviceDesk", to: "/service", permission: "service_desk.view" },
      { key: "serviceSettings", to: "/settings/service", permission: "service_desk.view" },
      { key: "supportTickets", to: "/support", permission: "support.tickets.view" },
    ],
  },
  {
    heading: "settings",
    items: [
      { key: "company", to: "/settings/company", permission: "org.view" },
      { key: "team", to: "/team", permission: "team.view" },
      {
        key: "crmSettings",
        to: "/settings/crm",
        anyOf: ["crm.settings.manage", "teams.manage", "crm.suppression.manage"],
      },
      { key: "security", to: "/settings/security", permission: "settings.security.view" },
      { key: "audit", to: "/settings/audit", permission: "audit.view" },
      { key: "privacy", to: "/settings/privacy", permission: "privacy.view" },
      { key: "billing", to: "/billing", permission: "billing.view" },
    ],
  },
  {
    heading: "account",
    items: [
      { key: "profile", to: "/account" },
      { key: "sessions", to: "/account/sessions" },
      { key: "twoStep", to: "/account/two-step" },
    ],
  },
  {
    heading: "platform",
    items: [
      { key: "companies", to: "/platform", platform: true },
      { key: "platformBilling", to: "/platform/billing", platform: true },
      { key: "platformSupport", to: "/platform/support", platform: true },
      { key: "platformHelp", to: "/platform/help", platform: true },
      { key: "platformIncident", to: "/platform/incident", platform: true },
      { key: "platformSystemHealth", to: "/platform/system-health", platform: true },
      { key: "platformTranslations", to: "/platform/translations", platform: true },
    ],
  },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { session, can } = useSession();
  const visible = (i: Item) =>
    (!i.devOnly || import.meta.env.DEV) &&
    (i.platform
      ? !!session?.user.isPlatformAdmin
      : (!i.permission || can(i.permission)) &&
        (!i.anyOf || i.anyOf.some((p) => can(p))) &&
        (!i.notWith || !can(i.notWith)));
  return (
    <nav aria-label={t("nav.label")} className="flex flex-col gap-4 p-3">
      {GROUPS.map((group, gi) => {
        const items = group.items.filter(visible);
        if (!items.length) return null;
        return (
          <div key={group.heading ?? gi} className="flex flex-col gap-1">
            {group.heading && (
              <p className="px-3 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                {t(`nav.${group.heading}`)}
              </p>
            )}
            {items.map((item) =>
              item.to ? (
                <NavLink
                  key={item.key}
                  to={item.to}
                  end={item.to === "/" || item.to === "/account"}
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
          </div>
        );
      })}
    </nav>
  );
}
