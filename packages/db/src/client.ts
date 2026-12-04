import type { Prisma } from "@prisma/client";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";

/**
 * A Prisma transaction that is scoped to one company (organization).
 * Only obtainable through withOrg / withContext, so code that receives a
 * TenantTx knows Row-Level Security is set up for the right company.
 */
export type TenantTx = Prisma.TransactionClient & { readonly __tenant: unique symbol };

export interface TenantContext {
  /** The company whose data may be read or written. */
  orgId: string;
  /** Optional: the signed-in person. Lets a user see their own user row. */
  userId?: string | null;
}

export interface Db {
  /**
   * Raw client. Queries on company tables made with it (outside withOrg)
   * return nothing, because Row-Level Security finds no company set.
   */
  readonly prisma: PrismaClient;
  /** Runs fn in a transaction where only `orgId`'s rows are visible. */
  withOrg<T>(orgId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  /** Like withOrg, also setting the current user. */
  withContext<T>(context: TenantContext, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  disconnect(): Promise<void>;
}

const uuid = z.uuid();

export interface CreateDbOptions {
  url: string;
  poolSize?: number;
  /** Max time (ms) one withOrg transaction may run. */
  transactionTimeoutMs?: number;
}

export function createDb(options: CreateDbOptions): Db {
  const url = new URL(options.url);
  if (options.poolSize) url.searchParams.set("connection_limit", String(options.poolSize));
  const prisma = new PrismaClient({ datasourceUrl: url.toString(), log: ["warn"] });
  const timeout = options.transactionTimeoutMs ?? 15_000;

  const withContext: Db["withContext"] = async (context, fn) => {
    // Validate first: a bad value must never reach the database setting.
    const orgId = uuid.parse(context.orgId);
    const userId = context.userId ? uuid.parse(context.userId) : "";
    return prisma.$transaction(
      async (tx) => {
        // set_config(..., true) == SET LOCAL: reset automatically when the transaction ends,
        // so a pooled connection never keeps another company's context.
        await tx.$queryRaw`SELECT set_config('app.org_id', ${orgId}, true), set_config('app.user_id', ${userId}, true)`;
        return fn(tx as TenantTx);
      },
      { timeout, maxWait: 5_000 },
    );
  };

  return {
    prisma,
    withContext,
    withOrg: (orgId, fn) => withContext({ orgId }, fn),
    disconnect: () => prisma.$disconnect(),
  };
}
