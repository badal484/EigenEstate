import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The Help assistant's prompts: prompts/support/<version>/ (recorded on every turn). */
export const CURRENT_SUPPORT_PROMPT_VERSION = "v1";

export interface SupportPromptSet {
  id: string;
  version: string;
  system: string;
  correction: string;
}

const cache = new Map<string, SupportPromptSet>();

function supportRoot(): string {
  if (process.env.SUPPORT_PROMPTS_DIR) return process.env.SUPPORT_PROMPTS_DIR;
  for (const start of [path.dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
      const candidate = path.join(dir, "prompts", "support");
      if (existsSync(candidate)) return candidate;
      dir = path.dirname(dir);
    }
  }
  throw new Error("prompts/support not found: set SUPPORT_PROMPTS_DIR");
}

export function loadSupportPrompts(version = CURRENT_SUPPORT_PROMPT_VERSION): SupportPromptSet {
  const hit = cache.get(version);
  if (hit) return hit;
  if (!/^v\d+$/.test(version)) throw new Error(`bad prompt version ${version}`);
  const dir = path.join(supportRoot(), version);
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as {
    version: string;
    files: Record<"system" | "correction", string>;
  };
  const system = readFileSync(path.join(dir, manifest.files.system), "utf8");
  const correction = readFileSync(path.join(dir, manifest.files.correction), "utf8");
  const hash = createHash("sha256")
    .update(JSON.stringify([manifest.version, system, correction]))
    .digest("hex")
    .slice(0, 8);
  const set = {
    id: `support-${manifest.version}@${hash}`,
    version: manifest.version,
    system,
    correction,
  };
  cache.set(version, set);
  return set;
}
