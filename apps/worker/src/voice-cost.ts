/**
 * Telephone cost of AI calls. Calls leave through LiveKit SIP and the Plivo SIP trunk, which
 * sends no per-call webhook, so `calls.telephony_minor` stayed 0 (campaign budgets and cost
 * reports counted no telephone cost). Every 15 minutes the worker reads Plivo's trunk call
 * records for the last hours and saves each record's cost on its call. On start it looks back
 * 14 days.
 *
 * Matching (checked on 646 real records, 16 Dec 2026: all matched exactly one call): same dialled
 * number, and Plivo started the call 0 to 60 seconds after we did. A record that fits no call or
 * more than one is skipped, never guessed. Plivo charges in US dollars; the cost is converted with
 * TELEPHONY_USD_INR_RATE (set from the Plivo invoice) to paise, half up, without floats.
 * Only the platform Plivo account is read: calls on a company's own Plivo account keep 0
 * (docs/later.md).
 */
import type { Db } from "@eigen/db";
import type { Logger } from "@eigen/shared/node";
import type { TrunkCallRecord, TrunkCallRecords } from "./notify/adapters/plivo-trunk.ts";

export const TELEPHONY_COST_MS = 15 * 60_000;
export const TELEPHONY_LOOKBACK_HOURS = 3;
export const TELEPHONY_BACKFILL_DAYS = 14;
/** Plivo starts the call this long after our call row (measured: 1.7 to 18.6 s). */
const MATCH_BEFORE_MS = 5_000;
const MATCH_AFTER_MS = 60_000;
const MAX_PAGES = 600;

const DECIMAL = /^\d+(\.\d+)?$/;

/** Exact decimal string -> [integer digits, scale]. */
function decimal(s: string): [bigint, number] {
  if (!DECIMAL.test(s)) throw new Error(`not a decimal: ${s}`);
  const [whole, frac = ""] = s.split(".");
  return [BigInt(`${whole}${frac}`), frac.length];
}

/** US dollars x rupees per dollar -> paise, rounded half up. No floats. */
export function usdToPaise(usd: string, inrPerUsd: string): bigint {
  const [u, us] = decimal(usd);
  const [r, rs] = decimal(inrPerUsd);
  const num = u * r * 100n;
  const den = 10n ** BigInt(us + rs);
  return (num * 2n + den) / (2n * den);
}

const digits = (s: string) => s.replace(/\D/g, "");

export interface CallForCost {
  id: string;
  toNumber: string | null;
  startedAt: Date;
  telephonyMinor: bigint;
}

/** Pairs records with calls: one record to one call, or nothing. Pure. */
export function matchTrunkRecords(
  records: TrunkCallRecord[],
  calls: CallForCost[],
): Array<{ call: CallForCost; record: TrunkCallRecord }> {
  const byNumber = new Map<string, CallForCost[]>();
  for (const c of calls) {
    if (!c.toNumber) continue;
    const k = digits(c.toNumber);
    byNumber.set(k, [...(byNumber.get(k) ?? []), c]);
  }
  const pairs = new Map<string, { call: CallForCost; record: TrunkCallRecord; count: number }>();
  for (const record of records) {
    const fits = (byNumber.get(digits(record.toNumber)) ?? []).filter((c) => {
      const gap = record.initiatedAt.getTime() - c.startedAt.getTime();
      return gap >= -MATCH_BEFORE_MS && gap <= MATCH_AFTER_MS;
    });
    if (fits.length !== 1) continue;
    const call = fits[0]!;
    const prev = pairs.get(call.id);
    pairs.set(call.id, { call, record, count: (prev?.count ?? 0) + 1 });
  }
  // A call that two records fit is ambiguous too.
  return [...pairs.values()]
    .filter((p) => p.count === 1)
    .map(({ call, record }) => ({ call, record }));
}

export interface TelephonyCostDeps {
  db: Db;
  records: TrunkCallRecords;
  inrPerUsd: string;
  logger: Logger;
}

/** Reads records that ended since `since` and saves their cost. Idempotent. */
export async function runTelephonyCosts(
  deps: TelephonyCostDeps,
  since: Date,
): Promise<{ records: number; matched: number; updated: number }> {
  const records: TrunkCallRecord[] = [];
  for (let page = 0, offset = 0; page < MAX_PAGES; page += 1) {
    const r = await deps.records.list({ endedAfter: since, offset });
    records.push(...r.records);
    offset += 20;
    if (!r.records.length || offset >= r.total) break;
  }
  if (!records.length) return { records: 0, matched: 0, updated: 0 };
  const from = new Date(Math.min(...records.map((r) => r.initiatedAt.getTime())) - MATCH_AFTER_MS);
  const to = new Date(Math.max(...records.map((r) => r.initiatedAt.getTime())) + MATCH_BEFORE_MS);

  const orgs = await deps.db.prisma.$queryRaw<Array<{ organization_id: string }>>`
    SELECT organization_id FROM support_active_organizations(100000)`;
  let matched = 0;
  let updated = 0;
  for (const o of orgs) {
    await deps.db.withOrg(o.organization_id, async (tx) => {
      const calls = await tx.call.findMany({
        where: {
          direction: "OUTBOUND",
          startedAt: { gte: from, lte: to },
          toNumber: { not: null },
        },
        select: { id: true, toNumber: true, startedAt: true, telephonyMinor: true },
      });
      for (const { call, record } of matchTrunkRecords(records, calls)) {
        matched += 1;
        const cost = usdToPaise(record.totalUsd, deps.inrPerUsd);
        if (cost === call.telephonyMinor) continue;
        await tx.call.update({ where: { id: call.id }, data: { telephonyMinor: cost } });
        updated += 1;
      }
    });
  }
  deps.logger.info({ records: records.length, matched, updated }, "telephony costs saved");
  return { records: records.length, matched, updated };
}
