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

/** Staff "Today" totals across companies (numbers only; test calls left out). */
export interface PlatformToday {
  reachedToday: number;
  machineToday: number;
  noAnswerToday: number;
  failedToday: number;
  callbacksToday: number;
  visitsToday: number;
  liveNow: number;
  aiCostPaiseToday: bigint;
  moneyInPaiseMonth: bigint;
  invoicesMonth: number;
  ticketsWaiting: number;
}

export async function platformToday(tx: Tx): Promise<PlatformToday> {
  const rows = await tx.$queryRaw<Array<Record<string, bigint>>>`SELECT * FROM platform_today()`;
  const r = rows[0] ?? {};
  const n = (k: string) => Number(r[k] ?? 0n);
  return {
    reachedToday: n("reached_today"),
    machineToday: n("machine_today"),
    noAnswerToday: n("no_answer_today"),
    failedToday: n("failed_today"),
    callbacksToday: n("callbacks_today"),
    visitsToday: n("visits_today"),
    liveNow: n("live_now"),
    aiCostPaiseToday: r.ai_cost_paise_today ?? 0n,
    moneyInPaiseMonth: r.money_in_paise_month ?? 0n,
    invoicesMonth: n("invoices_month"),
    ticketsWaiting: n("tickets_waiting"),
  };
}

/** One company's numbers for staff (counts and money only, never its records). */
export interface PlatformCompanyStats {
  organizationId: string;
  name: string;
  type: string;
  city: string | null;
  status: string;
  createdAt: Date;
  billingStatus: string | null;
  trialEndsAt: Date | null;
  planName: Record<string, string> | null;
  walletPaise: bigint;
  unpaidPaise: bigint;
  callsToday: number;
  calls7d: number;
  calls30d: number;
  reached30d: number;
  machine30d: number;
  noAnswer30d: number;
  failed30d: number;
  callbacks30d: number;
  visits30d: number;
  phoneCostPaise30d: bigint;
  aiCostPaise30d: bigint;
  contacts: number;
  members: number;
  lastActiveAt: Date | null;
  lastCallAt: Date | null;
  numbersActive: number;
  numbersDeclared: number;
  whatsappConnected: boolean;
  emailConnected: boolean;
}

/** Every company (orgId null, at most 500) or one company, with its numbers. Audited. */
export async function platformCompanyStats(
  tx: Tx,
  orgId: string | null,
): Promise<PlatformCompanyStats[]> {
  const rows = await tx.$queryRaw<Array<Record<string, unknown>>>`
    SELECT * FROM platform_company_stats(${orgId}::uuid)`;
  const n = (v: unknown) => Number((v as bigint | null) ?? 0n);
  const b = (v: unknown) => (v as bigint | null) ?? 0n;
  return rows.map((r) => ({
    organizationId: r.organization_id as string,
    name: r.name as string,
    type: r.type as string,
    city: (r.city as string | null) ?? null,
    status: r.status as string,
    createdAt: r.created_at as Date,
    billingStatus: (r.billing_status as string | null) ?? null,
    trialEndsAt: (r.trial_ends_at as Date | null) ?? null,
    planName: (r.plan_name as Record<string, string> | null) ?? null,
    walletPaise: b(r.wallet_paise),
    unpaidPaise: b(r.unpaid_paise),
    callsToday: n(r.calls_today),
    calls7d: n(r.calls_7d),
    calls30d: n(r.calls_30d),
    reached30d: n(r.reached_30d),
    machine30d: n(r.machine_30d),
    noAnswer30d: n(r.no_answer_30d),
    failed30d: n(r.failed_30d),
    callbacks30d: n(r.callbacks_30d),
    visits30d: n(r.visits_30d),
    phoneCostPaise30d: b(r.phone_cost_paise_30d),
    aiCostPaise30d: b(r.ai_cost_paise_30d),
    contacts: n(r.contacts),
    members: n(r.members),
    lastActiveAt: (r.last_active_at as Date | null) ?? null,
    lastCallAt: (r.last_call_at as Date | null) ?? null,
    numbersActive: n(r.numbers_active),
    numbersDeclared: n(r.numbers_declared),
    whatsappConnected: Boolean(r.whatsapp_connected),
    emailConnected: Boolean(r.email_connected),
  }));
}
