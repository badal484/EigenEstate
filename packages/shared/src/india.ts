/**
 * Indian states and union territories, with their GST state codes.
 * Values are stable codes stored in the database; names are shown via translations
 * (English names here are the fallback).
 */
export const INDIAN_STATES = [
  { code: "AN", gst: "35", name: "Andaman and Nicobar Islands", type: "UT" },
  { code: "AP", gst: "37", name: "Andhra Pradesh", type: "STATE" },
  { code: "AR", gst: "12", name: "Arunachal Pradesh", type: "STATE" },
  { code: "AS", gst: "18", name: "Assam", type: "STATE" },
  { code: "BR", gst: "10", name: "Bihar", type: "STATE" },
  { code: "CH", gst: "04", name: "Chandigarh", type: "UT" },
  { code: "CT", gst: "22", name: "Chhattisgarh", type: "STATE" },
  { code: "DH", gst: "26", name: "Dadra and Nagar Haveli and Daman and Diu", type: "UT" },
  { code: "DL", gst: "07", name: "Delhi", type: "UT" },
  { code: "GA", gst: "30", name: "Goa", type: "STATE" },
  { code: "GJ", gst: "24", name: "Gujarat", type: "STATE" },
  { code: "HR", gst: "06", name: "Haryana", type: "STATE" },
  { code: "HP", gst: "02", name: "Himachal Pradesh", type: "STATE" },
  { code: "JK", gst: "01", name: "Jammu and Kashmir", type: "UT" },
  { code: "JH", gst: "20", name: "Jharkhand", type: "STATE" },
  { code: "KA", gst: "29", name: "Karnataka", type: "STATE" },
  { code: "KL", gst: "32", name: "Kerala", type: "STATE" },
  { code: "LA", gst: "38", name: "Ladakh", type: "UT" },
  { code: "LD", gst: "31", name: "Lakshadweep", type: "UT" },
  { code: "MP", gst: "23", name: "Madhya Pradesh", type: "STATE" },
  { code: "MH", gst: "27", name: "Maharashtra", type: "STATE" },
  { code: "MN", gst: "14", name: "Manipur", type: "STATE" },
  { code: "ML", gst: "17", name: "Meghalaya", type: "STATE" },
  { code: "MZ", gst: "15", name: "Mizoram", type: "STATE" },
  { code: "NL", gst: "13", name: "Nagaland", type: "STATE" },
  { code: "OR", gst: "21", name: "Odisha", type: "STATE" },
  { code: "PY", gst: "34", name: "Puducherry", type: "UT" },
  { code: "PB", gst: "03", name: "Punjab", type: "STATE" },
  { code: "RJ", gst: "08", name: "Rajasthan", type: "STATE" },
  { code: "SK", gst: "11", name: "Sikkim", type: "STATE" },
  { code: "TN", gst: "33", name: "Tamil Nadu", type: "STATE" },
  { code: "TG", gst: "36", name: "Telangana", type: "STATE" },
  { code: "TR", gst: "16", name: "Tripura", type: "STATE" },
  { code: "UP", gst: "09", name: "Uttar Pradesh", type: "STATE" },
  { code: "UT", gst: "05", name: "Uttarakhand", type: "STATE" },
  { code: "WB", gst: "19", name: "West Bengal", type: "STATE" },
] as const;
export type IndianStateCode = (typeof INDIAN_STATES)[number]["code"];
export const INDIAN_STATE_CODES = INDIAN_STATES.map((s) => s.code) as [
  IndianStateCode,
  ...IndianStateCode[],
];

/** Valid GST state codes: the states above, plus 97 (other territory) and 99 (centre jurisdiction). */
const GST_STATE_CODES = new Set<string>([...INDIAN_STATES.map((s) => s.gst), "97", "99"]);

/** Fourth PAN character: type of holder (P person, C company, F firm, ...). */
const PAN_HOLDER_TYPES = "ABCFGHJLPT";
const PAN_RE = /^[A-Z]{3}[A-Z][A-Z]\d{4}[A-Z]$/;

export function normalizeTaxId(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}

/** Checks the PAN format: 5 letters, 4 digits, 1 letter; 4th letter is a valid holder type. */
export function isValidPan(value: string): boolean {
  const pan = normalizeTaxId(value);
  return PAN_RE.test(pan) && PAN_HOLDER_TYPES.includes(pan[3]!);
}

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The GSTIN check character (15th) for the first 14 characters (mod-36 algorithm). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = GSTIN_CHARS.indexOf(first14[i]!);
    if (value < 0) throw new RangeError("Invalid GSTIN character");
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36]!;
}

/**
 * Checks a GSTIN: 2-digit state code, the holder's PAN, entity number,
 * the letter Z, and a valid check character.
 */
export function isValidGstin(value: string): boolean {
  const gstin = normalizeTaxId(value);
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return false;
  if (!GST_STATE_CODES.has(gstin.slice(0, 2))) return false;
  if (!isValidPan(gstin.slice(2, 12))) return false;
  return gstinCheckChar(gstin.slice(0, 14)) === gstin[14];
}

/** RERA numbers differ by state; we only check it is a reasonable code. */
export function isPlausibleRera(value: string): boolean {
  return /^[A-Za-z0-9/\-. ]{5,50}$/.test(value.trim());
}
