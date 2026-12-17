import { type ComponentType, useState } from "react";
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
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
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
  Settings,
  Shield,
  Sparkles,
  UserCheck,
  Users,
  Wrench,
  AudioLines,
  Gauge,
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

export interface NavGroupDef {
  heading?: NavKey;
  defaultCollapsed?: boolean;
  items: NavItemDef[];
}

const GROUPS_STORAGE_KEY = "eigen.sidebar.groups";

function loadCollapsedGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(GROUPS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export const NAV_GROUPS: NavGroupDef[] = [
  {
    heading: "work",
    items: [
      { key: "home", to: "/", icon: Home },
      { key: "inbox", to: "/inbox", icon: Inbox, permission: "inbox.view" },
      { key: "contacts", to: "/contacts", icon: Users, permission: "crm.contacts.view" },
      { key: "deals", to: "/deals", icon: LayoutGrid, permission: "crm.deals.view" },
      { key: "visits", to: "/visits", icon: Calendar, permission: "crm.contacts.view" },
      { key: "tasks", to: "/tasks", icon: CheckSquare, permission: "crm.contacts.view" },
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
    heading: "properties",
    items: [
      { key: "projects", to: "/projects", icon: Building2, permission: "properties.view" },
      { key: "listings", to: "/listings", icon: LayoutGrid, permission: "properties.view" },
      { key: "bookings", to: "/bookings", icon: BookOpen, permission: "crm.deals.view" },
    ],
  },
  {
    heading: "reach",
    items: [
      { key: "campaigns", to: "/campaigns", icon: Megaphone, permission: "campaigns.view" },
      { key: "journeys", to: "/journeys", icon: GitBranch, permission: "campaigns.view" },
      { key: "advisor", to: "/advisor", icon: Bot, permission: "inbox.view" },
      { key: "calls", to: "/voice/calls", icon: PhoneCall, permission: "voice.calls.view" },
    ],
  },
  {
    heading: "paperwork",
    items: [
      { key: "documentsList", to: "/documents", icon: FileText, permission: "documents.view" },
      { key: "deadlines", to: "/deadlines", icon: Calendar, permission: "documents.view" },
      { key: "brokerage", to: "/partners", icon: Handshake, permission: "partners.view" },
    ],
  },
  {
    heading: "service",
    items: [
      { key: "serviceDesk", to: "/service", icon: Wrench, permission: "service_desk.view" },
      { key: "reports", to: "/reports", icon: BarChart3, permission: "reports.view" },
    ],
  },
  {
    heading: "settings",
    defaultCollapsed: true,
    items: [
      { key: "company", to: "/settings/company", icon: Building2, permission: "org.view" },
      { key: "team", to: "/team", icon: Users, permission: "team.view" },
      { key: "billing", to: "/billing", icon: CreditCard, permission: "billing.view" },
      {
        key: "crmSettings",
        to: "/settings/crm",
        icon: Settings,
        anyOf: ["crm.settings.manage", "teams.manage", "crm.suppression.manage"],
      },
      { key: "channels", to: "/settings/channels", icon: Radio, permission: "channels.manage" },
      { key: "templates", to: "/settings/templates", icon: FileText, permission: "messages.view" },
      {
        key: "advisorSettings",
        to: "/settings/advisor",
        icon: Bot,
        permission: "advisor.dashboard.view",
      },
      { key: "voiceSettings", to: "/settings/voice", icon: Phone, permission: "voice.manage" },
      { key: "outbound", to: "/settings/outbound", icon: Shield, permission: "campaigns.view" },
      {
        key: "documentSettings",
        to: "/settings/documents",
        icon: FileText,
        permission: "documents.view",
      },
      {
        key: "serviceSettings",
        to: "/settings/service",
        icon: Wrench,
        permission: "service_desk.view",
      },
      {
        key: "security",
        to: "/settings/security",
        icon: Shield,
        permission: "settings.security.view",
      },
      { key: "audit", to: "/settings/audit", icon: Activity, permission: "audit.view" },
      { key: "privacy", to: "/settings/privacy", icon: KeyRound, permission: "privacy.view" },
      { key: "supportTickets", to: "/support", icon: LifeBuoy, permission: "support.tickets.view" },
    ],
  },
  {
    heading: "platform",
    items: [
      { key: "platformToday", to: "/platform", icon: Gauge, platform: true },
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
      { key: "platformVoiceLab", to: "/platform/voice-lab", icon: AudioLines, platform: true },
      {
        key: "platformTranslations",
        to: "/platform/translations",
        icon: Languages,
        platform: true,
      },
    ],
  },
  {
    heading: "devTools",
    defaultCollapsed: true,
    items: [
      {
        key: "simulator",
        to: "/dev/simulator",
        icon: Phone,
        permission: "channels.manage",
        devOnly: true,
      },
      {
        key: "uiKit",
        to: "/dev/ui",
        icon: FlaskConical,
        devOnly: true,
      },
    ],
  },
];

/** Extra sub-screens indexed by the top-bar command palette (not shown as top-level sidebar items). */
export const COMMAND_EXTRA_ITEMS: NavItemDef[] = [
  { key: "data", to: "/data", icon: Database, anyOf: ["crm.import", "crm.export"] },
  { key: "messages", to: "/messages", icon: MessageSquare, permission: "messages.view" },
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
  { key: "talk", to: "/voice/talk", icon: Sparkles, permission: "voice.test" },
  { key: "voiceHealth", to: "/voice/health", icon: Activity, permission: "voice.calls.view" },
  {
    key: "voiceQuality",
    to: "/voice/quality",
    icon: ClipboardCheck,
    permission: "voice.calls.view",
  },
  { key: "phoneNumbers", to: "/settings/voice/numbers", icon: Phone, permission: "voice.manage" },
  { key: "audiences", to: "/campaigns/audiences", icon: Users, permission: "campaigns.view" },
  { key: "profile", to: "/account", icon: UserCheck },
  { key: "sessions", to: "/account/sessions", icon: KeyRound },
  { key: "twoStep", to: "/account/two-step", icon: Shield },
];

/**
 * Pages a company can open before its first plan is paid for (ADR 0075): billing and the
 * person's own account. The guard (RequireCompany) and the API enforce this; the menu only
 * stops showing links that would bounce back to the plans page.
 */
export function openBeforePayment(to: string | undefined): boolean {
  if (!to) return false;
  return ["/billing", "/account"].some((p) => to === p || to.startsWith(`${p}/`));
}

/** The short menu shown while a company has not paid yet: billing first, then the account. */
const BEFORE_PAYMENT_KEYS: NavKey[] = ["billing", "profile", "sessions", "twoStep"];

export function navGroupsFor(awaitingPayment: boolean): NavGroupDef[] {
  if (!awaitingPayment) return NAV_GROUPS;
  const all = [...NAV_GROUPS.flatMap((g) => g.items), ...COMMAND_EXTRA_ITEMS];
  const items = BEFORE_PAYMENT_KEYS.map((k) => all.find((i) => i.key === k)).filter(
    (i): i is NavItemDef => !!i,
  );
  return [{ items }, ...NAV_GROUPS.filter((g) => g.items.every((i) => i.platform))];
}

export function useAwaitingPayment(): boolean {
  const { session } = useSession();
  return !!session?.activeOrganization?.awaitingPayment;
}

export function useVisibleNavItems() {
  const { session, can } = useSession();
  // Staff who belong to no company see only the staff menu (company pages would ask them to
  // set up a new company).
  const staffOnly = !session?.activeOrganization && !!session?.user.isPlatformAdmin;
  const awaitingPayment = !!session?.activeOrganization?.awaitingPayment;
  const visible = (i: NavItemDef) =>
    (!i.devOnly || import.meta.env.DEV) &&
    (i.platform
      ? !!session?.user.isPlatformAdmin
      : !staffOnly &&
        (!awaitingPayment || openBeforePayment(i.to)) &&
        (!i.permission || can(i.permission)) &&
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
  const groups = navGroupsFor(useAwaitingPayment());
  const [groupCollapsed, setGroupCollapsed] =
    useState<Record<string, boolean>>(loadCollapsedGroups);

  const toggleGroup = (key: string, current: boolean) => {
    setGroupCollapsed((prev) => {
      const next = { ...prev, [key]: !current };
      try {
        localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  return (
    <nav aria-label={t("nav.label")} className="flex flex-col gap-space-3 p-space-2">
      {groups.map((group, gi) => {
        const items = group.items.filter(visible);
        if (!items.length) return null;
        const groupKey = group.heading ?? String(gi);
        const isGroupCollapsed =
          !collapsed &&
          Boolean(group.heading) &&
          (groupCollapsed[groupKey] ?? Boolean(group.defaultCollapsed));

        return (
          <div key={groupKey} className="flex flex-col gap-0.5">
            {group.heading && !collapsed && (
              <button
                type="button"
                aria-expanded={!isGroupCollapsed}
                onClick={() => toggleGroup(groupKey, isGroupCollapsed)}
                className="flex min-h-control-md md:min-h-7 items-center justify-between rounded-md px-space-3 py-space-1 text-left hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-focus-ring cursor-pointer"
              >
                <span className="flex items-center gap-1.5 overline text-ink-muted">
                  {isGroupCollapsed ? (
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronDown
                      className="h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  )}
                  <span>{t(`nav.${group.heading}`)}</span>
                </span>
                {group.heading === "platform" ? (
                  <Badge tone="brand" dot={false}>
                    {t("nav.platform")}
                  </Badge>
                ) : null}
              </button>
            )}
            {!isGroupCollapsed &&
              items.map((item) => {
                const Icon = item.icon;
                const label = t(`nav.${item.key}`);
                return item.to ? (
                  <NavLink
                    key={`${groupKey}-${item.key}-${item.to}`}
                    to={item.to}
                    end={item.to === "/" || item.to === "/account" || item.to === "/platform"}
                    onClick={onNavigate}
                    title={collapsed ? label : undefined}
                    className={({ isActive }) =>
                      cn(
                        "flex items-center gap-space-3 rounded-md px-space-3 min-h-control-md md:min-h-control-sm py-space-1 body transition-colors duration-150",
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
                ) : null;
              })}
          </div>
        );
      })}
    </nav>
  );
}
