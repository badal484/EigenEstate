import type { ComponentType } from "react";
import { NavLink } from "react-router";
import { useTranslation } from "react-i18next";
import type { Permission } from "@eigen/shared";
import { Badge } from "@eigen/ui";
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Building2,
  Calendar,
  CheckSquare,
  CreditCard,
  Database,
  FileText,
  FlaskConical,
  GitBranch,
  Handshake,
  Home,
  Inbox,
  KeyRound,
  Languages,
  LayoutGrid,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  Phone,
  PhoneCall,
  Radio,
  Search,
  Settings,
  Shield,
  Sparkles,
  UserCheck,
  Users,
  Wrench,
} from "lucide-react";
import type { TranslationShape } from "../../i18n/index.ts";
import { cn } from "../../lib/cn.ts";
import { useSession } from "../../lib/session.tsx";

type NavKey = keyof Omit<
  TranslationShape["nav"],
  | "label"
  | "comingSoon"
  | "openMenu"
  | "closeMenu"
  | "collapseSidebar"
  | "expandSidebar"
  | "commandSearch"
  | "more"
>;

interface IconProps {
  className?: string;
  strokeWidth?: number;
}

export interface NavItemDef {
  key: NavKey;
  to?: string;
  icon: ComponentType<IconProps>;
  permission?: Permission;
  anyOf?: Permission[];
  notWith?: Permission;
  platform?: boolean;
  devOnly?: boolean;
}

export const NAV_GROUPS: Array<{ heading?: NavKey; items: NavItemDef[] }> = [
  {
    items: [
      { key: "home", to: "/", icon: Home },
      {
        key: "search",
        to: "/search",
        icon: Search,
        anyOf: ["crm.contacts.view", "properties.view"],
      },
      {
        key: "partnerPortal",
        to: "/partner-portal",
        icon: Handshake,
        permission: "leads.register",
        notWith: "partners.view",
      },
    ],
  },
  {
    heading: "sales",
    items: [
      { key: "inbox", to: "/inbox", icon: Inbox, permission: "inbox.view" },
      { key: "contacts", to: "/contacts", icon: Users, permission: "crm.contacts.view" },
      { key: "deals", to: "/deals", icon: LayoutGrid, permission: "crm.deals.view" },
      { key: "visits", to: "/visits", icon: Calendar, permission: "crm.contacts.view" },
      { key: "tasks", to: "/tasks", icon: CheckSquare, permission: "crm.contacts.view" },
      { key: "partners", to: "/partners", icon: Handshake, permission: "partners.view" },
      { key: "data", to: "/data", icon: Database, anyOf: ["crm.import", "crm.export"] },
    ],
  },
  {
    heading: "properties",
    items: [
      { key: "projects", to: "/projects", icon: Building2, permission: "properties.view" },
      { key: "listings", to: "/listings", icon: LayoutGrid, permission: "properties.view" },
      { key: "bookings", to: "/bookings", icon: BookOpen, permission: "crm.deals.view" },
    ],
  },
  {
    heading: "messaging",
    items: [
      { key: "messages", to: "/messages", icon: MessageSquare, permission: "messages.view" },
      { key: "templates", to: "/settings/templates", icon: FileText, permission: "messages.view" },
      { key: "channels", to: "/settings/channels", icon: Radio, permission: "channels.manage" },
      {
        key: "simulator",
        to: "/dev/simulator",
        icon: Phone,
        permission: "channels.manage",
        devOnly: true,
      },
    ],
  },
  {
    heading: "advisor",
    items: [
      { key: "advisorConversations", to: "/advisor", icon: Bot, permission: "inbox.view" },
      {
        key: "knowledge",
        to: "/advisor/knowledge",
        icon: BookOpen,
        permission: "advisor.knowledge.manage",
      },
      {
        key: "playground",
        to: "/advisor/playground",
        icon: FlaskConical,
        permission: "advisor.playground",
      },
      {
        key: "advisorSettings",
        to: "/settings/advisor",
        icon: Settings,
        permission: "advisor.dashboard.view",
      },
    ],
  },
  {
    heading: "voice",
    items: [
      { key: "calls", to: "/voice/calls", icon: PhoneCall, permission: "voice.calls.view" },
      { key: "talk", to: "/voice/talk", icon: Sparkles, permission: "voice.test" },
      { key: "voiceHealth", to: "/voice/health", icon: Activity, permission: "voice.calls.view" },
      { key: "voiceSettings", to: "/settings/voice", icon: Settings, permission: "voice.manage" },
      {
        key: "phoneNumbers",
        to: "/settings/voice/numbers",
        icon: Phone,
        permission: "voice.manage",
      },
    ],
  },
  {
    heading: "campaignsGroup",
    items: [
      { key: "campaigns", to: "/campaigns", icon: Megaphone, permission: "campaigns.view" },
      { key: "audiences", to: "/campaigns/audiences", icon: Users, permission: "campaigns.view" },
      { key: "journeys", to: "/journeys", icon: GitBranch, permission: "campaigns.view" },
      { key: "outbound", to: "/settings/outbound", icon: Shield, permission: "campaigns.view" },
    ],
  },
  {
    heading: "documents",
    items: [
      { key: "documentsList", to: "/documents", icon: FileText, permission: "documents.view" },
      { key: "deadlines", to: "/deadlines", icon: Calendar, permission: "documents.view" },
      {
        key: "documentSettings",
        to: "/settings/documents",
        icon: Settings,
        permission: "documents.view",
      },
    ],
  },
  {
    heading: "supportGroup",
    items: [
      { key: "reports", to: "/reports", icon: BarChart3, permission: "reports.view" },
      { key: "serviceDesk", to: "/service", icon: Wrench, permission: "service_desk.view" },
      {
        key: "serviceSettings",
        to: "/settings/service",
        icon: Settings,
        permission: "service_desk.view",
      },
      { key: "supportTickets", to: "/support", icon: LifeBuoy, permission: "support.tickets.view" },
    ],
  },
  {
    heading: "settings",
    items: [
      { key: "company", to: "/settings/company", icon: Building2, permission: "org.view" },
      { key: "team", to: "/team", icon: Users, permission: "team.view" },
      {
        key: "crmSettings",
        to: "/settings/crm",
        icon: Settings,
        anyOf: ["crm.settings.manage", "teams.manage", "crm.suppression.manage"],
      },
      {
        key: "security",
        to: "/settings/security",
        icon: Shield,
        permission: "settings.security.view",
      },
      { key: "audit", to: "/settings/audit", icon: Activity, permission: "audit.view" },
      { key: "privacy", to: "/settings/privacy", icon: KeyRound, permission: "privacy.view" },
      { key: "billing", to: "/billing", icon: CreditCard, permission: "billing.view" },
    ],
  },
  {
    heading: "account",
    items: [
      { key: "profile", to: "/account", icon: UserCheck },
      { key: "sessions", to: "/account/sessions", icon: KeyRound },
      { key: "twoStep", to: "/account/two-step", icon: Shield },
    ],
  },
  {
    heading: "platform",
    items: [
      { key: "companies", to: "/platform", icon: Building2, platform: true },
      { key: "platformBilling", to: "/platform/billing", icon: CreditCard, platform: true },
      { key: "platformSupport", to: "/platform/support", icon: LifeBuoy, platform: true },
      { key: "platformHelp", to: "/platform/help", icon: BookOpen, platform: true },
      { key: "platformIncident", to: "/platform/incident", icon: Activity, platform: true },
      {
        key: "platformSystemHealth",
        to: "/platform/system-health",
        icon: Activity,
        platform: true,
      },
      {
        key: "platformTranslations",
        to: "/platform/translations",
        icon: Languages,
        platform: true,
      },
    ],
  },
];

