/**
 * Plivo SIP trunk (Zentrunk) call records: what each outgoing call through the trunk cost. Calls go
 * LiveKit SIP -> Plivo trunk, which sends no per-call webhook, so the worker reads these records
 * (voice-cost.ts) and matches them to calls. Read only: nothing is sent. Records hold phone
 * numbers: they stay in memory for matching and are never logged or stored.
 * API: GET /v1/Account/{auth_id}/Zentrunk/Call/ (20 per page, last 90 days, times in UTC,
 * amounts in US dollars).
 */
import { ProviderError, providerFetch, retryableStatus } from "./types.ts";

export interface TrunkCallRecord {
  /** Dialled number, digits only as Plivo gives it (e.g. 9198...). */
  toNumber: string;
  initiatedAt: Date;
  /** Total cost in US dollars, as the decimal string Plivo returns (e.g. "0.00238"). */
  totalUsd: string;
}

export interface TrunkCallRecords {
  /** Outgoing records that ended at or after `endedAfter`, oldest page first. */
  list(input: { endedAfter: Date; offset: number }): Promise<{
    records: TrunkCallRecord[];
    total: number;
  }>;
}

const plivoTime = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const fromPlivoTime = (s: string) => new Date(`${s.replace(" ", "T")}Z`);

export function createPlivoTrunkRecords(deps: {
  apiUrl: string;
  authId: string;
  authToken: string;
}): TrunkCallRecords {
  const auth = Buffer.from(`${deps.authId}:${deps.authToken}`).toString("base64");
  return {
    async list({ endedAfter, offset }) {
      const q = new URLSearchParams({
        call_direction: "outbound",
        end_time__gte: plivoTime(endedAfter),
        limit: "20",
        offset: String(offset),
      });
      const res = await providerFetch(
        `${deps.apiUrl}/v1/Account/${encodeURIComponent(deps.authId)}/Zentrunk/Call/?${q}`,
        { method: "GET", headers: { authorization: `Basic ${auth}` }, timeoutMs: 20_000 },
      );
      if (!res.ok) {
        throw new ProviderError(
          `PLIVO_${res.status}`,
          `HTTP ${res.status}`,
          retryableStatus(res.status),
        );
      }
      const body = (await res.json()) as {
        meta?: { total_count?: number };
        objects?: Array<{ to_number?: string; initiation_time?: string; total_amount?: string }>;
      };
      const records: TrunkCallRecord[] = [];
      for (const o of body.objects ?? []) {
        if (!o.to_number || !o.initiation_time || !o.total_amount) continue;
        const initiatedAt = fromPlivoTime(o.initiation_time);
        if (Number.isNaN(initiatedAt.getTime())) continue;
        records.push({ toNumber: o.to_number, initiatedAt, totalUsd: o.total_amount });
      }
      return { records, total: body.meta?.total_count ?? records.length };
    },
  };
}

/** Test and local twin: serves the given records, 20 per page, like the real API. */
export function fakeTrunkRecords(all: TrunkCallRecord[]): TrunkCallRecords {
  return {
    async list({ offset }) {
      return { records: all.slice(offset, offset + 20), total: all.length };
    },
  };
}
