import type { ImportKind, UnitType, Facing, EnquiryPurpose } from "./enums.ts";

/** Fields a CSV column can be mapped to, per import kind. */
export const IMPORT_FIELDS: Record<
  ImportKind,
  ReadonlyArray<{ field: string; required: boolean }>
> = {
  CONTACTS: [
    { field: "name", required: true },
    { field: "phone", required: true },
    { field: "email", required: false },
    { field: "city", required: false },
    { field: "preferredLocale", required: false },
    { field: "types", required: false },
    { field: "tags", required: false },
    { field: "notes", required: false },
    { field: "consent", required: false },
    { field: "ownerEmail", required: false },
    { field: "project", required: false },
  ],
  ENQUIRIES: [
    { field: "name", required: true },
    { field: "phone", required: true },
    { field: "purpose", required: true },
    { field: "email", required: false },
    { field: "city", required: false },
    { field: "budgetMin", required: false },
    { field: "budgetMax", required: false },
    { field: "unitTypes", required: false },
    { field: "localities", required: false },
    { field: "notes", required: false },
    { field: "consent", required: false },
    { field: "ownerEmail", required: false },
    { field: "project", required: false },
  ],
  UNITS: [
    { field: "tower", required: false },
    { field: "unitNumber", required: true },
    { field: "floor", required: true },
    { field: "unitType", required: true },
    { field: "carpetAreaSqft", required: true },
    { field: "facing", required: false },
    { field: "parkingSlots", required: false },
    { field: "status", required: false },
  ],
};

const SYNONYMS: Record<string, string[]> = {
  name: ["name", "fullname", "customername", "contactname", "naam"],
  phone: [
    "phone",
    "mobile",
    "mobileno",
    "mobilenumber",
    "phoneno",
    "phonenumber",
    "contactno",
    "contactnumber",
    "whatsapp",
    "whatsappno",
    "cell",
  ],
  email: ["email", "emailid", "emailaddress", "mail"],
  city: ["city", "town"],
  preferredLocale: ["language", "preferredlanguage", "locale", "lang"],
  types: ["type", "types", "contacttype"],
  tags: ["tags", "tag", "labels"],
  notes: ["notes", "note", "remarks", "comments", "comment"],
  consent: ["consent", "optin", "permission", "agreed"],
  ownerEmail: ["owner", "owneremail", "agent", "agentemail", "assignedto"],
  project: ["project", "projectname", "property", "propertyname", "enquiredproject", "projects"],
  purpose: ["purpose", "lookingfor", "intent"],
  budgetMin: ["budgetmin", "minbudget", "budgetfrom"],
  budgetMax: ["budgetmax", "maxbudget", "budget", "budgetto"],
  unitTypes: ["unittypes", "configuration", "config", "bhk", "unittype"],
  localities: ["localities", "locality", "area", "location", "preferredlocation"],
  tower: ["tower", "wing", "block", "building"],
  unitNumber: ["unitnumber", "unit", "unitno", "flat", "flatno", "flatnumber", "apartment"],
  floor: ["floor", "floorno", "level"],
  unitType: ["unittype", "type", "configuration", "bhk", "config"],
  carpetAreaSqft: ["carpetarea", "carpetareasqft", "area", "areasqft", "carpet", "size"],
  facing: ["facing", "direction", "orientation"],
  parkingSlots: ["parking", "parkingslots", "carparks", "parkings"],
  status: ["status", "availability"],
};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Guesses which CSV column holds which field from the column names. */
export function suggestMapping(
  kind: ImportKind,
  headers: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const { field } of IMPORT_FIELDS[kind]) {
    const names = [norm(field), ...(SYNONYMS[field] ?? [])];
    const hit = headers.find((h) => !used.has(h) && names.includes(norm(h)));
    if (hit) {
      out[field] = hit;
      used.add(hit);
    }
  }
  return out;
}

/** "2BHK", "2 bhk", "2.5 BHK", "BHK2", "studio", "1RK", "villa" -> unit type. */
export function parseUnitType(input: string): UnitType | null {
  const s = input.trim().toUpperCase().replace(/\s+/g, "");
  if (!s) return null;
  const direct = ["STUDIO", "VILLA", "PLOT", "SHOP", "OFFICE", "OTHER"] as const;
  for (const d of direct) if (s === d) return d;
  if (s === "1RK" || s === "RK") return "STUDIO";
  const m = /^(?:BHK)?(\d+(?:\.5)?)(?:BHK)?\+?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const table: Record<string, UnitType> = {
    "1": "BHK1",
    "1.5": "BHK1_5",
    "2": "BHK2",
    "2.5": "BHK2_5",
    "3": "BHK3",
    "3.5": "BHK3_5",
    "4": "BHK4",
    "4.5": "BHK4_5",
  };
  if (table[String(n)]) return table[String(n)]!;
  return n >= 5 ? "BHK5_PLUS" : null;
}

