/** Node-only helpers (not for the browser bundle). */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export { createLogger, type Logger } from "./logger.ts";

/**
 * Loads the repository's .env file (if present) into process.env.
 * Values already set in the real environment win. Looks upward from `startDir`
 * for the folder that has pnpm-workspace.yaml.
 */
export function loadDotEnv(startDir: string = process.cwd()): string | undefined {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
      const file = join(dir, ".env");
      if (existsSync(file)) {
        process.loadEnvFile(file);
        return file;
      }
      return undefined;
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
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
