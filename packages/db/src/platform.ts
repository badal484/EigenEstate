import type { Db } from "./client.ts";

/**
 * Platform area (Eigen Estate staff). The only cross-company reads, each through a
 * narrow database function that checks the caller is staff and writes a platform
 * audit entry. Call them with the staff member's user context (db.withUser).
 */
type Tx = Parameters<Parameters<Db["withUser"]>[1]>[0];

export interface PlatformOrganizationRow {
  id: string;
  name: string;
  type: string;
  city: string | null;
  state: string | null;
  status: string;
  createdAt: Date;
  memberCount: number;
}

export async function platformListOrganizations(
  tx: Tx,
  input: { search?: string; limit: number; offset: number },
): Promise<{ items: PlatformOrganizationRow[]; total: number }> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      name: string;
      type: string;
      city: string | null;
      state: string | null;
      status: string;
      created_at: Date;
      member_count: bigint;
      total: bigint;
    }>
  >`SELECT * FROM platform_list_organizations(${input.search ?? null}, ${input.limit}::int, ${input.offset}::int)`;
  return {
    total: Number(rows[0]?.total ?? 0n),
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      city: r.city,
      state: r.state,
      status: r.status,
      createdAt: r.created_at,
      memberCount: Number(r.member_count),
    })),
  };
}

export interface PlatformOrganizationSummary {
  id: string;
  name: string;
  slug: string;
  type: string;
  city: string | null;
  state: string | null;
  status: string;
  defaultLocale: string;
  createdAt: Date;
  suspendedAt: Date | null;
  suspendedReason: string | null;
  memberCount: number;
  ownerCount: number;
  pendingInvites: number;
  supportAccessUntil: Date | null;
}

export async function platformOrganizationSummary(
  tx: Tx,
  organizationId: string,
): Promise<PlatformOrganizationSummary | null> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      name: string;
      slug: string;
      type: string;
      city: string | null;
      state: string | null;
      status: string;
      default_locale: string;
      created_at: Date;
      suspended_at: Date | null;
      suspended_reason: string | null;
      member_count: bigint;
      owner_count: bigint;
      pending_invites: bigint;
      support_access_until: Date | null;
    }>
  >`SELECT * FROM platform_organization_summary(${organizationId}::uuid)`;
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    type: r.type,
    city: r.city,
    state: r.state,
    status: r.status,
    defaultLocale: r.default_locale,
    createdAt: r.created_at,
    suspendedAt: r.suspended_at,
    suspendedReason: r.suspended_reason,
    memberCount: Number(r.member_count),
    ownerCount: Number(r.owner_count),
    pendingInvites: Number(r.pending_invites),
    supportAccessUntil: r.support_access_until,
  };
}

/** Suspends or reactivates a company. Returns false if it already had that status. */
export async function platformSetOrganizationStatus(
  tx: Tx,
  input: { organizationId: string; status: "ACTIVE" | "SUSPENDED"; reason?: string | null },
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ changed: boolean }>>`
    SELECT platform_set_organization_status(${input.organizationId}::uuid, ${input.status}, ${input.reason ?? null}) AS changed`;
  return rows[0]?.changed ?? false;
}

export async function platformRecentSignups(tx: Tx, limit = 20) {
  const rows = await tx.$queryRaw<
    Array<{
      user_id: string;
      name: string;
      email: string;
      created_at: Date;
      email_verified_at: Date | null;
      company_count: bigint;
    }>
  >`SELECT * FROM platform_recent_signups(${limit}::int)`;
  return rows.map((r) => ({
    userId: r.user_id,
    name: r.name,
    email: r.email,
    createdAt: r.created_at,
    emailVerifiedAt: r.email_verified_at,
    companyCount: Number(r.company_count),
  }));
}

export async function platformFailedEvents(tx: Tx, limit = 20) {
  const rows = await tx.$queryRaw<
    Array<{
      event_id: string;
      organization_id: string | null;
      organization_name: string | null;
      type: string;
      attempts: number;
      last_error: string | null;
      failed_at: Date;
    }>
  >`SELECT * FROM platform_failed_events(${limit}::int)`;
  return rows.map((r) => ({
    eventId: r.event_id,
    organizationId: r.organization_id,
    organizationName: r.organization_name,
    type: r.type,
    attempts: r.attempts,
    lastError: r.last_error,
    failedAt: r.failed_at,
  }));
}