/** "N", "north", "North-East", "NE" -> facing. */
export function parseFacing(input: string): Facing | null {
  const s = input
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  const map: Record<string, Facing> = {
    N: "NORTH",
    NORTH: "NORTH",
    S: "SOUTH",
    SOUTH: "SOUTH",
    E: "EAST",
    EAST: "EAST",
    W: "WEST",
    WEST: "WEST",
    NE: "NORTH_EAST",
    NORTHEAST: "NORTH_EAST",
    NW: "NORTH_WEST",
    NORTHWEST: "NORTH_WEST",
    SE: "SOUTH_EAST",
    SOUTHEAST: "SOUTH_EAST",
    SW: "SOUTH_WEST",
    SOUTHWEST: "SOUTH_WEST",
  };
  return map[s] ?? null;
}

/** "BUY", "buy self use", "investment", "rent", "sell", "let out" -> purpose. */
export function parsePurpose(input: string): EnquiryPurpose | null {
  const s = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  const map: Record<string, EnquiryPurpose> = {
    BUY: "BUY_SELF_USE",
    BUY_SELF_USE: "BUY_SELF_USE",
    SELF_USE: "BUY_SELF_USE",
    INVESTMENT: "BUY_INVESTMENT",
    BUY_INVESTMENT: "BUY_INVESTMENT",
    RENT: "RENT",
    SELL: "SELL",
    LET_OUT: "LET_OUT",
    LEASE: "LET_OUT",
  };
  return map[s] ?? null;
}

/**
 * Rupee amounts as typed in India: "12,50,000", "₹ 85 L", "85 lakh", "1.2 Cr", "1.25 crore".
 * Returns paise as a BigInt (no floating point), or null if it is not an amount.
 */
export function parseIndianAmount(input: string): bigint | null {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/[₹,\s]/g, "")
    .replace(/^(inr|rs\.?)/, "");
  const m = /^(\d+)(?:\.(\d+))?(l|lac|lakh|lakhs|cr|crore|crores)?$/.exec(s);
  if (!m) return null;
  const [, whole, frac = "", unit] = m;
  const zeros = !unit ? 2 : unit.startsWith("c") ? 9 : 7; // paise: rupees x100, lakh x1e7, crore x1e9
  if (frac.length > zeros) return null;
  return BigInt(whole!) * 10n ** BigInt(zeros) + BigInt(frac.padEnd(zeros, "0") || "0");
}

/**
 * Consent column: "yes" / "y" / "true" / "1" = service messages; "marketing" = service and
 * marketing; empty / "no" = nothing recorded. Anything else is an error.
 */
export function parseConsentCell(input: string): "NONE" | "SERVICE" | "MARKETING" | null {
  const s = input.trim().toLowerCase();
  if (!s || ["no", "n", "false", "0"].includes(s)) return "NONE";
  if (["yes", "y", "true", "1", "service"].includes(s)) return "SERVICE";
  if (s === "marketing") return "MARKETING";
  return null;
}

/** "a; b | c" -> ["a", "b", "c"] */
export const splitList = (input: string) =>
  input
    .split(/[;|]/)
    .map((x) => x.trim())
    .filter(Boolean);

/** Cells that name no project ("Others", "NA"). */
const NOT_A_PROJECT = new Set([
  "others",
  "other",
  "na",
  "n a",
  "none",
  "nil",
  "not available",
  "any",
]);

/**
 * A CSV cell to the project name a person enquired about, or null when it names none (empty,
 * "Others", a requirement such as "3 BHK apartment in Whitefield", a whole builder such as
 * "Prestige projects"). Keeps the person's spelling; joins a hyphen into a space and keeps the
 * first of "A | A Bangalore".
 */
export function projectNameFromCell(cell: string): string | null {
  const name = (cell.split("|")[0] ?? "")
    .replace(/\s*-\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!name || name.length > 80) return null;
  const key = projectKey(name);
  if (!key || NOT_A_PROJECT.has(key)) return null;
  if (/bhk/i.test(name) || /^\S+ projects?$/i.test(name)) return null;
  return name;
}

/** The same project however it is written: "After The Rain" = "after the  rain". */
export function projectKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
