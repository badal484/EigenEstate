/** Node-only helpers (not for the browser bundle). */
import { existsSync } from "node:fs";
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
