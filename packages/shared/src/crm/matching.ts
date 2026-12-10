import { UNIT_TYPE_BEDROOMS, type UnitType } from "./enums.ts";
import type { Requirement } from "./requirements.ts";

/** A unit or listing as seen by the matcher. Prices are paise. */
export interface MatchCandidate {
  kind: "UNIT" | "LISTING";
  id: string;
  priceMinor: bigint | null;
  unitType: UnitType | null;
  areaHundredths: number | null;
  locality: string | null;
  city: string | null;
}

export interface MatchResult {
  candidate: MatchCandidate;
  /** 0..100, higher is closer. */
  score: number;
  reasons: Array<"BUDGET" | "TYPE" | "LOCALITY" | "CITY" | "AREA">;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Old and new names of the same city ("Bangalore" asked, "Bengaluru" stored: 10 Dec call). */
const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru",
  bombay: "mumbai",
  poona: "pune",
  gurgaon: "gurugram",
  calcutta: "kolkata",
  madras: "chennai",
  baroda: "vadodara",
  mysore: "mysuru",
  mangalore: "mangaluru",
  trivandrum: "thiruvananthapuram",
  cochin: "kochi",
  "new delhi": "delhi",
  "navi mumbai": "navi mumbai",
};

/** One name per city, so either spelling matches. */
export const cityKey = (s: string | null | undefined): string => {
  const n = norm(s).replace(/\s+/g, " ");
  return CITY_ALIASES[n] ?? n;
};

/**
 * Simple rules: a candidate is excluded if it is clearly outside the requirement
 * (over budget by more than 10%, wrong type, wrong city, area outside range by more than
 * 10%); otherwise it gets a closeness score. Smarter matching comes in Prompt 8.
 */
export function scoreMatch(req: Requirement, c: MatchCandidate): MatchResult | null {
  const reasons: MatchResult["reasons"] = [];
  let score = 0;
  let weight = 0;

  const max = req.budgetMaxMinor ?? req.rentMaxMinor;
  const min = req.budgetMinMinor ?? req.rentMinMinor;
  if (max && c.priceMinor !== null) {
    const maxN = BigInt(max);
    if (c.priceMinor * 100n > maxN * 110n) return null;
    weight += 40;
    if (c.priceMinor <= maxN && (!min || c.priceMinor >= BigInt(min))) {
      score += 40;
      reasons.push("BUDGET");
    } else {
      score += 20; // within 10% over budget, or under the minimum
    }
  }

  if (req.unitTypes?.length) {
    weight += 25;
    if (!c.unitType) return null;
    if (req.unitTypes.includes(c.unitType)) {
      score += 25;
      reasons.push("TYPE");
    } else {
      const wanted = req.unitTypes.map((t) => UNIT_TYPE_BEDROOMS[t]).filter((n) => n !== undefined);
      const has = UNIT_TYPE_BEDROOMS[c.unitType];
      if (has === undefined || !wanted.some((w) => Math.abs(w! - has) <= 0.5)) return null;
      score += 10; // half a bedroom away
    }
  }

  if (req.cities?.length) {
    weight += 10;
    if (!req.cities.map(cityKey).includes(cityKey(c.city))) return null;
    score += 10;
    reasons.push("CITY");
  }

  if (req.localities?.length) {
    weight += 15;
    if (req.localities.map(norm).includes(norm(c.locality))) {
      score += 15;
      reasons.push("LOCALITY");
    }
  }

  const aMin = req.areaMinHundredths;
  const aMax = req.areaMaxHundredths;
  if ((aMin || aMax) && c.areaHundredths !== null) {
    weight += 10;
    if (aMax && c.areaHundredths > aMax * 1.1) return null;
    if (aMin && c.areaHundredths < aMin * 0.9) return null;
    const inside = (!aMin || c.areaHundredths >= aMin) && (!aMax || c.areaHundredths <= aMax);
    score += inside ? 10 : 5;
    if (inside) reasons.push("AREA");
  }

  return { candidate: c, score: weight ? Math.round((score / weight) * 100) : 50, reasons };
}

export function rankMatches(req: Requirement, candidates: readonly MatchCandidate[], limit = 50) {
  return candidates
    .map((c) => scoreMatch(req, c))
    .filter((r): r is MatchResult => r !== null)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number((a.candidate.priceMinor ?? 0n) - (b.candidate.priceMinor ?? 0n)),
    )
    .slice(0, limit);
}
