/** Node-only helpers (not for the browser bundle). */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

export { createLogger, type Logger } from "./logger.ts";
export * from "./notify/signatures.ts";
export * from "./ops-status.ts";
export * from "./ssrf.ts";
export * from "./telemetry.ts";

/**
 * Loads the repository's .env file (if present) into process.env.
 * Values already set in the real environment win. Looks upward from `startDir`
 * for the folder that has pnpm-workspace.yaml.
 */
export function loadDotEnv(startDir: string = process.cwd()): string | undefined {
  const root = findRepoRoot(startDir);
  if (!root) return undefined;
  const file = join(root, ".env");
  if (!existsSync(file)) return undefined;
  process.loadEnvFile(file);
  return file;
}

/** The repository folder (the one with pnpm-workspace.yaml), looking upward from startDir. */
export function findRepoRoot(startDir: string = process.cwd()): string | undefined {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Resolves a path from settings: absolute as given, relative to the repository folder. */
export function resolveFromRepo(path: string): string {
  return isAbsolute(path) ? path : join(findRepoRoot() ?? process.cwd(), path);
}

/** Runs parse() and, on a configuration error, prints it and stops the process. */
export function loadConfigOrExit<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    process.stderr.write(`\n${error instanceof Error ? error.message : String(error)}\n\n`);
    process.exit(1);
  }
}

let commonPasswords: Set<string> | undefined;

/** True if the (lower-cased) word is in the bundled list of 10,000 common passwords. */
export function isCommonPassword(word: string): boolean {
  if (!commonPasswords) {
    const file = new URL("../data/common-passwords.txt", import.meta.url);
    commonPasswords = new Set(
      readFileSync(file, "utf8")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#")),
    );
  }
  return commonPasswords.has(word.toLowerCase());
}

/**
 * A new secret for a link or cookie: 32 random bytes, URL-safe.
 * Only its hash (hashToken) is stored, so a database copy cannot be used to sign in.
 */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 (hex) of a token. Tokens are long and random, so a plain hash is enough. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
