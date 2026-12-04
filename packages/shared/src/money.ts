import { z } from "zod";
import type { Locale } from "./locales.ts";
import { intlLocale } from "./locales.ts";

/**
 * Money is always an integer number of minor units (paise for INR) as a BigInt,
 * plus an ISO 4217 currency code. Never use floating point numbers for money.
 * In the database: amount_minor BIGINT + currency CHAR(3).
 */
export interface Money {
  readonly amountMinor: bigint;
  readonly currency: CurrencyCode;
}

export const CURRENCIES = { INR: { minorUnits: 2 } } as const;
export type CurrencyCode = keyof typeof CURRENCIES;
export const currencyCodeSchema = z.enum(Object.keys(CURRENCIES) as [CurrencyCode]);

/** JSON-safe form for APIs: the amount travels as a string of digits. */
export const moneyJsonSchema = z.object({
  amountMinor: z.string().regex(/^-?\d+$/, "amountMinor must be an integer string"),
  currency: currencyCodeSchema,
});
export type MoneyJson = z.infer<typeof moneyJsonSchema>;

export function money(
  amountMinor: bigint | number | string,
  currency: CurrencyCode = "INR",
): Money {
  if (typeof amountMinor === "number" && !Number.isSafeInteger(amountMinor)) {
    throw new RangeError(`Money amount must be a safe integer of minor units, got ${amountMinor}`);
  }
  if (typeof amountMinor === "string" && !/^-?\d+$/.test(amountMinor)) {
    throw new RangeError(`Money amount must be an integer string, got "${amountMinor}"`);
  }
  return Object.freeze({ amountMinor: BigInt(amountMinor), currency });
}

export const toMoneyJson = (m: Money): MoneyJson => ({
  amountMinor: m.amountMinor.toString(),
  currency: m.currency,
});
export const fromMoneyJson = (j: MoneyJson): Money => money(j.amountMinor, j.currency);

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new TypeError(`Cannot combine ${a.currency} with ${b.currency}`);
  }
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amountMinor + b.amountMinor, a.currency);
}

export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amountMinor - b.amountMinor, a.currency);
}

export function sumMoney(items: readonly Money[], currency: CurrencyCode = "INR"): Money {
  return items.reduce((acc, m) => addMoney(acc, m), money(0n, currency));
}

export function compareMoney(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amountMinor === b.amountMinor ? 0 : a.amountMinor < b.amountMinor ? -1 : 1;
}

/**
 * Parses a rupee amount typed by a person ("12,50,000", "₹ 1,999.50") into money,
 * without floating point. Rejects more than two decimal places.
 */
export function parseRupees(input: string): Money {
  const cleaned = input
    .replace(/[₹,\s]/g, "")
    .replace(/^INR/i, "")
    .replace(/^Rs\.?/i, "");
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) throw new RangeError(`Not a valid rupee amount: "${input}"`);
  const [, sign, whole = "0", fraction = ""] = match;
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return money(sign === "-" ? -minor : minor, "INR");
}

/** Exact decimal string (e.g. "1250000.50") built from minor units with BigInt maths. */
function toDecimalString(m: Money): string {
  const units = CURRENCIES[m.currency].minorUnits;
  const factor = 10n ** BigInt(units);
  const negative = m.amountMinor < 0n;
  const abs = negative ? -m.amountMinor : m.amountMinor;
  const whole = abs / factor;
  const fraction = (abs % factor).toString().padStart(units, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

/**
 * Formats money in Indian style, e.g. ₹12,50,000 or ₹1,999.50.
 * Paise are shown only when non-zero unless `alwaysShowPaise` is set.
 */
export function formatMoney(
  m: Money,
  options: { locale?: Locale; alwaysShowPaise?: boolean } = {},
): string {
  const hasPaise = m.amountMinor % 100n !== 0n;
  const digits = hasPaise || options.alwaysShowPaise ? 2 : 0;
  const formatter = new Intl.NumberFormat(intlLocale(options.locale ?? "en"), {
    style: "currency",
    currency: m.currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  // Intl formats decimal strings exactly (no float conversion).
  return formatter.format(toDecimalString(m) as unknown as number);
}

const INDIAN_UNITS: Partial<Record<Locale, { lakh: string; crore: string }>> = {
  en: { lakh: "lakh", crore: "crore" },
  hi: { lakh: "लाख", crore: "करोड़" },
  mr: { lakh: "लाख", crore: "कोटी" },
};

/** Rounds |minor| / divisor to 2 decimals (half up) and trims trailing zeros. */
function scaled(absMinor: bigint, divisorMinor: bigint): string {
  const hundredths = (absMinor * 100n + divisorMinor / 2n) / divisorMinor;
  const whole = hundredths / 100n;
  const fraction = (hundredths % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/**
 * Short Indian wording: ₹12.5 lakh, ₹1.25 crore. Below one lakh it falls back
 * to the full amount (₹99,999). Only INR is supported.
 */
export function formatIndianWords(m: Money, options: { locale?: Locale } = {}): string {
  if (m.currency !== "INR") throw new TypeError("Lakh/crore wording is only for INR");
  const units = INDIAN_UNITS[options.locale ?? "en"] ?? INDIAN_UNITS.en!;
  const abs = m.amountMinor < 0n ? -m.amountMinor : m.amountMinor;
  const sign = m.amountMinor < 0n ? "-" : "";
  const CRORE = 1_00_00_000n * 100n;
  const LAKH = 1_00_000n * 100n;
  if (abs >= CRORE) return `${sign}₹${scaled(abs, CRORE)} ${units.crore}`;
  if (abs >= LAKH) return `${sign}₹${scaled(abs, LAKH)} ${units.lakh}`;
  return formatMoney(m, options);
}
