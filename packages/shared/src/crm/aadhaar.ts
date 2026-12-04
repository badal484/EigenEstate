/**
 * Aadhaar numbers must never be stored in the CRM. This finds Aadhaar-like numbers in
 * free text: 12 digits (optionally in groups of 4), not starting with 0 or 1, that pass
 * the Verhoeff checksum Aadhaar uses. The checksum keeps false alarms (prices, phone
 * numbers with country code, unit numbers) rare.
 */
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verhoeffValid(digits: string): boolean {
  let c = 0;
  const arr = digits.split("").reverse().map(Number);
  for (let i = 0; i < arr.length; i++) c = D[c]![P[i % 8]![arr[i]!]!]!;
  return c === 0;
}

const CANDIDATE = /(?<![\d+])([2-9]\d{3})[ -]?(\d{4})[ -]?(\d{4})(?!\d)/g;

export function containsAadhaarLikeNumber(text: string | null | undefined): boolean {
  if (!text) return false;
  for (const m of text.matchAll(CANDIDATE)) {
    if (verhoeffValid(`${m[1]}${m[2]}${m[3]}`)) return true;
  }
  return false;
}

/** Returns the names of fields that contain an Aadhaar-like number. */
export function fieldsWithAadhaar(values: Record<string, unknown>): string[] {
  const found: string[] = [];
  const visit = (path: string, v: unknown) => {
    if (typeof v === "string") {
      if (containsAadhaarLikeNumber(v)) found.push(path);
    } else if (Array.isArray(v)) {
      v.forEach((item, i) => visit(`${path}.${i}`, item));
    } else if (v && typeof v === "object") {
      for (const [k, item] of Object.entries(v)) visit(path ? `${path}.${k}` : k, item);
    }
  };
  visit("", values);
  return found;
}
