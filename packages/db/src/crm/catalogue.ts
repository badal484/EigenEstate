import type { PriceList, Unit } from "@prisma/client";
import {
  calculateCostSheet,
  type CostSheet,
  type Facing,
  type MatchCandidate,
  overriddenCostSheet,
  rankMatches,
  type Requirement,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";

/**
 * The company's catalogue as the CRM screens and the AI advisor both see it: the price list in
 * effect, a unit's cost sheet and the units/listings that fit a requirement. One home: the
 * advisor never computes prices by itself.
 */

/** The newest price list in effect for a project on a day. */
export async function currentPriceList(tx: TenantTx, projectId: string, on = new Date()) {
  return tx.priceList.findFirst({
    where: { projectId, effectiveFrom: { lte: on } },
    orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
  });
}

export interface UnitPrice {
  list: PriceList | null;
  overridden: boolean;
  sheet: CostSheet;
}

/** Cost sheet of a unit: the audited override if set, else the current price list; null if neither. */
export async function unitPrice(tx: TenantTx, unit: Unit): Promise<UnitPrice | null> {
  const list = await currentPriceList(tx, unit.projectId);
  const gstBps = list?.gstRateBps ?? 500;
  if (unit.priceOverrideMinor !== null) {
    return { list, overridden: true, sheet: overriddenCostSheet(unit.priceOverrideMinor, gstBps) };
  }
  if (!list) return null;
  const plc = Object.fromEntries(
    Object.entries((list.plcMinorPerSqft ?? {}) as Record<string, string>).map(([k, v]) => [
      k,
      BigInt(v),
    ]),
  ) as Partial<Record<Facing, bigint>>;
  const sheet = calculateCostSheet(
    {
      baseRateMinorPerSqft: list.baseRateMinorPerSqft,
      floorRiseMinorPerSqftPerFloor: list.floorRiseMinorPerSqftPerFloor,
      floorRiseFromFloor: list.floorRiseFromFloor,
      plcMinorPerSqft: plc,
      parkingMinorEach: list.parkingMinorEach,
      otherCharges: (
        (list.otherCharges ?? []) as Array<{ label: string; amountMinor: string }>
      ).map((c) => ({ label: c.label, amountMinor: BigInt(c.amountMinor) })),
      gstRateBps: list.gstRateBps,
    },
    unit,
  );
  return { list, overridden: false, sheet };
}

export interface CatalogueMatch {
  kind: "UNIT" | "LISTING";
  id: string;
  title: string;
  projectId: string | null;
  priceMinor: string | null;
  unitType: MatchCandidate["unitType"];
  areaHundredths: number | null;
  locality: string | null;
  city: string | null;
  score: number;
  reasons: string[];
}

/** Available units (priced) and active listings that fit a requirement, closest first. */
export async function findMatches(
  tx: TenantTx,
  requirement: Requirement,
  purpose: string,
  limit = 50,
): Promise<CatalogueMatch[]> {
  const candidates: Array<MatchCandidate & { title: string; projectId: string | null }> = [];
  const rent = purpose === "RENT";
  if (!rent) {
    const units = await tx.unit.findMany({
      where: { status: "AVAILABLE" },
      include: { project: true, tower: true },
      take: 2000,
    });
    for (const u of units) {
      // No price list yet: still listed, without a budget match.
      const price = (await unitPrice(tx, u))?.sheet.totalMinor ?? null;
      candidates.push({
        kind: "UNIT",
        id: u.id,
        title: `${u.project.name} ${u.tower ? `${u.tower.name}-` : ""}${u.unitNumber}`,
        projectId: u.projectId,
        priceMinor: price,
        unitType: u.unitType,
        areaHundredths: u.carpetAreaHundredths,
        locality: u.project.locality,
        city: u.project.city,
      });
    }
  }
  const listings = await tx.listing.findMany({
    where: { status: "ACTIVE", kind: rent ? "RENT" : "RESALE" },
    take: 2000,
  });
  for (const l of listings) {
    candidates.push({
      kind: "LISTING",
      id: l.id,
      title: l.title,
      projectId: null,
      priceMinor: rent ? l.monthlyRentMinor : l.askingPriceMinor,
      unitType: l.unitType,
      areaHundredths: l.carpetAreaHundredths,
      locality: l.locality,
      city: l.city,
    });
  }
  const req: Requirement = rent
    ? {
        ...requirement,
        budgetMinMinor: requirement.rentMinMinor,
        budgetMaxMinor: requirement.rentMaxMinor,
      }
    : requirement;
  const byId = new Map(candidates.map((c) => [c.id, c]));
  return rankMatches(req, candidates, limit).map((r) => ({
    kind: r.candidate.kind,
    id: r.candidate.id,
    title: byId.get(r.candidate.id)!.title,
    projectId: byId.get(r.candidate.id)!.projectId,
    priceMinor: r.candidate.priceMinor === null ? null : r.candidate.priceMinor.toString(),
    unitType: r.candidate.unitType,
    areaHundredths: r.candidate.areaHundredths,
    locality: r.candidate.locality,
    city: r.candidate.city,
    score: r.score,
    reasons: r.reasons,
  }));
}
