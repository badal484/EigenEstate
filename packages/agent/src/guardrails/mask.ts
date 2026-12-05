import { asciiDigits } from "./digits.ts";

/**
 * Text is masked before it reaches the model.
 *  - Never needed and never to be repeated: Aadhaar numbers, card numbers, passwords, PAN.
 *    Replaced for good ("[AADHAAR]", "[CARD]", "[PASSWORD]", "[PAN]").
 *  - Needed by tools but not by the model: phone numbers, emails and one-time codes. Replaced
 *    by placeholders ("[PHONE_1]", "[EMAIL_1]", "[CODE_1]") that only tools can turn back into
 *    the real value (see unmask). The model never sees them.
 */
export type SensitiveKind = "AADHAAR" | "CARD" | "PASSWORD" | "PAN" | "OTP";

export interface MaskVault {
  values: Map<string, string>;
  counters: Record<string, number>;
}

export const newVault = (): MaskVault => ({ values: new Map(), counters: {} });

export interface MaskResult {
  text: string;
  /** Sensitive numbers the customer shared (the advisor asks them not to). */
  found: SensitiveKind[];
}

function luhnOk(digits: string): boolean {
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

function keep(vault: MaskVault, kind: string, value: string): string {
  for (const [token, v] of vault.values)
    if (v === value && token.startsWith(`[${kind}_`)) return token;
  const n = (vault.counters[kind] = (vault.counters[kind] ?? 0) + 1);
  const token = `[${kind}_${n}]`;
  vault.values.set(token, value);
  return token;
}

const OTP_WORDS = String.raw`(?:otp|o\.t\.p|one[-\s]?time\s*(?:password|code)|verification\s*code|code|pin|ओटीपी|कोड|पिन)`;
const PASSWORD_WORDS = String.raw`(?:password|passwd|pwd|पासवर्ड|पासवर्ड)`;

export function maskForModel(input: string, vault: MaskVault): MaskResult {
  const found = new Set<SensitiveKind>();
  let text = asciiDigits(input);

  // Passwords: "password is xyz", "pwd: xyz".
  text = text.replace(
    new RegExp(String.raw`(${PASSWORD_WORDS}\s*(?:is|hai|है|:|=|-)?\s*)(\S+)`, "giu"),
    (_m, lead: string) => {
      found.add("PASSWORD");
      return `${lead}[PASSWORD]`;
    },
  );
  // One-time codes near a code word (kept for tools, hidden from the model).
  text = text.replace(
    new RegExp(String.raw`(${OTP_WORDS}[^\d\n]{0,20})(\d{4,8})(?!\d)`, "giu"),
    (_m, lead: string, code: string) => {
      found.add("OTP");
      return `${lead}${keep(vault, "CODE", code)}`;
    },
  );
  // Card numbers: 13-19 digits (spaces/hyphens allowed) passing the Luhn check.
  text = text.replace(/(?<![\w])(?:\d[ -]?){12,18}\d(?![\w])/g, (m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhnOk(digits)) {
      found.add("CARD");
      return "[CARD]";
    }
    return m;
  });
  // Aadhaar: 12 digits, optionally 4-4-4 (never starts with 0 or 1). Not after "+": an
  // E.164 phone such as +919876543210 is also 12 digits.
  text = text.replace(/(?<![\w+-])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\w-])/g, () => {
    found.add("AADHAAR");
    return "[AADHAAR]";
  });
  // PAN: ABCDE1234F.
  text = text.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, () => {
    found.add("PAN");
    return "[PAN]";
  });
  // Emails and phone numbers: kept for tools.
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) =>
    keep(vault, "EMAIL", m),
  );
  text = text.replace(
    /(?<![\w])(?:\+91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![\w])|(?<![\w])\+\d{1,3}[\s-]?\d(?:[\s-]?\d){6,13}(?![\w-])/g,
    (m) => keep(vault, "PHONE", m.replace(/[\s-]/g, "")),
  );
  return { text, found: [...found] };
}

/** Turns placeholders in a tool input back into the real values (only the tool sees them). */
export function unmask<T>(value: T, vault: MaskVault): T {
  if (typeof value === "string") {
    return value.replace(/\[(?:PHONE|EMAIL|CODE)_\d+\]/g, (t) => vault.values.get(t) ?? t) as T;
  }
  if (Array.isArray(value)) return value.map((v) => unmask(v, vault)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, unmask(v, vault)]),
    ) as T;
  }
  return value;
}

/** Last line of defence on the way out: the advisor never repeats such numbers. */
export function maskOutgoing(text: string): string {
  const vault = newVault();
  const masked = maskForModel(text, vault).text;
  // Placeholders the model should not have produced are removed; codes stay hidden.
  return masked.replace(/\[(?:PHONE|EMAIL|CODE)_\d+\]/g, (t) =>
    t.startsWith("[CODE") ? "[CODE]" : (vault.values.get(t) ?? t),
  );
}
