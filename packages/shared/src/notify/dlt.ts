import { placeholdersIn } from "./render.ts";

/**
 * India's DLT rules for SMS: every SMS must match a template registered on the operator's
 * DLT portal, where variables are written {#var#}. Our templates use {{name}}.
 */

/** Our text in DLT form: every {{name}} becomes {#var#}. */
export function toDltText(body: string): string {
  return body.replace(/\{\{\s*[a-zA-Z][a-zA-Z0-9_]*\s*\}\}/g, "{#var#}");
}

/** DLT portals limit each variable value (commonly 30 characters; check your operator). */
export const DLT_MAX_VARIABLE_LENGTH = 30;

export type DltCheck =
  | { ok: true }
  | { ok: false; reason: "NOT_REGISTERED" | "TEXT_MISMATCH" | "VARIABLE_COUNT"; detail?: string };

/**
 * Does our SMS text match the registered DLT text exactly, apart from the variables?
 * Spaces, punctuation and letter case must be identical, because operators reject SMS
 * that differ by even one character.
 */
export function checkDltMatch(body: string, registered: string | null | undefined): DltCheck {
  if (!registered?.trim()) return { ok: false, reason: "NOT_REGISTERED" };
  const ours = toDltText(body).trim();
  const theirs = registered.trim();
  const ourVars = (ours.match(/\{#var#\}/g) ?? []).length;
  const theirVars = (theirs.match(/\{#var#\}/g) ?? []).length;
  if (ourVars !== theirVars) {
    return { ok: false, reason: "VARIABLE_COUNT", detail: `${ourVars} vs ${theirVars}` };
  }
  if (ours !== theirs) {
    let i = 0;
    while (i < ours.length && ours[i] === theirs[i]) i++;
    return { ok: false, reason: "TEXT_MISMATCH", detail: `differs at character ${i + 1}` };
  }
  return { ok: true };
}

/** Variable values longer than the DLT limit (they would be rejected by the operator). */
export function tooLongDltValues(body: string, rendered: Record<string, string>): string[] {
  return placeholdersIn(body).filter((n) => (rendered[n] ?? "").length > DLT_MAX_VARIABLE_LENGTH);
}
