import { type Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

/**
 * A Prisma transaction with the database context set (company, person, actor).
 * Only obtainable through the with* functions below.
 */
export type TenantTx = Prisma.TransactionClient & { readonly __tenant: unique symbol };

/**
 * Who is acting. The database checks this on every company row:
 *  - member:  a person working in a company; must be an ACTIVE member of an ACTIVE company
 *  - support: Eigen Estate staff; needs an active support-access grant from the company
 *  - user:    a person outside any company (own profile, sessions, two-step login)
 *  - system:  the worker and trusted internal steps (creating a company, accepting an invite)
 *  - advisor: the AI property advisor's tools: one company, one contact (or none for an
 *             anonymous visitor) and one advisor session; sees that contact's records and the
 *             company's public catalogue only (enforced by RLS, see the advisor migration)
 */
export type Actor = "member" | "support" | "user" | "system" | "advisor";

export interface TenantContext {
  actor: Actor;
  /** Company whose rows may be used (required for member and support). */
  orgId?: string | null;
  /** Person acting (required for member, support and user). */
  userId?: string | null;
  /** Advisor only: the contact the conversation is about (null: anonymous visitor). */
  contactId?: string | null;
  /** Advisor only: the advisor session (required). */
  advisorSessionId?: string | null;
}

export interface Db {
  /**
   * Raw client. Queries on company or personal tables made with it return nothing,
   * because Row-Level Security finds no context set.
   */
  readonly prisma: PrismaClient;
  /** System work inside one company (worker, seed, trusted internal steps). */
  withOrg<T>(orgId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  /** A person working in a company. The database refuses rows unless they are an active member. */
  withMember<T>(
    ctx: { orgId: string; userId: string },
    fn: (tx: TenantTx) => Promise<T>,
  ): Promise<T>;
  /** Eigen Estate staff viewing a company. The database refuses rows without an active grant. */
  withSupport<T>(
    ctx: { orgId: string; adminUserId: string },
    fn: (tx: TenantTx) => Promise<T>,
  ): Promise<T>;
  /** A person outside any company (their own sessions, profile, two-step settings). */
  withUser<T>(userId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  /** The AI advisor's tools: one company, one contact (or none) and one advisor session. */
  withAdvisor<T>(
    ctx: { orgId: string; contactId: string | null; sessionId: string },
    fn: (tx: TenantTx) => Promise<T>,
  ): Promise<T>;
  withContext<T>(context: TenantContext, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  disconnect(): Promise<void>;
}

const uuid = z.uuid();

export interface CreateDbOptions {
  url: string;
  poolSize?: number;
  /** Max time (ms) one transaction may run. */
  transactionTimeoutMs?: number;
}

export function createDb(options: CreateDbOptions): Db {
  const url = new URL(options.url);
  if (options.poolSize) url.searchParams.set("connection_limit", String(options.poolSize));
  const prisma = new PrismaClient({ datasourceUrl: url.toString(), log: ["warn"] });
  const timeout = options.transactionTimeoutMs ?? 15_000;

  const withContext: Db["withContext"] = async (context, fn) => {
    // Validate first: a bad value must never reach the database setting.
    const orgId = context.orgId ? uuid.parse(context.orgId) : "";
    const userId = context.userId ? uuid.parse(context.userId) : "";
    if ((context.actor === "member" || context.actor === "support") && (!orgId || !userId)) {
      throw new Error(`${context.actor} context needs both orgId and userId`);
    }
    if (context.actor === "user" && !userId) throw new Error("user context needs userId");
    if (context.actor === "system" && !orgId && !userId) {
      throw new Error("system context needs orgId or userId");
    }
    const contactId =
      context.actor === "advisor" && context.contactId ? uuid.parse(context.contactId) : "";
    const advisorSessionId =
      context.actor === "advisor" && context.advisorSessionId
        ? uuid.parse(context.advisorSessionId)
        : "";
    if (context.actor === "advisor" && (!orgId || !advisorSessionId || userId)) {
      throw new Error("advisor context needs orgId and advisorSessionId, and no userId");
    }
    return prisma.$transaction(
      async (tx) => {
        // set_config(..., true) == SET LOCAL: reset automatically when the transaction ends,
        // so a pooled connection never keeps another company's context.
        await tx.$queryRaw`SELECT set_config('app.org_id', ${orgId}, true),
                                  set_config('app.user_id', ${userId}, true),
                                  set_config('app.actor', ${context.actor}, true),
                                  set_config('app.contact_id', ${contactId}, true),
                                  set_config('app.advisor_session_id', ${advisorSessionId}, true)`;
        if (orgId) {
          // The person's CRM visibility (ALL, TEAM, OWN, PARTNER), computed by the database
          // from their membership. Kept as a setting for logs and for crmScope(); the RLS
          // policies always recompute it, so this value can never widen what is visible.
          await tx.$queryRaw`SELECT set_config('app.crm_scope', app_crm_scope(), true)`;
        }
        return fn(tx as TenantTx);
      },
      { timeout, maxWait: 5_000 },
    );
  };

  return {
    prisma,
    withContext,
    withOrg: (orgId, fn) => withContext({ actor: "system", orgId }, fn),
    withMember: ({ orgId, userId }, fn) => withContext({ actor: "member", orgId, userId }, fn),
    withSupport: ({ orgId, adminUserId }, fn) =>
      withContext({ actor: "support", orgId, userId: adminUserId }, fn),
    withUser: (userId, fn) => withContext({ actor: "user", userId }, fn),
    withAdvisor: ({ orgId, contactId, sessionId }, fn) =>
      withContext({ actor: "advisor", orgId, contactId, advisorSessionId: sessionId }, fn),
    disconnect: () => prisma.$disconnect(),
  };
}

/** The current person's CRM visibility in this transaction: ALL, TEAM, OWN, PARTNER or NONE. */
export async function crmScope(
  tx: TenantTx,
): Promise<"ALL" | "TEAM" | "OWN" | "PARTNER" | "ADVISOR" | "NONE"> {
  const rows = await tx.$queryRaw<Array<{ scope: string }>>`
    SELECT coalesce(nullif(current_setting('app.crm_scope', true), ''), 'NONE') AS scope`;
  return (rows[0]?.scope ?? "NONE") as "ALL" | "TEAM" | "OWN" | "PARTNER" | "ADVISOR" | "NONE";
}

/**
 * Inside an advisor transaction, runs ONE trusted step with system rights (same company,
 * same transaction), then returns to the advisor's limited scope. Used only for steps the
 * advisor's own view must not decide: the notification hub (canContact must see
 * suppressions and quiet-hour settings), team alerts and outbox events. The tool code
 * chooses these steps; the model never does. A guard test lists the files allowed to call it.
 */
export async function asSystemStep<T>(tx: TenantTx, fn: () => Promise<T>): Promise<T> {
  const rows = await tx.$queryRaw<Array<{ actor: string }>>`
    SELECT current_setting('app.actor', true) AS actor`;
  if (rows[0]?.actor !== "advisor")
    throw new Error("asSystemStep is only for advisor transactions");
  await tx.$queryRaw`SELECT set_config('app.actor', 'system', true)`;
  try {
    return await fn();
  } finally {
    await tx.$queryRaw`SELECT set_config('app.actor', 'advisor', true)`;
  }
}
