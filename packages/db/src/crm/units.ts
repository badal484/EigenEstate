import type { UnitStatus } from "@eigen/shared";
import type { Db, TenantTx } from "../client.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { CrmError } from "./errors.ts";

type Reason = "MANUAL" | "HOLD" | "HOLD_RELEASED" | "HOLD_EXPIRED" | "BOOKING" | "CANCELLATION";

/** Locks a unit row for the rest of the transaction (SELECT ... FOR UPDATE). */
export async function lockUnit(tx: TenantTx, unitId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string; status: UnitStatus; version: number }>>`
    SELECT id, status::text AS status, version FROM units WHERE id = ${unitId}::uuid FOR UPDATE`;
  const unit = rows[0];
  if (!unit) throw new CrmError("NOT_FOUND");
  return unit;
}

/** Changes a unit's status if it is still `from` (optimistic check) and announces it. */
export async function setUnitStatus(
  tx: TenantTx,
  orgId: string,
  unitId: string,
  from: UnitStatus | UnitStatus[],
  to: UnitStatus,
  reason: Reason,
  actor: EventActor,
) {
  const allowed = Array.isArray(from) ? from : [from];
  const unit = await lockUnit(tx, unitId);
  if (!allowed.includes(unit.status))
    throw new CrmError("UNIT_NOT_AVAILABLE", { status: unit.status });
  if (unit.status === to) return;
  const updated = await tx.unit.updateMany({
    where: { id: unitId, version: unit.version },
    data: { status: to, version: { increment: 1 } },
  });
  if (updated.count !== 1) throw new CrmError("VERSION_CONFLICT");
  await emitEvent(tx, {
    type: "unit.status_changed",
    organizationId: orgId,
    payload: { unitId, from: unit.status, to, reason },
    actor,
  });
}

/**
 * Ends a hold whose time is up (worker). Idempotent: does nothing if the hold is no longer
 * active. The unit goes back to AVAILABLE if it is still ON_HOLD.
 */
export async function expireHold(tx: TenantTx, orgId: string, holdId: string): Promise<boolean> {
  const ended = await tx.hold.updateMany({
    where: { id: holdId, status: "ACTIVE", expiresAt: { lte: new Date() } },
    data: { status: "EXPIRED", endedAt: new Date() },
  });
  if (ended.count !== 1) return false;
  const hold = await tx.hold.findUniqueOrThrow({ where: { id: holdId } });
  const unit = await lockUnit(tx, hold.unitId);
  if (unit.status === "ON_HOLD") {
    await setUnitStatus(tx, orgId, hold.unitId, "ON_HOLD", "AVAILABLE", "HOLD_EXPIRED", {
      type: "SYSTEM",
    });
  }
  await emitEvent(tx, {
    type: "hold.expired",
    organizationId: orgId,
    payload: { holdId, unitId: hold.unitId },
    idempotencyKey: `hold.expired:${holdId}`,
  });
  return true;
}

export interface CrmReconciliationIssue {
  check:
    | "UNIT_ON_HOLD_WITHOUT_HOLD"
    | "UNIT_BOOKED_WITHOUT_BOOKING"
    | "BOOKING_UNIT_NOT_BOOKED"
    | "HOLD_OVERDUE"
    | "IMPORT_STUCK";
  organizationId: string;
  entityId: string;
}

/** CRM consistency problems across companies (ids only), for the nightly reconciliation. */
export async function crmReconciliationReport(
  db: Db,
  limit = 500,
): Promise<CrmReconciliationIssue[]> {
  const rows = await db.prisma.$queryRaw<
    Array<{ check_name: string; organization_id: string; entity_id: string }>
  >`SELECT * FROM crm_reconciliation_report(${limit}::int)`;
  return rows.map((r) => ({
    check: r.check_name as CrmReconciliationIssue["check"],
    organizationId: r.organization_id,
    entityId: r.entity_id,
  }));
}
