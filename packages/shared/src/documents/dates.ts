import { standardDigits } from "./text.ts";

/**
 * Dates as written in Indian property documents (Prompt 8): day first ("05/04/2027",
 * "5th April 2027", "05-Apr-27"), English, Hindi and Marathi month names. A numeric date whose
 * day could also be a month ("05/04/2027") is read day-first and flagged AMBIGUOUS so a person
 * checks it. Nothing is guessed: an unreadable date returns null.
 */

const MONTHS: Array<[RegExp, number]> = [
  [/^(jan(uary)?|जनवरी|जानेवारी)$/i, 1],
  [/^(feb(ruary)?|फ़रवरी|फरवरी|फेब्रुवारी)$/i, 2],
  [/^(mar(ch)?|मार्च)$/i, 3],
  [/^(apr(il)?|अप्रैल|अप्रेल|एप्रिल)$/i, 4],
  [/^(may|मई|मे)$/i, 5],
  [/^(june?|जून)$/i, 6],
  [/^(july?|जुलाई|जुलै)$/i, 7],
  [/^(aug(ust)?|अगस्त|ऑगस्ट|ऑगस्ट)$/i, 8],
  [/^(sep(t(ember)?)?|सितंबर|सितम्बर|सप्टेंबर)$/i, 9],
  [/^(oct(ober)?|अक्टूबर|अक्तूबर|ऑक्टोबर)$/i, 10],
  [/^(nov(ember)?|नवंबर|नवम्बर|नोव्हेंबर)$/i, 11],
  [/^(dec(ember)?|दिसंबर|दिसम्बर|डिसेंबर)$/i, 12],
];

export function monthNumber(word: string): number | null {
  const w = word.replace(/\.$/, "").trim();
  for (const [re, n] of MONTHS) if (re.test(w)) return n;
  return null;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (y: number, m: number) =>
  [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;

const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function valid(y: number, m: number, d: number): boolean {
  return y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

const fullYear = (y: number) => (y < 100 ? (y < 70 ? 2000 + y : 1900 + y) : y);

export interface ParsedDate {
  date: string;
  /** A numeric date whose day and month could be swapped. */
  ambiguous: boolean;
}

/** Reads one date from a short text (the value of a field). */
export function parseIndianDate(input: string): ParsedDate | null {
  const s = standardDigits(input).replace(/\s+/g, " ").trim();
  // ISO already.
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return valid(y, mo, d) ? { date: ymd(y, mo, d), ambiguous: false } : null;
  }
  // 05/04/2027, 5.4.27, 05-04-2027 (day first).
  m = /(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?!\d)/.exec(s);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = fullYear(Number(m[3]));
    if (!valid(y, mo, d)) return null;
    return { date: ymd(y, mo, d), ambiguous: d <= 12 && mo <= 12 && d !== mo };
  }
  // 5th April 2027, 05-Apr-2027, 5 अप्रैल 2027
  m =
    /(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s,.-]*(?:day of\s+)?([\p{L}\p{M}.]+)[\s,.-]*(\d{4}|\d{2})(?!\d)/u.exec(
      s,
    );
  if (m) {
    const mo = monthNumber(m[2]!);
    const d = Number(m[1]);
    const y = fullYear(Number(m[3]));
    if (mo && valid(y, mo, d)) return { date: ymd(y, mo, d), ambiguous: false };
  }
  // April 5, 2027
  m = /([\p{L}\p{M}.]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/u.exec(s);
  if (m) {
    const mo = monthNumber(m[1]!);
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (mo && valid(y, mo, d)) return { date: ymd(y, mo, d), ambiguous: false };
  }
  return null;
}

/** Adds calendar months; a day that does not exist becomes the month's last day (31 Oct + 4 = 28/29 Feb). */
export function addMonthsClamped(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return ymd(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function addDaysTo(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function endOfMonth(date: string): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return ymd(y, m, daysInMonth(y, m));
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** A date relative to something that has not happened yet ("within 30 days of possession"). */
export interface RelativeDate {
  trigger: string;
  offsetDays: number;
}

export const RELATIVE_TRIGGERS = [
  "AGREEMENT_EXECUTION",
  "BOOKING",
  "POSSESSION",
  "OCCUPANCY_CERTIFICATE",
  "REGISTRATION",
  "DEMAND_LETTER",
  "LOAN_DISBURSEMENT",
  "CONSTRUCTION_STAGE",
] as const;
export type RelativeTrigger = (typeof RELATIVE_TRIGGERS)[number];
