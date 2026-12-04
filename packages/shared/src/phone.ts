import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";
import { z } from "zod";

/** Phone numbers are always stored in E.164 form, e.g. +919876500001. */
export type E164Phone = string & { readonly __e164: true };

/**
 * Checks and converts a phone number typed in any common form
 * ("98765 00001", "+91-98765-00001", "098765 00001") into E.164.
 * Returns undefined if it is not a valid number.
 */
export function normalizePhone(
  input: string,
  defaultCountry: CountryCode = "IN",
): E164Phone | undefined {
  const parsed = parsePhoneNumberFromString(input, defaultCountry);
  if (!parsed || !parsed.isValid()) return undefined;
  return parsed.number as E164Phone;
}

export function isE164(value: string): value is E164Phone {
  return /^\+[1-9]\d{6,14}$/.test(value) && normalizePhone(value) === value;
}

/** Display form, e.g. "+91 98765 00001". */
export function formatPhoneInternational(value: E164Phone): string {
  return parsePhoneNumberFromString(value)?.formatInternational() ?? value;
}

/** Zod schema: accepts any common form, outputs E.164. */
export const phoneSchema = z.string().transform((value, ctx) => {
  const phone = normalizePhone(value);
  if (!phone) {
    ctx.addIssue({ code: "custom", message: "Not a valid phone number" });
    return z.NEVER;
  }
  return phone;
});
