import type { WalletEntry } from "@prisma/client";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor, SYSTEM_ACTOR } from "../outbox.ts";
import { clearEntitlementCache } from "./cache.ts";
import { platformBillingConfig } from "./config.ts";

/**
 * The wallet: an append-only ledger (the database refuses changes). The balance is always the
 * sum of the entries. Every write takes a per-company lock, so two writers never both pass the
 * floor check. Entries are idempotent by (source type, source id, kind).
 */

const lockWallet = (tx: TenantTx, orgId: string) =>
  tx.$executeRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`wallet:${orgId}`}, 7))`;

export async function walletBalance(tx: TenantTx, orgId: string): Promise<bigint> {
  const rows = await tx.$queryRaw<Array<{ balance: bigint | null }>>`
    SELECT COALESCE(SUM(CASE WHEN kind = 'CREDIT' THEN amount_minor ELSE -amount_minor END), 0)::bigint AS balance
      FROM wallet_entries WHERE organization_id = ${orgId}::uuid`;
  return rows[0]?.balance ?? 0n;
}

export interface WalletWrite {
  orgId: string;
  amountMinor: bigint;
  reason: string;
  sourceType: string;
  sourceId: string;
  note?: string | null;
  actor?: EventActor;
  createdByUserId?: string | null;
}

async function existing(tx: TenantTx, w: WalletWrite, kind: "CREDIT" | "DEBIT") {
  return tx.walletEntry.findUnique({
    where: {
      organizationId_sourceType_sourceId_kind: {
        organizationId: w.orgId,
        sourceType: w.sourceType,
        sourceId: w.sourceId,
        kind,
      },
    },
  });
}

/** Adds money to the wallet (top-up after a verified payment, staff credit, refund, trial). */
export async function creditWallet(
  tx: TenantTx,
  w: WalletWrite,
): Promise<{ entry: WalletEntry; created: boolean }> {
  if (w.amountMinor <= 0n) throw new RangeError("credit must be positive");
  await lockWallet(tx, w.orgId);
  const found = await existing(tx, w, "CREDIT");
  if (found) return { entry: found, created: false };
  const entry = await tx.walletEntry.create({
    data: {
      organizationId: w.orgId,
      kind: "CREDIT",
      amountMinor: w.amountMinor,
      reason: w.reason,
      sourceType: w.sourceType,
      sourceId: w.sourceId,
      note: w.note ?? null,
      createdByUserId: w.createdByUserId ?? null,
    },
  });
  await emitEvent(tx, {
    type: "wallet.credited",
    organizationId: w.orgId,
    payload: {
      entryId: entry.id,
      amountMinor: String(w.amountMinor),
      reason: w.reason.slice(0, 40),
    },
    actor: w.actor ?? SYSTEM_ACTOR,
    entity: { type: "wallet_entry", id: entry.id },
    idempotencyKey: `wallet.credited:${entry.id}`,
  });
  await tx.billingAccount.updateMany({
    where: { organizationId: w.orgId },
    data: { lowBalanceAlertAt: null, walletEmptyAlertAt: null },
  });
  clearEntitlementCache(w.orgId);
  return { entry, created: true };
}

export type DebitResult =
  | { ok: true; entry: WalletEntry | null; balanceMinor: bigint }
  | { ok: false; reason: "WALLET_EMPTY"; balanceMinor: bigint };

/**
 * Takes a pass-through cost from the wallet. `floor` says how far below zero this debit may go:
 * "ZERO" (marketing, campaigns, AI calls) or "GRACE" (one-to-one service messages, down to the
 * grace credit). The floor is never crossed: the debit is refused instead.
 */
export async function debitWallet(
  tx: TenantTx,
  w: WalletWrite & { floor: "ZERO" | "GRACE" },
): Promise<DebitResult> {
  if (w.amountMinor < 0n) throw new RangeError("debit must not be negative");
  await lockWallet(tx, w.orgId);
  const balance = await walletBalance(tx, w.orgId);
  if (w.amountMinor === 0n) return { ok: true, entry: null, balanceMinor: balance };
  const found = await existing(tx, w, "DEBIT");
  if (found) return { ok: true, entry: found, balanceMinor: balance };
  const config = await platformBillingConfig(tx);
  const floor = w.floor === "GRACE" ? -config.graceCreditMinor : 0n;
  const after = balance - w.amountMinor;
  if (after < floor) return { ok: false, reason: "WALLET_EMPTY", balanceMinor: balance };
  const entry = await tx.walletEntry.create({
    data: {
      organizationId: w.orgId,
      kind: "DEBIT",
      amountMinor: w.amountMinor,
      reason: w.reason,
      sourceType: w.sourceType,
      sourceId: w.sourceId,
      note: w.note ?? null,
    },
  });
  await emitEvent(tx, {
    type: "wallet.debited",
    organizationId: w.orgId,
    payload: {
      entryId: entry.id,
      amountMinor: String(w.amountMinor),
      reason: w.reason.slice(0, 40),
    },
    actor: w.actor ?? SYSTEM_ACTOR,
    entity: { type: "wallet_entry", id: entry.id },
    idempotencyKey: `wallet.debited:${entry.id}`,
  });
  // Low and empty alerts, once each until the next credit.
  const crossedLow = balance >= config.lowBalanceMinor && after < config.lowBalanceMinor;
  const crossedEmpty = balance > 0n && after <= 0n;
  if (crossedLow || crossedEmpty) {
    await emitEvent(tx, {
      type: "wallet.low",
      organizationId: w.orgId,
      payload: { balanceMinor: String(after), empty: after <= 0n },
      actor: SYSTEM_ACTOR,
      entity: { type: "wallet", id: w.orgId },
      idempotencyKey: `wallet.low:${entry.id}`,
    });
  }
  if (crossedEmpty) clearEntitlementCache(w.orgId);
  return { ok: true, entry, balanceMinor: after };
}

/** Gives back a debit whose message was never sent (blocked or failed before the provider). */
export async function refundDebit(
  tx: TenantTx,
  input: { orgId: string; sourceType: string; sourceId: string; reason?: string },
): Promise<boolean> {
  const debit = await tx.walletEntry.findUnique({
    where: {
      organizationId_sourceType_sourceId_kind: {
        organizationId: input.orgId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        kind: "DEBIT",
      },
    },
  });
  if (!debit) return false;
  const { created } = await creditWallet(tx, {
    orgId: input.orgId,
    amountMinor: debit.amountMinor,
    reason: input.reason ?? "REFUND_NOT_SENT",
    sourceType: input.sourceType,
    sourceId: input.sourceId,
  });
  return created;
}
