import { findMatches, unitPrice } from "@eigen/db";
import {
  buildGoogleMapsUrl,
  formatIndianWords,
  money,
  type Requirement,
  UNIT_TYPES,
} from "@eigen/shared";
import { z } from "zod";
import { defineTool, ToolFailure } from "./types.ts";

const paise = z.string().regex(/^-?\d+$/);
export const PRICE_NOTE = "Indicative price, subject to the final cost sheet.";
const words = (minor: bigint | string | null) =>
  minor === null ? null : formatIndianWords(money(BigInt(minor)));

const matchOut = z.object({
  kind: z.enum(["UNIT", "LISTING"]),
  id: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  priceMinor: paise.nullable(),
  priceText: z.string().nullable(),
  unitType: z.string().nullable(),
  carpetAreaHundredths: z.number().nullable(),
  locality: z.string().nullable(),
  city: z.string().nullable(),
});

export const searchProperties = defineTool({
  name: "search_properties",
  description:
    "Find available homes (new units and resale or rental listings) that fit what the customer wants. Use before naming any project, home, price or area.",
  input: z.object({
    purpose: z.enum(["BUY", "RENT"]).default("BUY"),
    cities: z.array(z.string().max(80)).max(5).optional(),
    localities: z.array(z.string().max(120)).max(10).optional(),
    unitTypes: z.array(z.enum(UNIT_TYPES)).max(6).optional(),
    budgetMinRupees: z.number().int().min(0).max(1e10).optional(),
    budgetMaxRupees: z.number().int().min(0).max(1e10).optional(),
    projectName: z.string().max(120).optional(),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  output: z.object({ results: z.array(matchOut), total: z.number(), priceNote: z.string() }),
  permission: "advisor.catalogue.read",
  needsContact: false,
  needsVerified: false,
  async run(ctx, input) {
    const rent = input.purpose === "RENT";
    const toMinor = (r?: number) => (r === undefined ? null : String(BigInt(r) * 100n));
    const matches = await findMatches(
      ctx.tx,
      {
        cities: input.cities ?? null,
        localities: input.localities ?? null,
        unitTypes: input.unitTypes ?? null,
        ...(rent
          ? {
              rentMinMinor: toMinor(input.budgetMinRupees),
              rentMaxMinor: toMinor(input.budgetMaxRupees),
            }
          : {
              budgetMinMinor: toMinor(input.budgetMinRupees),
              budgetMaxMinor: toMinor(input.budgetMaxRupees),
            }),
      } satisfies Requirement,
      rent ? "RENT" : "BUY_SELF_USE",
      50,
    );
    const name = input.projectName?.toLowerCase().trim();
    const filtered = name ? matches.filter((m) => m.title.toLowerCase().includes(name)) : matches;
    return {
      results: filtered.slice(0, input.limit).map((m) => ({
        kind: m.kind,
        id: m.id,
        title: m.title,
        projectId: m.projectId,
        priceMinor: m.priceMinor,
        priceText: words(m.priceMinor),
        unitType: m.unitType,
        carpetAreaHundredths: m.areaHundredths,
        locality: m.locality,
        city: m.city,
      })),
      total: filtered.length,
      priceNote: PRICE_NOTE,
    };
  },
});

export const getProjectDetails = defineTool({
  name: "get_project_details",
  description:
    "Details of one project: location, RERA number, possession date, amenities, towers, home types with price ranges, and files that may be shared (brochure, floor plans).",
  input: z.object({ projectId: z.uuid() }),
  output: z.object({
    projectId: z.string(),
    name: z.string(),
    developerName: z.string().nullable(),
    reraNumber: z.string().nullable(),
    city: z.string(),
    locality: z.string().nullable(),
    address: z.string().nullable(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    googleMapsUrl: z.string().nullable(),
    status: z.string(),
    possessionDate: z.string().nullable(),
    amenities: z.array(z.string()),
    towers: z.array(z.string()),
    description: z.string().nullable(),
    homeTypes: z.array(
      z.object({
        unitType: z.string(),
        available: z.number(),
        minPriceMinor: paise.nullable(),
        maxPriceMinor: paise.nullable(),
        minCarpetAreaHundredths: z.number(),
        maxCarpetAreaHundredths: z.number(),
      }),
    ),
    files: z.array(z.object({ fileId: z.string(), kind: z.string(), fileName: z.string() })),
    priceNote: z.string(),
  }),
  permission: "advisor.catalogue.read",
  needsContact: false,
  needsVerified: false,
  async run(ctx, { projectId }) {
    const p = await ctx.tx.project.findUnique({
      where: { id: projectId },
      include: { towers: true },
    });
    if (!p) throw new ToolFailure("NOT_FOUND", "no such project");
    const units = await ctx.tx.unit.findMany({
      where: { projectId, status: "AVAILABLE" },
      take: 300,
    });
    const types = new Map<string, { available: number; prices: bigint[]; areas: number[] }>();
    for (const u of units) {
      const t = types.get(u.unitType) ?? { available: 0, prices: [], areas: [] };
      t.available += 1;
      t.areas.push(u.carpetAreaHundredths);
      const price = await unitPrice(ctx.tx, u);
      if (price) t.prices.push(price.sheet.totalMinor);
      types.set(u.unitType, t);
    }
    const min = (xs: bigint[]) =>
      xs.length ? xs.reduce((a, b) => (b < a ? b : a)).toString() : null;
    const max = (xs: bigint[]) =>
      xs.length ? xs.reduce((a, b) => (b > a ? b : a)).toString() : null;
    const files = await ctx.tx.crmFile.findMany({
      where: { entityType: "PROJECT", entityId: projectId, shareable: true },
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    const description = (p.description ?? {}) as Record<string, string>;
    const latitude = p.latitude === null ? null : Number(p.latitude);
    const longitude = p.longitude === null ? null : Number(p.longitude);
    return {
      projectId: p.id,
      name: p.name,
      developerName: p.developerName,
      reraNumber: p.reraNumber,
      city: p.city,
      locality: p.locality,
      address: p.address,
      latitude,
      longitude,
      googleMapsUrl: buildGoogleMapsUrl(latitude, longitude),
      status: p.status,
      possessionDate: p.possessionDate ? p.possessionDate.toISOString().slice(0, 10) : null,
      amenities: p.amenities,
      towers: p.towers.map((t) => t.name),
      description: description[ctx.session.locale] ?? description.en ?? null,
      homeTypes: [...types.entries()].map(([unitType, t]) => ({
        unitType,
        available: t.available,
        minPriceMinor: min(t.prices),
        maxPriceMinor: max(t.prices),
        minCarpetAreaHundredths: Math.min(...t.areas),
        maxCarpetAreaHundredths: Math.max(...t.areas),
      })),
      files: files.map((f) => ({ fileId: f.id, kind: f.kind, fileName: f.fileName })),
      priceNote: PRICE_NOTE,
    };
  },
});

export const getPriceQuote = defineTool({
  name: "get_price_quote",
  description:
    "An indicative cost sheet for one available unit (base price, floor rise, location charges, parking, other charges, GST, total). Always say it is indicative and subject to the final cost sheet.",
  input: z.object({ unitId: z.uuid() }),
  output: z.object({
    unitId: z.string(),
    title: z.string(),
    available: z.boolean(),
    lines: z.array(z.object({ label: z.string(), amountMinor: paise })),
    subtotalMinor: paise.nullable(),
    gstMinor: paise.nullable(),
    totalMinor: paise.nullable(),
    totalText: z.string().nullable(),
    gstRateBps: z.number().nullable(),
    priceListEffectiveFrom: z.string().nullable(),
    note: z.string(),
  }),
  permission: "advisor.catalogue.read",
  needsContact: false,
  needsVerified: false,
  async run(ctx, { unitId }) {
    const unit = await ctx.tx.unit.findUnique({
      where: { id: unitId },
      include: { project: true, tower: true },
    });
    if (!unit) throw new ToolFailure("NOT_FOUND", "no such unit");
    const title = `${unit.project.name} ${unit.tower ? `${unit.tower.name}-` : ""}${unit.unitNumber}`;
    const price = unit.status === "AVAILABLE" ? await unitPrice(ctx.tx, unit) : null;
    return {
      unitId,
      title,
      available: unit.status === "AVAILABLE",
      lines: price
        ? price.sheet.lines.map((l) => ({ label: l.label, amountMinor: l.amountMinor.toString() }))
        : [],
      subtotalMinor: price ? price.sheet.subtotalMinor.toString() : null,
      gstMinor: price ? price.sheet.gstMinor.toString() : null,
      totalMinor: price ? price.sheet.totalMinor.toString() : null,
      totalText: price ? words(price.sheet.totalMinor) : null,
      gstRateBps: price?.list?.gstRateBps ?? null,
      priceListEffectiveFrom: price?.list
        ? price.list.effectiveFrom.toISOString().slice(0, 10)
        : null,
      note: PRICE_NOTE,
    };
  },
});
