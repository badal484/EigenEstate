#!/usr/bin/env node
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const allowlist = JSON.parse(readFileSync(".audit-allowlist.json", "utf8")).allow;
const today = new Date().toISOString().slice(0, 10);
const allowed = new Set();
for (const item of allowlist) {
  if (item.reviewBy < today) {
    console.error(`Allowlist entry expired (${item.reviewBy}): ${item.ghsa} (${item.package})`);
    process.exit(1);
  }
  allowed.add(item.ghsa);
}

let raw = "";
try {
  raw = execSync("pnpm audit --audit-level=high --json", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (err) {
  raw = err.stdout?.toString() || "";
}
if (!raw.trim()) {
  console.error("pnpm audit produced no JSON output");
  process.exit(1);
}
const report = JSON.parse(raw);
const advisories = Object.values(report.advisories ?? {});
const unallowed = advisories.filter((a) => {
  if (a.severity !== "high" && a.severity !== "critical") return false;
  const ghsa = a.github_advisory_id || a.url?.split("/").pop();
  return !allowed.has(ghsa);
});

if (unallowed.length > 0) {
  for (const a of unallowed) {
    console.error(`[${a.severity}] ${a.module_name}: ${a.title} (${a.url})`);
  }
  process.exit(1);
}
console.log(
  `audit-check passed (${advisories.length} total advisories checked against allowlist).`,
);
