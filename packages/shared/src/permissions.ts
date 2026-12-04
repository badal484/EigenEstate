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
  "billing.view",
  "privacy.view",
  "privacy.export.request",
  "privacy.deletion.request",
  "support_access.manage",
  // Placeholders for Prompt 3 (CRM): "own" means only records assigned to the person.
  "crm.records.view_all",
  "crm.records.view_own",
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
  ADMIN: without("ownership.transfer", "privacy.deletion.request", "crm.records.view_own"),
  MANAGER: ["org.view", "team.view", "team.invite", "crm.records.view_all"],
  AGENT: ["org.view", "team.view", "crm.records.view_own"],
  CHANNEL_PARTNER: ["org.view", "crm.records.view_own"],
  VIEWER: ["org.view", "team.view", "crm.records.view_all"],
};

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
