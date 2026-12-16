/**
 * Rule 3 (one notification hub): every message leaves through the hub. Only the adapters in
 * apps/worker/src/notify/adapters may talk to a message provider, and only the hub's delivery
 * code may call the platform email sender. A new module that sends directly fails here.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const SCAN = ["apps", "packages"];
const SKIP = new Set(["node_modules", "dist", "test", "e2e", ".turbo", "coverage", "generated"]);

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const ADAPTERS = "apps/worker/src/notify/adapters/";
const PROVIDER_PATTERNS: Array<[RegExp, string[]]> = [
  [/from\s+["']nodemailer["']/, [ADAPTERS]],
  [/@aws-sdk\/client-(ses|sesv2|sns)/, [ADAPTERS]],
  [/graph\.facebook\.com/, [ADAPTERS, "packages/shared/src/config.ts"]],
  [
    /api\.plivo\.com/,
    // sample.ts: Plivo text-to-speech for "Play sample" in voice settings (ADR 0069), a voice and
    // never a message, like the Sarvam voice next to it.
    [ADAPTERS, "packages/shared/src/config.ts", "packages/agent/src/voice/sample.ts"],
  ],
  [/api\.twilio\.com|api\.sendgrid\.com|api\.msg91\.com/, [ADAPTERS]],
];

describe("one notification hub", () => {
  const all = SCAN.flatMap((d) => files(join(ROOT, d))).map((f) => ({
    path: relative(ROOT, f).split("\\").join("/"),
    text: readFileSync(f, "utf8"),
  }));

  it("finds the source files", () => {
    expect(all.length).toBeGreaterThan(50);
  });

  it("only the adapters folder talks to message providers", () => {
    const offenders: string[] = [];
    for (const [pattern, allowed] of PROVIDER_PATTERNS) {
      for (const f of all) {
        if (pattern.test(f.text) && !allowed.some((a) => f.path.startsWith(a))) {
          offenders.push(`${f.path}: ${pattern}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("only the hub's delivery code calls the platform email sender", () => {
    const allowed = ["apps/worker/src/notify/"];
    const offenders = all
      .filter((f) => /\b(platform|sender)\.send\(/.test(f.text))
      .filter((f) => !allowed.some((a) => f.path.startsWith(a)))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });
});
