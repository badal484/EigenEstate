import type { Locale } from "@eigen/shared";
import { catalogFor, type EmailTemplate } from "./templates.ts";

export type TemplateVars = Record<string, string>;

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Fills {placeholders}. Unknown placeholders are left visible so tests catch them. */
export function fill(text: string, vars: TemplateVars): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => vars[key] ?? match);
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/**
 * Builds a simple email: plain HTML (no images or scripts, readable with styles off)
 * plus a text version with the same content.
 */
export function renderEmail(
  template: EmailTemplate,
  locale: Locale,
  vars: TemplateVars & { name: string },
  link?: string,
): RenderedEmail {
  const catalog = catalogFor(locale);
  const t = catalog[template];
  const subject = fill(t.subject, vars);
  const heading = fill(t.heading, vars);
  const greeting = fill(catalog.greeting, vars);
  const body = t.body.map((p) => fill(p, vars));
  const note = t.note ? fill(t.note, vars) : undefined;
  const footer = catalog.footer;

  const p = (s: string) => `<p style="margin:0 0 16px">${escapeHtml(s)}</p>`;
  const button =
    link && t.button
      ? `<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#0b0b0c;color:#ffffff;padding:12px 24px;border-radius:9999px;font-weight:600;text-decoration:none;display:inline-block">${escapeHtml(t.button)}</a></p>
<p style="margin:0 0 16px;font-size:13px;color:#5c5a55">${escapeHtml(link)}</p>`
      : "";
  const html = `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#fafaf8;font-family:Inter,system-ui,-apple-system,sans-serif;color:#0b0b0c;line-height:1.55">
<div style="max-width:560px;margin:0 auto;background:#ffffff;padding:32px;border:1px solid #e4e2dd;border-radius:16px">
<p style="margin:0 0 24px;font-weight:700;font-size:16px;color:#0b0b0c">Eigen Estate</p>
<h1 style="font-size:20px;margin:0 0 16px;color:#0b0b0c">${escapeHtml(heading)}</h1>
${p(greeting)}
${body.map(p).join("\n")}
${button}
${note ? `<p style="margin:0 0 16px;font-size:13px;color:#5c5a55">${escapeHtml(note)}</p>` : ""}
<hr style="border:none;border-top:1px solid #e4e2dd;margin:24px 0">
<p style="margin:0;font-size:12px;color:#5c5a55">${escapeHtml(footer)}</p>
</div>
</body>
</html>`;

  const text = [
    heading,
    "",
    greeting,
    "",
    ...body.flatMap((b) => [b, ""]),
    ...(link && t.button ? [`${t.button}: ${link}`, ""] : []),
    ...(note ? [note, ""] : []),
    "--",
    footer,
  ].join("\n");

  return { subject, html, text };
}
