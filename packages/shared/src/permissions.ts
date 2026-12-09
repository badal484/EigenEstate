import { MEMBERSHIP_ROLES, type MembershipRole } from "./roles.ts";

/**
 * Named permissions. Code checks permissions, never role names
 * (see docs/permissions.md for the plain-English version of this matrix).
 */
export const PERMISSIONS = [
  "org.view",
  "org.edit",
  "onboarding.manage",
  "team.view",
  "team.invite",
  "team.manage",
  "ownership.transfer",
  "settings.security.view",
  "settings.security.edit",
  "audit.view",
  // Billing (Prompt 9): see plans, usage, wallet and invoices; choose a plan, pay, top up.
  "billing.view",
  "billing.manage",
  "privacy.view",
  "privacy.export.request",
  "privacy.deletion.request",
  "support_access.manage",
  // CRM visibility (enforced by the database, see docs/permissions.md):
  // view_all = every record of the company (managers: possibly only their teams),
  // view_own = only records assigned to / sourced by the person (or their partner firm).
  "crm.records.view_all",
  "crm.records.view_own",
  // CRM
  "crm.contacts.view",
  "crm.contacts.edit",
  "crm.contacts.merge",
  "crm.assign",
  "crm.consent.record",
  "crm.consent.on_add",
  "crm.suppression.manage",
  "crm.deals.view",
  "crm.deals.edit",
  "crm.import",
  "crm.export",
  "crm.export.full",
  "crm.settings.manage",
  "teams.manage",
  // Properties, holds and bookings
  "properties.view",
  "properties.edit",
  "prices.manage",
  "units.hold",
  "bookings.create",
  "bookings.cancel",
  "bookings.payments.record",
  // Channel partners
  "partners.view",
  "partners.manage",
  "leads.register",
  // Notification hub: messages, templates, channels and the shared inbox
  "messages.view",
  "messages.send",
  "templates.manage",
  "templates.approve",
  "channels.manage",
  "inbox.view",
  "inbox.reply",
  "inbox.assign",
  // AI advisor
  "advisor.manage",
  "advisor.knowledge.manage",
  "advisor.playground",
  "advisor.review",
  "advisor.dashboard.view",
  // Voice advisor
  "voice.manage",
  "voice.calls.view",
  "voice.call",
  "voice.test",
  // Campaigns and follow-up journeys
  "campaigns.view",
  "campaigns.manage",
  "campaigns.approve",
  "campaigns.export",
  "audiences.manage",
  "journeys.manage",
  "journeys.migrate",
  "outbound.settings",
  // Documents, deadlines and brokerage (Prompt 8)
  "documents.view",
  "documents.upload",
  "documents.review",
  "documents.view_identity",
  "deadlines.manage",
  "brokerage.view",
  "brokerage.manage",
  // Support for our customers, the buyers' service desk and dashboards (Prompt 10)
  "support.tickets.view",
  "support.tickets.create",
  "service_desk.view",
  "service_desk.manage",
  "snags.manage",
  "reports.view",
  "reports.export",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Higher number = more authority. Used for "at or below my level" rules. */
export const ROLE_LEVEL: Record<MembershipRole, number> = {
  OWNER: 60,
  ADMIN: 50,
  MANAGER: 40,
  AGENT: 30,
  CHANNEL_PARTNER: 20,
  VIEWER: 10,
};

const ALL = PERMISSIONS;
const without = (...excluded: Permission[]) => ALL.filter((p) => !excluded.includes(p));

/** The one permission matrix. */
export const ROLE_PERMISSIONS: Record<MembershipRole, readonly Permission[]> = {
  OWNER: ALL.filter((p) => p !== "crm.records.view_own"),
  ADMIN: without(
    "ownership.transfer",
    "privacy.deletion.request",
    // "Leads we add are consented" is the company's legal confirmation: the owner's call.
    "crm.consent.on_add",
    "crm.records.view_own",
    // Billing belongs to the owner by default (it decides money).
    "billing.view",
    "billing.manage",
  ),
  MANAGER: [
    "org.view",
    "team.view",
    "team.invite",
    "crm.records.view_all",
    "crm.contacts.view",
    "crm.contacts.edit",
    "crm.contacts.merge",
    "crm.assign",
    "crm.consent.record",
    "crm.suppression.manage",
    "crm.deals.view",
    "crm.deals.edit",
    "crm.import",
    "crm.export",
    "properties.view",
    "properties.edit",
    "units.hold",
    "bookings.create",
    "bookings.cancel",
    "partners.view",
    "partners.manage",
    "leads.register",
    "messages.view",
    "messages.send",
    "templates.manage",
    "inbox.view",
    "inbox.reply",
    "inbox.assign",
    "advisor.knowledge.manage",
    "advisor.playground",
    "advisor.review",
    "advisor.dashboard.view",
    "voice.calls.view",
    "voice.call",
    "bookings.payments.record",
    "campaigns.view",
    "campaigns.manage",
    "campaigns.export",
    "audiences.manage",
    "journeys.manage",
    "documents.view",
    "documents.upload",
    "documents.review",
    "deadlines.manage",
    "brokerage.view",
    "brokerage.manage",
    "support.tickets.view",
    "support.tickets.create",
    "service_desk.view",
    "service_desk.manage",
    "snags.manage",
    "reports.view",
    "reports.export",
  ],
  AGENT: [
    "org.view",
    "team.view",
    "crm.records.view_own",
    "crm.contacts.view",
    "crm.contacts.edit",
    "crm.consent.record",
    "crm.deals.view",
    "crm.deals.edit",
    "properties.view",
    "units.hold",
    "bookings.create",
    "partners.view",
    "messages.view",
    "messages.send",
    "inbox.view",
    "inbox.reply",
    "advisor.review",
    "voice.calls.view",
    "voice.call",
    "campaigns.view",
    "audiences.manage",
    "documents.view",
    "documents.upload",
    "documents.review",
    "deadlines.manage",
    "support.tickets.view",
    "support.tickets.create",
    "service_desk.view",
    "service_desk.manage",
    "snags.manage",
    "reports.view",
  ],
  CHANNEL_PARTNER: [
    "org.view",
    "crm.records.view_own",
    "crm.contacts.view",
    "crm.deals.view",
    "properties.view",
    "leads.register",
    "documents.view",
    "documents.upload",
    "brokerage.view",
    "reports.view",
  ],
  VIEWER: [
    "org.view",
    "team.view",
    "crm.records.view_all",
    "crm.contacts.view",
    "crm.deals.view",
    "properties.view",
    "partners.view",
    "messages.view",
    "inbox.view",
    "advisor.dashboard.view",
    "voice.calls.view",
    "campaigns.view",
    "documents.view",
    "brokerage.view",
    "support.tickets.view",
    "service_desk.view",
    "reports.view",
  ],
};

/** Eigen Estate staff roles and what each may do in the platform area (Prompt 10). */
export const PLATFORM_STAFF_ROLES = [
  "SUPER_ADMIN",
  "SUPPORT_LEAD",
  "SUPPORT_AGENT",
  "HELP_EDITOR",
] as const;
export type PlatformStaffRole = (typeof PLATFORM_STAFF_ROLES)[number];

export const PLATFORM_PERMISSIONS = [
  "platform.support.agent",
  "platform.support.lead",
  "platform.helpcentre.manage",
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformStaffRole, readonly PlatformPermission[]> = {
  SUPER_ADMIN: PLATFORM_PERMISSIONS,
  SUPPORT_LEAD: ["platform.support.agent", "platform.support.lead", "platform.helpcentre.manage"],
  SUPPORT_AGENT: ["platform.support.agent"],
  HELP_EDITOR: ["platform.helpcentre.manage"],
};

export function hasPlatformPermission(
  role: PlatformStaffRole | null | undefined,
  permission: PlatformPermission,
): boolean {
  return Boolean(role && PLATFORM_ROLE_PERMISSIONS[role].includes(permission));
}

export function hasPermission(role: MembershipRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function permissionsFor(role: MembershipRole): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

/** A person may give (invite or change to) only roles at or below their own level. */
export function canAssignRole(actorRole: MembershipRole, targetRole: MembershipRole): boolean {
  return ROLE_LEVEL[targetRole] <= ROLE_LEVEL[actorRole];
}

/** A person may manage (change, deactivate, remove) only members at or below their own level. */
export function canManageMember(actorRole: MembershipRole, memberRole: MembershipRole): boolean {
  return ROLE_LEVEL[memberRole] <= ROLE_LEVEL[actorRole];
}

/** Roles sorted from most to least authority. */
export const ROLES_BY_LEVEL: MembershipRole[] = [...MEMBERSHIP_ROLES].sort(
  (a, b) => ROLE_LEVEL[b] - ROLE_LEVEL[a],
);

/** Plain-text table of the matrix (used by tests and docs). */
export function renderPermissionMatrix(): string {
  const roles = ROLES_BY_LEVEL;
  const width = Math.max(...PERMISSIONS.map((p) => p.length));
  const header = `${"permission".padEnd(width)} | ${roles.map((r) => r.padEnd(15)).join(" | ")}`;
  const rows = PERMISSIONS.map(
    (p) =>
      `${p.padEnd(width)} | ${roles.map((r) => (hasPermission(r, p) ? "yes" : "-").padEnd(15)).join(" | ")}`,
  );
  return [header, ...rows].map((l) => l.trimEnd()).join("\n");
}