export function useVisibleNavItems() {
  const { session, can } = useSession();
  const visible = (i: NavItemDef) =>
    (!i.devOnly || import.meta.env.DEV) &&
    (i.platform
      ? !!session?.user.isPlatformAdmin
      : (!i.permission || can(i.permission)) &&
        (!i.anyOf || i.anyOf.some((p) => can(p))) &&
        (!i.notWith || !can(i.notWith)));
  return visible;
}

export function Sidebar({
  onNavigate,
  collapsed = false,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const { t } = useTranslation();
  const visible = useVisibleNavItems();

  return (
    <nav aria-label={t("nav.label")} className="flex flex-col gap-space-4 p-space-2">
      {NAV_GROUPS.map((group, gi) => {
        const items = group.items.filter(visible);
        if (!items.length) return null;
        return (
          <div key={group.heading ?? gi} className="flex flex-col gap-0.5">
            {group.heading && !collapsed && (
              <div className="flex items-center justify-between px-space-3 py-space-1">
                <p className="overline text-ink-muted">{t(`nav.${group.heading}`)}</p>
                {group.heading === "platform" ? (
                  <Badge tone="brand" dot={false}>
                    {t("nav.platform")}
                  </Badge>
                ) : null}
              </div>
            )}
            {items.map((item) => {
              const Icon = item.icon;
              const label = t(`nav.${item.key}`);
              return item.to ? (
                <NavLink
                  key={item.key}
                  to={item.to}
                  end={item.to === "/" || item.to === "/account"}
                  onClick={onNavigate}
                  title={collapsed ? label : undefined}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-space-3 rounded-md px-space-3 min-h-control-sm py-space-1 body transition-colors duration-150",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                      collapsed ? "justify-center px-0" : "",
                      isActive
                        ? "bg-surface-100 text-ink font-semibold border-l-2 border-l-brand-marigold"
                        : "text-ink-muted hover:bg-surface-300 hover:text-ink",
                    )
                  }
                >
                  <Icon className="h-5 w-5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  {!collapsed ? (
                    <span className="truncate">{label}</span>
                  ) : (
                    <span className="sr-only">{label}</span>
                  )}
                </NavLink>
              ) : (
                <span
                  key={item.key}
                  aria-disabled="true"
                  className="flex items-center justify-between rounded-md px-space-3 py-space-2 body text-ink-muted opacity-50"
                >
                  {label}
                  <span className="caption">{t("nav.comingSoon")}</span>
                </span>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
