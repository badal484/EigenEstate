/**
 * Hides personal data and secrets before anything is written to logs:
 * phone numbers, emails, Aadhaar-like 12-digit numbers, bearer tokens,
 * and the values of keys such as password/token/authorization.
 */

export const REDACTED = "[REDACTED]";

/** Keys whose values are always hidden, whatever they contain (case-insensitive, partial match). */
const SENSITIVE_KEY_RE =
  /pass(word|code)?|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|^otp|otp$|aadhaar|^pan(number)?$|phone|mobile|e-?mail/i;

const PATTERNS: Array<[RegExp, string]> = [
  // Bearer / Basic credentials in headers or text.
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, `$1 ${REDACTED}`],
  // Email addresses.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]"],
  // International numbers in E.164 or spaced/hyphenated form: +91 98765 00001.
  // (Checked before Aadhaar: "+919876500001" also has 12 digits.)
  [/(?<![\w])\+\d{1,3}[\s-]?\d(?:[\s-]?\d){6,13}(?![\w-])/g, "[PHONE]"],
  // Aadhaar-like: 12 digits, optionally grouped 4-4-4 by space or hyphen.
  [/(?<![\w-])\d{4}[ -]?\d{4}[ -]?\d{4}(?![\w-])/g, "[AADHAAR]"],
  // Indian mobile numbers without country code: 98765 00001, 0987650001.
  [/(?<![\w-])0?[6-9]\d{4}[\s-]?\d{5}(?![\w-])/g, "[PHONE]"],
];

export function redactString(value: string): string {
  let out = value;
  for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
  return out;
}

/** Deep copy of a value with personal data hidden. Handles cycles. */
export function redactValue(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Error) {
    const copy: Record<string, unknown> = {
      type: value.name,
      message: redactString(value.message),
      stack: value.stack ? redactString(value.stack) : undefined,
    };
    seen.set(value, copy);
    for (const [k, v] of Object.entries(value)) copy[k] = redactEntry(k, v, seen);
    return copy;
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) copy.push(redactValue(item, seen));
    return copy;
  }
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const [k, v] of Object.entries(value)) copy[k] = redactEntry(k, v, seen);
  return copy;
}

function redactEntry(key: string, value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (SENSITIVE_KEY_RE.test(key) && value !== null && value !== undefined && value !== "") {
    return REDACTED;
  }
  return redactValue(value, seen);
}
