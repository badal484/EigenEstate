import type { Facing } from "./enums.ts";

/**
 * Unit price from a price list. All amounts are paise (BigInt). Rates are paise per
 * square foot; areas are hundredths of a square foot. GST is in basis points
 * (500 = 5%) and shown as a separate line.
 */
export interface PriceListTerms {
  baseRateMinorPerSqft: bigint;
  /** Added per sq ft for each floor above `floorRiseFromFloor`. */
  floorRiseMinorPerSqftPerFloor: bigint;
  floorRiseFromFloor: number;
  /** Preferential location charges per sq ft, by facing (e.g. park-facing sides). */
  plcMinorPerSqft: Partial<Record<Facing, bigint>>;
  /** Price of one car parking slot. */
  parkingMinorEach: bigint;
  /** Fixed charges (club house, legal...), each with a label. */
  otherCharges: ReadonlyArray<{ label: string; amountMinor: bigint }>;
  gstRateBps: number;
}

export interface UnitForPricing {
  carpetAreaHundredths: number;
  floor: number;
  facing?: Facing | null;
  parkingSlots: number;
}

export type CostLineKind = "BASIC" | "FLOOR_RISE" | "PLC" | "PARKING" | "OTHER" | "GST";
export interface CostLine {
  kind: CostLineKind;
  label: string;
  amountMinor: bigint;
}
export interface CostSheet {
  lines: CostLine[];
  /** Everything before GST. */
  subtotalMinor: bigint;
  gstMinor: bigint;
  totalMinor: bigint;
}

/** rate (paise/sq ft) x area (hundredths of sq ft), rounded half up to the paisa. */
export function rateTimesArea(rateMinorPerSqft: bigint, areaHundredths: number): bigint {
  return (rateMinorPerSqft * BigInt(areaHundredths) + 50n) / 100n;
}

/** Percentage in basis points of an amount, rounded half up. */
export function basisPointsOf(amountMinor: bigint, bps: number): bigint {
  return (amountMinor * BigInt(bps) + 5_000n) / 10_000n;
}

export function calculateCostSheet(terms: PriceListTerms, unit: UnitForPricing): CostSheet {
  const lines: CostLine[] = [];
  const area = unit.carpetAreaHundredths;
  lines.push({
    kind: "BASIC",
    label: "Basic price",
    amountMinor: rateTimesArea(terms.baseRateMinorPerSqft, area),
  });
  const floorsAbove = Math.max(0, unit.floor - terms.floorRiseFromFloor);
  if (floorsAbove > 0 && terms.floorRiseMinorPerSqftPerFloor > 0n) {
    lines.push({
      kind: "FLOOR_RISE",
      label: "Floor rise",
      amountMinor: rateTimesArea(terms.floorRiseMinorPerSqftPerFloor * BigInt(floorsAbove), area),
    });
  }
  const plc = unit.facing ? terms.plcMinorPerSqft[unit.facing] : undefined;
  if (plc && plc > 0n) {
    lines.push({
      kind: "PLC",
      label: "Preferential location charge",
      amountMinor: rateTimesArea(plc, area),
    });
  }
  if (unit.parkingSlots > 0 && terms.parkingMinorEach > 0n) {
    lines.push({
      kind: "PARKING",
      label: "Car parking",
      amountMinor: terms.parkingMinorEach * BigInt(unit.parkingSlots),
    });
  }
  for (const c of terms.otherCharges) {
    if (c.amountMinor > 0n)
      lines.push({ kind: "OTHER", label: c.label, amountMinor: c.amountMinor });
  }
  const subtotalMinor = lines.reduce((s, l) => s + l.amountMinor, 0n);
  const gstMinor = basisPointsOf(subtotalMinor, terms.gstRateBps);
  lines.push({ kind: "GST", label: "GST", amountMinor: gstMinor });
  return { lines, subtotalMinor, gstMinor, totalMinor: subtotalMinor + gstMinor };
}

/** A price typed by a person instead of the price list (needs a reason; audited). */
export function overriddenCostSheet(totalBeforeGstMinor: bigint, gstRateBps: number): CostSheet {
  const gstMinor = basisPointsOf(totalBeforeGstMinor, gstRateBps);
  return {
    lines: [
      { kind: "BASIC", label: "Agreed price", amountMinor: totalBeforeGstMinor },
      { kind: "GST", label: "GST", amountMinor: gstMinor },
    ],
    subtotalMinor: totalBeforeGstMinor,
    gstMinor,
    totalMinor: totalBeforeGstMinor + gstMinor,
  };
}

/** JSON-safe form (amounts as strings) for API responses and frozen booking snapshots. */
export function costSheetToJson(sheet: CostSheet) {
  return {
    lines: sheet.lines.map((l) => ({ ...l, amountMinor: l.amountMinor.toString() })),
    subtotalMinor: sheet.subtotalMinor.toString(),
    gstMinor: sheet.gstMinor.toString(),
    totalMinor: sheet.totalMinor.toString(),
  };
}
export type CostSheetJson = ReturnType<typeof costSheetToJson>;
