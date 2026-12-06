/** Dashboard maths shared by the API, the nightly summary job and the weekly email. */

/** Rate in basis points (0..10000) with half-up rounding; 0 when nothing to divide. */
export function rateBp(numerator: number | bigint, denominator: number | bigint): number {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  if (d <= 0n) return 0;
  return Number((n * 10_000n * 2n + d) / (2n * d));
}

/** "12.5%" from basis points. */
export function formatRate(bp: number): string {
  const whole = Math.floor(bp / 100);
  const rest = bp % 100;
  return rest === 0 ? `${whole}%` : `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}%`;
}

/** Adds daily rows into totals per key (summary rows + today's live counts). */
export function sumByKey<T extends { key: string; value: bigint | number }>(
  rows: readonly T[],
): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const r of rows) out[r.key] = (out[r.key] ?? 0n) + BigInt(r.value);
  return out;
}

/** Stage conversion: share of each stage reaching the next one (basis points). */
export function stageConversion(
  counts: ReadonlyArray<{ stage: string; count: number }>,
): Array<{ from: string; to: string; bp: number }> {
  const out: Array<{ from: string; to: string; bp: number }> = [];
  for (let i = 0; i + 1 < counts.length; i += 1) {
    out.push({
      from: counts[i]!.stage,
      to: counts[i + 1]!.stage,
      bp: rateBp(counts[i + 1]!.count, counts[i]!.count),
    });
  }
  return out;
}

/** ISO week label "2026-W50" (India time) for the Monday summary. */
export function isoWeekLabel(at: Date): string {
  const local = new Date(at.getTime() + 330 * 60_000);
  const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Partly hides a phone number for exports: +91 90000 12345 -> +91 9xxxx x2345. */
export function maskPhoneForExport(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 6) return "xxxx";
  return `+${digits.slice(0, digits.length - 10 > 0 ? digits.length - 10 : 0)} ${digits.slice(-10, -9)}xxxx x${digits.slice(-4)}`.trim();
}
