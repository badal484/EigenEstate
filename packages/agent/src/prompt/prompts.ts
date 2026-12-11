import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The advisor's instructions live in versioned files in the repository (prompts/advisor/<v>/).
 * Every reply records the version used: "<version>@<first 8 hex of the files' SHA-256>", so a
 * change to a file is visible in the logs even without a new version folder.
 */
export const CURRENT_PROMPT_VERSION = "v17";

export interface PromptSet {
  /** e.g. "v1@3fa2c1d0" */
  id: string;
  version: string;
  system: string;
  persona: string;
  context: string;
  correction: string;
}

const cache = new Map<string, PromptSet>();

/** Finds prompts/advisor: ADVISOR_PROMPTS_DIR, else walking up from here and from the working directory. */
export function promptsRoot(): string {
  if (process.env.ADVISOR_PROMPTS_DIR) return process.env.ADVISOR_PROMPTS_DIR;
  const starts = [path.dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of starts) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
      const candidate = path.join(dir, "prompts", "advisor");
      if (existsSync(candidate)) return candidate;
      dir = path.dirname(dir);
    }
  }
  throw new Error("prompts/advisor not found: set ADVISOR_PROMPTS_DIR");
}

export function loadPrompts(version = CURRENT_PROMPT_VERSION): PromptSet {
  const hit = cache.get(version);
  if (hit) return hit;
  if (!/^v\d+$/.test(version)) throw new Error(`bad prompt version ${version}`);
  const dir = path.join(promptsRoot(), version);
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as {
    version: string;
    files: Record<"system" | "persona" | "context" | "correction", string>;
  };
  const read = (f: string) => readFileSync(path.join(dir, f), "utf8");
  const files = {
    system: read(manifest.files.system),
    persona: read(manifest.files.persona),
    context: read(manifest.files.context),
    correction: read(manifest.files.correction),
  };
  const hash = createHash("sha256")
    .update(JSON.stringify([manifest.version, files]))
    .digest("hex")
    .slice(0, 8);
  const set: PromptSet = { id: `${manifest.version}@${hash}`, version: manifest.version, ...files };
  cache.set(version, set);
  return set;
}

/** Fills {{name}} placeholders. Values never introduce new placeholders. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) =>
    (values[key] ?? "").replace(/\{\{|\}\}/g, ""),
  );
}

/** The company's cities for the prompt ("Bengaluru, Mysuru"), or "not set". */
export function serviceCitiesLabel(cities: readonly string[] | null | undefined): string {
  return (
    (cities ?? [])
      .map((c) => safeSetting(c, 40))
      .filter(Boolean)
      .join(", ") || "not set"
  );
}

/** Company-written settings are short, single-line and cannot fake headings or tags. */
export function safeSetting(value: string | null | undefined, max = 200): string {
  return (value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[<>#`]/g, "")
    .replace(/\{\{|\}\}/g, "")
    .trim()
    .slice(0, max);
}
