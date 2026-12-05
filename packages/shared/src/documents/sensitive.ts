import { verhoeffValid } from "../crm/aadhaar.ts";
import { standardDigits } from "./text.ts";

/**
 * Sensitive numbers in documents (Prompt 8).
 *
 * Aadhaar: 12 digits that pass the Verhoeff check AND sit near a keyword (Aadhaar, आधार, UID,
 * Unique Identification) or on an identity document. The first 8 digits are replaced for good
 * (XXXX-XXXX-1234) in the stored text; the image areas are blacked out separately.
 * PAN, card and bank account numbers stay in the stored text but are masked fully for the model
 * and partly on screen for people without documents.view_identity.
 */

// Verhoeff tables (dihedral group D5).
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
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/** The check digit that makes `digits` + it pass Verhoeff (for building test numbers). */
export function verhoeffCheckDigit(digits: string): number {
  let c = 0;
  const rev = [...digits].reverse();
  for (let i = 0; i < rev.length; i++) c = D[c]![P[(i + 1) % 8]![Number(rev[i])]!]!;
  return INV[c]!;
}

const AADHAAR_KEYWORDS =
  /aadhaa?r|आधार|\buid\b|unique identification|enrol?ment no|ਆਧਾਰ|આધાર|আধার|ஆதார்|ఆధార్|ಆಧಾರ್|ആധാർ|ଆଧାର/i;
/** 12 digits, optionally in groups of 4 separated by a space or hyphen. */
const TWELVE = /(?<![\d])(\d{4})[ -]?(\d{4})[ -]?(\d{4})(?![\d])/g;

export interface AadhaarMatch {
  start: number;
  end: number;
  last4: string;
}

/**
 * Aadhaar numbers in a text: Verhoeff-valid 12 digits with a keyword within 80 characters (or
 * anywhere when the caller knows it is an identity document). Works on any digit script.
 */
export function findAadhaar(
  text: string,
  options: { identityDocument?: boolean } = {},
): AadhaarMatch[] {
  // standardDigits keeps the length of the text (one character per character).
  const std = standardDigits(text);
  const out: AadhaarMatch[] = [];
  for (const m of std.matchAll(TWELVE)) {
    const digits = `${m[1]}${m[2]}${m[3]}`;
    if (!verhoeffValid(digits) || digits.startsWith("0") || digits.startsWith("1")) continue;
    const start = m.index!;
    const end = start + m[0].length;
    const around = std.slice(Math.max(0, start - 80), Math.min(std.length, end + 80));
    if (!options.identityDocument && !AADHAAR_KEYWORDS.test(around)) continue;
    out.push({ start, end, last4: m[3]! });
  }
  return out;
}

/** Replaces each Aadhaar number with XXXX-XXXX-1234 (the last 4 digits stay). */
export function maskAadhaar(
  text: string,
  options: { identityDocument?: boolean } = {},
): { text: string; count: number } {
  const matches = findAadhaar(text, options);
  let out = text;
  for (const m of [...matches].reverse()) {
    out = `${out.slice(0, m.start)}XXXX-XXXX-${m.last4}${out.slice(m.end)}`;
  }
  return { text: out, count: matches.length };
}

const PAN = /\b([A-Z]{3}[ABCFGHLJPT][A-Z])(\d{4})([A-Z])\b/g;
const CARD = /(?<![\d])(\d{4})[ -]?(\d{4})[ -]?(\d{4})[ -]?(\d{1,7})(?![\d])/g;
const ACCOUNT_KEYWORD = /a\/?c\b|account|acct|khata|खाता|ac no/i;
const LONG_NUMBER = /(?<![\d])\d{9,18}(?![\d])/g;

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * Masks PAN, card and bank account numbers. `model` replaces them completely (the model never
 * sees them); `display` keeps the last 4 characters for people without documents.view_identity.
 */
export function maskFinancial(text: string, mode: "model" | "display"): string {
  const keep4 = (s: string, label: string) =>
    mode === "model" ? `[${label}]` : `${"X".repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
  let out = text;
  out = out.replace(PAN, (m) => keep4(m, "PAN"));
  out = out.replace(CARD, (m) => {
    const digits = m.replace(/[ -]/g, "");
    return digits.length >= 13 && digits.length <= 19 && luhnValid(digits)
      ? keep4(digits, "CARD")
      : m;
  });
  out = out.replace(LONG_NUMBER, (m, offset: number) => {
    const before = out.slice(Math.max(0, offset - 40), offset);
    return ACCOUNT_KEYWORD.test(before) ? keep4(m, "ACCOUNT") : m;
  });
  return out;
}
