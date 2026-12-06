/**
 * Reads the app's routes straight from the router (apps/web/src/App.tsx), with the permission
 * each one checks, and the permission matrix from docs/permissions.md. Nothing is listed by hand,
 * so a new screen is audited automatically.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../env.ts";

export interface AuditRoute {
  /** e.g. "/contacts/:id" */
  path: string;
  /** The permission the screen checks, if any. */
  permission?: string;
  /** Needs an active company (inside RequireCompany). */
  company: boolean;
  platform: boolean;
  devOnly: boolean;
}

export const ROLES = ["OWNER", "ADMIN", "MANAGER", "AGENT", "CHANNEL_PARTNER", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];

export function readRoutes(): AuditRoute[] {
  const src = readFileSync(join(REPO_ROOT, "apps/web/src/App.tsx"), "utf8");
  const routes: AuditRoute[] = [];
  const re = /path:\s*"([^"]+)"|index:\s*true/g;
  const matches = [...src.matchAll(re)];
  const platformStart = src.indexOf('path: "platform"');
  const platformEnd = src.indexOf('path: "*"');
  for (const [n, m] of matches.entries()) {
    const raw = m[1];
    const at = m.index!;
    const next = matches[n + 1]?.index ?? src.length;
    const chunk = src.slice(at, next);
    // Inside `...(import.meta.env.DEV ? [ ... ] : [])`: development builds only.
    const devAt = src.lastIndexOf("import.meta.env.DEV", at);
    const devOnly = devAt >= 0 && at - devAt < 200 && src.indexOf(": []", devAt) > at;
    const platform = at > platformStart && at < platformEnd && platformStart > 0;
    if (raw === undefined) {
      // index routes: "/" home, or the platform home
      if (platform) routes.push({ path: "/platform", company: false, platform, devOnly: false });
      else if (!routes.some((r) => r.path === "/"))
        routes.push({ path: "/", company: false, platform: false, devOnly: false });
      continue;
    }
    if (raw === "*" || raw === "/" || raw === "platform" || raw.startsWith("/")) continue; // auth pages and wrappers
    const permission =
      /guarded\("([^"]+)"/.exec(chunk)?.[1] ?? /permission="([^"]+)"/.exec(chunk)?.[1];
    const path = platform ? `/platform/${raw}` : `/${raw}`;
    // Module route arrays (crmRoutes, ...) are spread inside RequireCompany.
    const company =
      !platform &&
      !["onboarding", "account", "account/sessions", "account/two-step", "dev/ui"].includes(raw);
    routes.push({ path, permission, company, platform, devOnly });
  }
  return routes;
}

/** ROLE_PERMISSIONS as written in docs/permissions.md (a unit test keeps it equal to the code). */
export function readPermissionMatrix(): Record<Role, Set<string>> {
  const md = readFileSync(join(REPO_ROOT, "docs/permissions.md"), "utf8");
  const block = /```text\n([\s\S]*?)```/.exec(md)![1]!;
  const lines = block.trim().split("\n");
  const header = lines[0]!.split("|").map((c) => c.trim());
  const matrix = Object.fromEntries(ROLES.map((r) => [r, new Set<string>()])) as Record<
    Role,
    Set<string>
  >;
  for (const line of lines.slice(1)) {
    const cells = line.split("|").map((c) => c.trim());
    for (const [i, role] of header.entries()) {
      if (i === 0) continue;
      if (cells[i] === "yes") matrix[role as Role].add(cells[0]!);
    }
  }
  return matrix;
}

/** All translation key paths of the English file, to spot raw keys on screen. */
export function readTranslationKeys(): string[] {
  const en = JSON.parse(readFileSync(join(REPO_ROOT, "apps/web/src/locales/en.json"), "utf8"));
  const out: string[] = [];
  const walk = (o: Record<string, unknown>, p: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === "object") walk(v as Record<string, unknown>, `${p}${k}.`);
      else out.push(`${p}${k}`);
    }
  };
  walk(en, "");
  return out;
}

export function englishText(key: string): string {
  const en = JSON.parse(readFileSync(join(REPO_ROOT, "apps/web/src/locales/en.json"), "utf8"));
  return key.split(".").reduce((o, k) => o?.[k], en) as unknown as string;
}
