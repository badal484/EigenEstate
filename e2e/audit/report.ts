/**
 * Turns the audit's raw results (docs/qa/.raw) into docs/qa/audit-report.md and the screenshot
 * gallery docs/qa/index.html. With AUDIT_LABEL=baseline it writes the "before" copies instead
 * (audit-baseline.md, baseline.html), which are kept as the starting point.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../env.ts";
import type { Category, Finding } from "./checks.ts";

interface Result {
  route: string;
  url: string;
  findings: Finding[];
  shot?: string;
  allowed: boolean;
}
interface Raw {
  pass: { who: string; viewport: string; theme: string; deep: boolean };
  results: Result[];
}

const QA = join(REPO_ROOT, "docs/qa");
const ORDER: Category[] = [
  "crash",
  "failed-request",
  "error-state",
  "permission",
  "raw-text",
  "stuck-loading",
  "dead-button",
  "layout",
  "touch-target",
  "emoji-icon",
  "accessibility",
  "console",
  "empty-list",
];
const TITLES: Record<Category, string> = {
  crash: "Crashes and error screens",
  "failed-request": "Failed requests",
  "error-state": "Error messages on screen",
  permission: "Permission problems",
  "raw-text": "Raw keys or broken text",
  "stuck-loading": "Stuck loading",
  "dead-button": "Buttons that do nothing",
  layout: "Layout (sideways scroll, overflow, cut-off text)",
  "touch-target": "Touch targets under 40px (phone)",
  "emoji-icon": "Emoji used as icons",
  accessibility: "Accessibility (serious and critical)",
  console: "Console errors and warnings",
  "empty-list": "Empty screens although demo data should exist",
};

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Writes the report and returns how many problems it lists (0 when nothing ran). */
export function writeReport(label = process.env.AUDIT_LABEL || "latest"): number {
  const dir = join(QA, ".raw");
  if (!existsSync(dir)) return 0;
  const raws: Raw[] = readdirSync(dir)
    .filter((f) => f.startsWith(`${label}--`) && f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Raw);
  if (!raws.length) return 0;

  // One problem = a screen + kind + text (+ size for layout problems), counted once across passes.
  interface Problem {
    module: string;
    route: string;
    category: Category;
    detail: string;
    passes: string[];
    shot?: string;
  }
  const problems = new Map<string, Problem>();
  let screens = 0;
  for (const raw of raws) {
    const passName = `${raw.pass.who} ${raw.pass.viewport} ${raw.pass.theme}`;
    for (const r of raw.results) {
      screens++;
      for (const f of r.findings) {
        const sized = f.category === "layout" || f.category === "touch-target";
        const key = `${r.route}|${f.category}|${f.detail}|${sized ? raw.pass.viewport : ""}`;
        const p = problems.get(key) ?? {
          module: r.route.split("/")[1] || "home",
          route: r.route,
          category: f.category,
          detail: f.detail,
          passes: [],
          shot: r.shot,
        };
        p.passes.push(passName);
        p.shot ??= r.shot;
        problems.set(key, p);
      }
    }
  }
  const all = [...problems.values()];
  const count = (c: Category) => all.filter((p) => p.category === c).length;
  const modules = [...new Set(all.map((p) => p.module))].sort();

  const md: string[] = [
    `# App audit report${label === "baseline" ? " (baseline, before fixes)" : ""}`,
    "",
    `Made by \`pnpm audit:app\` on ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    `${raws.length} passes (role × screen size × theme), ${screens} screen visits.`,
    "Screenshots: [docs/qa/index.html](index.html). Each problem is counted once, however many passes saw it.",
    "",
    "## Totals",
    "",
    "| Kind | Problems |",
    "| --- | ---: |",
    ...ORDER.map((c) => `| ${TITLES[c]} | ${count(c)} |`),
    "",
    "## By module",
    "",
    `| Module | ${ORDER.map((c) => c).join(" | ")} |`,
    `| --- | ${ORDER.map(() => "---:").join(" | ")} |`,
    ...modules.map(
      (m) =>
        `| ${m} | ${ORDER.map((c) => all.filter((p) => p.module === m && p.category === c).length).join(" | ")} |`,
    ),
    "",
    "## Problems",
    "",
  ];
  for (const c of ORDER) {
    const list = all.filter((p) => p.category === c);
    if (!list.length) continue;
    md.push(`### ${TITLES[c]} (${list.length})`, "");
    for (const p of list.sort((a, b) => a.route.localeCompare(b.route))) {
      const where =
        p.passes.length > 3
          ? `${p.passes.slice(0, 3).join(", ")} +${p.passes.length - 3}`
          : p.passes.join(", ");
      md.push(`- \`${p.route}\`: ${p.detail.replace(/\|/g, "/")} _(${where})_`);
    }
    md.push("");
  }
  mkdirSync(QA, { recursive: true });
  const mdName = label === "baseline" ? "audit-baseline.md" : "audit-report.md";
  writeFileSync(join(QA, mdName), md.join("\n"));

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Eigen Estate app audit${label === "baseline" ? " (baseline)" : ""}</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;color:#0b0b0c;background:#fafaf8}h2{margin-top:2rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:1rem}.card{background:#fff;border:1px solid #e5e5e0;border-radius:12px;padding:.75rem}
.card img{width:100%;border-radius:8px;border:1px solid #e5e5e0}.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;background:#f1efe9;margin:2px}
table{border-collapse:collapse}td,th{border:1px solid #e5e5e0;padding:4px 8px;text-align:right}td:first-child,th:first-child{text-align:left}</style></head><body>
<h1>App audit${label === "baseline" ? " — baseline (before fixes)" : ""}</h1>
<p>${raws.length} passes, ${screens} screen visits. ${label === "baseline" ? '<a href="index.html">Latest report</a>' : '<a href="baseline.html">Baseline (before fixes)</a>'} · <a href="${mdName}">Text report</a></p>
<table><tr><th>Kind</th><th>Problems</th></tr>${ORDER.map((c) => `<tr><td>${TITLES[c]}</td><td>${count(c)}</td></tr>`).join("")}</table>
${modules
  .map((m) => {
    const list = all.filter((p) => p.module === m && p.category !== "empty-list");
    const empty = all.filter((p) => p.module === m && p.category === "empty-list");
    if (!list.length && !empty.length) return "";
    const byRoute = new Map<string, Problem[]>();
    for (const p of list) byRoute.set(p.route, [...(byRoute.get(p.route) ?? []), p]);
    return `<h2>${esc(m)} (${list.length})</h2><div class="grid">${[...byRoute.entries()]
      .map(([route, ps]) => {
        const shot = ps.find((p) => p.shot)?.shot;
        return `<div class="card"><strong>${esc(route)}</strong>${shot ? `<a href="shots/${shot}"><img loading="lazy" src="shots/${shot}" alt="${esc(route)}"></a>` : ""}<ul>${ps
          .map(
            (p) =>
              `<li><span class="tag">${p.category}</span> ${esc(p.detail)} <small>(${esc(p.passes[0] ?? "")}${p.passes.length > 1 ? ` +${p.passes.length - 1}` : ""})</small></li>`,
          )
          .join("")}</ul></div>`;
      })
      .join(
        "",
      )}</div>${empty.length ? `<p>Empty: ${empty.map((p) => `<code>${esc(p.route)}</code>`).join(", ")}</p>` : ""}`;
  })
  .join("\n")}
</body></html>`;
  writeFileSync(join(QA, label === "baseline" ? "baseline.html" : "index.html"), html);
  process.stdout.write(`Audit report: docs/qa/${mdName} (${all.length} problems)\n`);
  return all.length;
}

// `node audit/report.ts [label]` rebuilds the report from the raw results.
if (process.argv[1]?.endsWith("report.ts")) writeReport(process.argv[2]);
