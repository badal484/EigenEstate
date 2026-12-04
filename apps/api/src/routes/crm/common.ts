import type { TenantTx } from "@eigen/db";
import { assertNoAadhaar } from "@eigen/db";
import {
  AppError,
  calendarDateFromDb,
  calendarDateToDb,
  type CalendarDate,
  ErrorCode,
} from "@eigen/shared";

export const tags = ["crm"];

export const dateOut = (d: Date | null | undefined): string | null =>
  d ? calendarDateFromDb(d) : null;
export const dateIn = (d: string | null | undefined): Date | null =>
  d ? calendarDateToDb(d as CalendarDate) : null;
export const bigOut = (v: bigint | null | undefined): string | null =>
  v === null || v === undefined ? null : v.toString();
export const bigIn = (v: string | null | undefined): bigint | null =>
  v === null || v === undefined ? null : BigInt(v);
export const isoOut = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** Display names of members (ids are safe to log; names are only returned to the screen). */
export async function userNames(tx: TenantTx, ids: Iterable<string | null | undefined>) {
  const unique = [...new Set([...ids].filter((x): x is string => !!x))];
  if (!unique.length) return new Map<string, string>();
  const rows = await tx.membership.findMany({
    where: { userId: { in: unique } },
    select: { userId: true, user: { select: { name: true } } },
  });
  return new Map(rows.map((r) => [r.userId, r.user.name]));
}

/** The person must be an active member of this company (e.g. before assigning to them). */
export async function assertActiveMember(tx: TenantTx, userId: string) {
  const m = await tx.membership.findFirst({ where: { userId, status: "ACTIVE" } });
  if (!m) throw new AppError(ErrorCode.NOT_FOUND);
  return m;
}

/** 404 unless the row exists and is visible to this person. */
export function found<T>(row: T | null | undefined): T {
  if (!row) throw new AppError(ErrorCode.NOT_FOUND);
  return row;
}

export { assertNoAadhaar };
