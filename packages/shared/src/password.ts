/**
 * Password rules (shared by the web app and the API):
 * - at least 10 characters, at most 128
 * - not one of the most common passwords (checked on the server with the bundled list)
 * - does not contain the person's email name or own name
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordProblem = "TOO_SHORT" | "TOO_LONG" | "TOO_COMMON" | "CONTAINS_PERSONAL_INFO";

export interface PasswordCheckContext {
  email?: string;
  name?: string;
  /** Returns true if the (lower-cased) word is a common password. Server-side only. */
  isCommon?: (word: string) => boolean;
}

/** Strips trailing digits/symbols and common substitutions: "P@ssw0rd2024!" -> "password". */
export function passwordBaseWord(password: string): string {
  return password
    .toLowerCase()
    .replace(/[0-9!@#$%^&*()_+\-=.,?~`'"\s]+$/g, "")
    .replace(/@/g, "a")
    .replace(/0/g, "o")
    .replace(/[1!]/g, "i")
    .replace(/3/g, "e")
    .replace(/\$/g, "s");
}

export function checkPassword(password: string, ctx: PasswordCheckContext = {}): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) problems.push("TOO_SHORT");
  if (password.length > PASSWORD_MAX_LENGTH) problems.push("TOO_LONG");
  const lower = password.toLowerCase();
  if (ctx.isCommon && (ctx.isCommon(lower) || ctx.isCommon(passwordBaseWord(password)))) {
    problems.push("TOO_COMMON");
  }
  const personal = [ctx.email?.split("@")[0], ...(ctx.name?.split(/\s+/) ?? [])]
    .map((s) => s?.toLowerCase().trim())
    .filter((s): s is string => !!s && s.length >= 4);
  if (personal.some((p) => lower.includes(p))) problems.push("CONTAINS_PERSONAL_INFO");
  return problems;
}

/**
 * Rough strength score for the meter, 0 (very weak) to 4 (strong).
 * Based on length, variety of characters and simple patterns.
 */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (!password) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  let score = 0;
  if (password.length >= PASSWORD_MIN_LENGTH) score++;
  if (password.length >= 14) score++;
  if (password.length >= 18) score++;
  if (classes >= 3) score++;
  if (/(.)\1{2,}/.test(password) || /^(?:0123|1234|abcd|qwer|asdf)/i.test(password)) score--;
  if (password.length < PASSWORD_MIN_LENGTH) score = Math.min(score, 1);
  return Math.max(0, Math.min(4, score)) as 0 | 1 | 2 | 3 | 4;
}
