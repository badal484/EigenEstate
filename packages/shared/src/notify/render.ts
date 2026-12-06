import { intlLocale, type Locale } from "../locales.ts";
import { formatMoney, money } from "../money.ts";
import { isE164, formatPhoneInternational } from "../phone.ts";
import { DEFAULT_TIMEZONE } from "../locales.ts";
import { isCalendarDate } from "../time.ts";

/**
 * Template rendering. Templates use {{name}} placeholders; each variable has a type so it
 * is formatted for the recipient's language:
 *   text      as given
 *   money     paise as a digit string -> ₹12,50,000
 *   date      "YYYY-MM-DD" -> 15 March 2026 (day first, month name in the language)
 *   datetime  ISO time -> 15 March 2026, 4:30 pm (India time)
 *   phone     E.164 -> +91 90000 12345
 *   url       as given (must be http/https)
 */
export const VARIABLE_TYPES = ["text", "money", "date", "datetime", "phone", "url"] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];
export interface TemplateVariable {
  name: string;
  type: VariableType;
}
export type TemplateValues = Record<string, string | number | bigint | null | undefined>;

export class RenderError extends Error {
  constructor(
    readonly code: "MISSING_VARIABLE" | "BAD_VARIABLE",
    readonly variable: string,
  ) {
    super(`${code}: ${variable}`);
    this.name = "RenderError";
  }
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

/** Variable names used in a text, in order of first appearance. */
export function placeholdersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

/** Formats one value for the language. Throws RenderError if it does not fit its type. */
export function formatValue(
  raw: string | number | bigint,
  type: VariableType,
  locale: Locale,
  name = "value",
): string {
  const value = String(raw).trim();
  switch (type) {
    case "money": {
      if (!/^-?\d+$/.test(value)) throw new RenderError("BAD_VARIABLE", name);
      return formatMoney(money(BigInt(value)), { locale });
    }
    case "date": {
      if (!isCalendarDate(value)) throw new RenderError("BAD_VARIABLE", name);
      return new Intl.DateTimeFormat(intlLocale(locale), {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${value}T00:00:00Z`));
    }
    case "datetime": {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) throw new RenderError("BAD_VARIABLE", name);
      return new Intl.DateTimeFormat(intlLocale(locale), {
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: DEFAULT_TIMEZONE,
      }).format(d);
    }
    case "phone":
      if (!isE164(value)) throw new RenderError("BAD_VARIABLE", name);
      return formatPhoneInternational(value);
    case "url":
      if (!/^https?:\/\/\S+$/.test(value)) throw new RenderError("BAD_VARIABLE", name);
      return value;
    default:
      return value;
  }
}

/**
 * Fills {{placeholders}} with formatted values. A placeholder without a value is an error
 * (a message never goes out with "{{name}}" in it). Variables not declared are text.
 */
export function renderText(
  text: string,
  values: TemplateValues,
  variables: readonly TemplateVariable[],
  locale: Locale,
): string {
  return text.replace(PLACEHOLDER, (_m, name: string) => {
    const raw = values[name];
    if (raw === undefined || raw === null || String(raw).trim() === "") {
      throw new RenderError("MISSING_VARIABLE", name);
    }
    const type = variables.find((v) => v.name === name)?.type ?? "text";
    return formatValue(raw, type, locale, name);
  });
}

/** Positional values for WhatsApp templates ({{1}}, {{2}}...), in placeholder order. */
export function positionalValues(
  text: string,
  values: TemplateValues,
  variables: readonly TemplateVariable[],
  locale: Locale,
): string[] {
  return placeholdersIn(text).map((name) => renderText(`{{${name}}}`, values, variables, locale));
}

/** Meta's format: named placeholders become {{1}}, {{2}}... */
export function toWhatsappPositional(text: string): string {
  const names = placeholdersIn(text);
  return text.replace(PLACEHOLDER, (_m, name: string) => `{{${names.indexOf(name) + 1}}}`);
}

export const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * Simple, accessible email HTML from rendered text: blank lines separate paragraphs, links
 * become clickable. The plain-text version is the text itself (plus the footer).
 */
export function emailFromText(input: {
  subject: string;
  text: string;
  locale: Locale;
  companyName: string;
  footer?: string;
  unsubscribe?: { url: string; label: string };
}): { subject: string; html: string; text: string } {
  const paragraphs = input.text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const linkify = (s: string) =>
    escapeHtml(s)
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#c2410c">$1</a>')
      .replace(/\n/g, "<br>");
  const footerHtml = [
    input.footer ? escapeHtml(input.footer) : "",
    input.unsubscribe
      ? `<a href="${escapeHtml(input.unsubscribe.url)}" style="color:#5c5a55">${escapeHtml(input.unsubscribe.label)}</a>`
      : "",
  ]
    .filter(Boolean)
    .join("<br>");
  const html = `<!doctype html>
<html lang="${input.locale}">
<head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${escapeHtml(input.subject)}</title></head>
<body style="margin:0;padding:24px;background:#fafaf8;font-family:Inter,system-ui,-apple-system,sans-serif;color:#0b0b0c;line-height:1.55">
<div style="max-width:560px;margin:0 auto;background:#ffffff;padding:32px;border:1px solid #e4e2dd;border-radius:16px">
<p style="margin:0 0 24px;font-weight:700;font-size:16px;color:#0b0b0c">${escapeHtml(input.companyName)}</p>
${paragraphs.map((p) => `<p style="margin:0 0 16px">${linkify(p)}</p>`).join("\n")}
${footerHtml ? `<hr style="border:none;border-top:1px solid #e4e2dd;margin:24px 0">\n<p style="margin:0;font-size:12px;color:#5c5a55">${footerHtml}</p>` : ""}
</div>
</body>
</html>`;
  const text = [
    input.text.trim(),
    ...(input.footer || input.unsubscribe ? ["", "--"] : []),
    ...(input.footer ? [input.footer] : []),
    ...(input.unsubscribe ? [`${input.unsubscribe.label}: ${input.unsubscribe.url}`] : []),
  ].join("\n");
  return { subject: input.subject, html, text };
}
