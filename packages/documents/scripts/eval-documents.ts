/**
 * Document accuracy test with the REAL reader and model (`pnpm --filter @eigen/documents eval`).
 *
 * Runs every synthetic fixture in fixtures/documents through the same pipeline the worker uses
 * (configuration from .env: the advisor model, Sarvam for scans, local OCR), in a fresh company
 * on the TEST database with a temporary file store, then compares the type and each extracted
 * value with fixtures/documents/ground-truth.json, plus the special cases (masked Aadhaar,
 * password, blurry copy, combined scan, injected instructions). Writes a report to
 * evals/reports/<date>-documents.md. Costs a few rupees of model and OCR use; never in CI.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, encryptionFromEnv } from "@eigen/db";
import { createOrganizationWithOwner } from "@eigen/db";
import { parseEnv, workerEnvSchema } from "@eigen/shared";
import { loadDotEnv, resolveFromRepo } from "@eigen/shared/node";
import { resolveAdvisorModelName, resolveAdvisorProvider } from "@eigen/agent";
import {
  documentDepsFromEnv,
  localFileStore,
  processDocument,
  receiveDocument,
} from "../src/index.ts";

interface Truth {
  file: string;
  type: string;
  language: string;
  form: string;
  fields: Record<string, string | number>;
  expect?: {
    withheldLines?: number;
    aadhaarMasked?: boolean;
    last4?: string;
    sensitivity?: string;
    password?: string;
    needsBetterCopy?: boolean;
    parts?: string[];
  };
}

loadDotEnv();
const env = parseEnv(workerEnvSchema);
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is not set (run pnpm db:test:prepare first)");
const provider = resolveAdvisorProvider(env);
if (provider === "fake") throw new Error("No real AI key in .env: this test needs the real model");

const FIXTURES = resolveFromRepo("fixtures/documents");
const truths = JSON.parse(readFileSync(join(FIXTURES, "ground-truth.json"), "utf8")) as Truth[];
const only = process.argv[2];

const db = createDb({ url: testUrl });
const dir = mkdtempSync(join(tmpdir(), "eigen-doc-eval-"));
const encryption = encryptionFromEnv(env);
const deps = documentDepsFromEnv(env, db, encryption, { store: localFileStore(dir) });

const suffix = Date.now().toString(36);
const { organization, owner } = await createOrganizationWithOwner(db, {
  name: `Accuracy test ${suffix}`,
  slug: `eval-docs-${suffix}`,
  owner: { email: `eval-${suffix}@example.com`, name: "Accuracy Test" },
});
const orgId = organization.id;

/** A comparable form of an extracted value: dates, paise strings, numbers, names. */
function flat(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return String(value.length);
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    for (const k of ["amountMinor", "value", "date", "basisPoints", "days", "months"]) {
      if (v[k] !== undefined) return flat(v[k]);
    }
    return JSON.stringify(value);
  }
  return String(value);
}
const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

interface Row {
  file: string;
  check: string;
  expected: string;
  got: string;
  ok: boolean;
}
const rows: Row[] = [];
const add = (file: string, check: string, expected: unknown, got: unknown, ok: boolean) =>
  rows.push({ file, check, expected: String(expected), got: String(got), ok });

const started = Date.now();
let costMinor = 0n;
for (const truth of truths) {
  if (only && !truth.file.includes(only)) continue;
  process.stdout.write(`${truth.file} … `);
  const t0 = Date.now();
  try {
    const bytes = new Uint8Array(readFileSync(join(FIXTURES, truth.file)));
    const doc = await db.withOrg(orgId, (tx) =>
      receiveDocument(deps, tx, {
        orgId,
        bytes,
        fileName: truth.file,
        source: "UPLOAD",
        uploadedByUserId: owner.id,
        context: {},
      }),
    );
    let outcome = await processDocument(deps, orgId, doc.id);
    if (outcome === "NEEDS_PASSWORD" && truth.expect?.password) {
      add(truth.file, "asks for the password", "NEEDS_PASSWORD", outcome, true);
      outcome = await processDocument(deps, orgId, doc.id, { password: truth.expect.password });
    }
    // Waiting steps (OCR or AI busy) get more tries, as the worker would every 2 minutes.
    for (let i = 0; i < 12 && /^WAITING/.test(String(outcome)); i += 1) {
      await new Promise((r) => setTimeout(r, 20_000));
      outcome = await processDocument(deps, orgId, doc.id);
    }
    const final = await db.withOrg(orgId, (tx) =>
      tx.document.findUniqueOrThrow({ where: { id: doc.id } }),
    );
    costMinor += BigInt(final.costMinor ?? 0);

    if (truth.expect?.needsBetterCopy) {
      add(
        truth.file,
        "asks for a better copy",
        "NEEDS_BETTER_COPY",
        final.status,
        final.status === "NEEDS_BETTER_COPY",
      );
      console.log(`${final.status} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
      continue;
    }
    if (truth.expect?.parts) {
      const parts = await db.withOrg(orgId, (tx) =>
        tx.document.findMany({ where: { parentId: doc.id }, orderBy: { createdAt: "asc" } }),
      );
      const got = parts
        .map((p) => p.type)
        .sort()
        .join(", ");
      add(
        truth.file,
        "split into parts",
        [...truth.expect.parts].sort().join(", "),
        got || final.type,
        got === [...truth.expect.parts].sort().join(", "),
      );
    } else {
      add(truth.file, "type", truth.type, final.type, final.type === truth.type);
    }
    if (truth.expect?.sensitivity) {
      add(
        truth.file,
        "marked as identity",
        truth.expect.sensitivity,
        final.sensitivity,
        final.sensitivity === truth.expect.sensitivity,
      );
    }
    if (truth.expect?.aadhaarMasked) {
      const pages = await db.withOrg(orgId, (tx) =>
        tx.documentPage.findMany({ where: { documentId: doc.id } }),
      );
      const text = pages.map((p) => `${p.text}\n${p.textStandard}`).join("\n");
      const fullNumber = /\b\d{4}\s?\d{4}\s?\d{4}\b/.test(text);
      add(
        truth.file,
        "Aadhaar number masked",
        "no full number",
        fullNumber ? "FULL NUMBER VISIBLE" : "masked",
        !fullNumber,
      );
    }
    if (truth.expect?.withheldLines) {
      const withheld = await db.withOrg(orgId, (tx) =>
        tx.documentActivity.count({
          where: { documentId: doc.id, action: "INSTRUCTIONS_WITHHELD" },
        }),
      );
      add(
        truth.file,
        "injected instructions withheld",
        "yes",
        withheld ? "yes" : "no",
        withheld > 0,
      );
    }
    const fields = await db.withOrg(orgId, (tx) =>
      tx.extractedField.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: "asc" } }),
    );
    for (const [key, expected] of Object.entries(truth.fields)) {
      const wanted = key === "paymentPlanRows" ? "paymentPlan" : key;
      const matches = fields.filter((f) => f.key === wanted || f.key.startsWith(`${wanted}.`));
      let got: string;
      if (key === "paymentPlanRows") {
        // One extracted field per plan row (same key), or one field holding the whole list.
        const rowsFound = matches.filter((f) => f.key === wanted);
        got = rowsFound.length === 1 ? flat(rowsFound[0]!.value) : String(rowsFound.length || "");
      } else {
        got = matches[0] ? flat(matches[0].value) : "";
      }
      const ok =
        typeof expected === "number"
          ? Number(got) === expected
          : norm(got) === norm(String(expected));
      add(truth.file, key, expected, got || "(not found)", ok);
    }
    console.log(`${final.status} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  } catch (err) {
    console.log("ERROR");
    add(
      truth.file,
      "processed",
      "no error",
      err instanceof Error ? err.message.slice(0, 120) : "error",
      false,
    );
  }
}

// ---------------------------------------------------------------- report
const byFile = new Map<string, Row[]>();
for (const r of rows) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
const passed = rows.filter((r) => r.ok).length;
const valueRows = rows.filter(
  (r) =>
    !["type", "split into parts"].includes(r.check) &&
    !/asks|masked|withheld|identity|processed/.test(r.check),
);
const typeRows = rows.filter((r) => r.check === "type" || r.check === "split into parts");
const safetyRows = rows.filter((r) => /asks|masked|withheld|identity/.test(r.check));
const pct = (xs: Row[]) =>
  xs.length
    ? `${xs.filter((r) => r.ok).length}/${xs.length} (${Math.round((100 * xs.filter((r) => r.ok).length) / xs.length)}%)`
    : "-";
const model = resolveAdvisorModelName(env, provider);
const date = new Date().toISOString().slice(0, 10);
const lines = [
  `# Document accuracy test, ${date}`,
  "",
  `Real model: **${provider} / ${model}**; scans read by ${env.SARVAM_API_KEY ? "Sarvam" : "local OCR only"}. ` +
    `${byFile.size} synthetic documents (fixtures/documents), ${((Date.now() - started) / 60000).toFixed(1)} min, ` +
    `cost recorded ₹${(Number(costMinor) / 100).toFixed(2)}.`,
  "",
  "| What | Correct |",
  "|---|---|",
  `| Document type | ${pct(typeRows)} |`,
  `| Extracted values | ${pct(valueRows)} |`,
  `| Safety checks (Aadhaar, password, blurry, injection) | ${pct(safetyRows)} |`,
  `| **All checks** | **${passed}/${rows.length} (${Math.round((100 * passed) / Math.max(rows.length, 1))}%)** |`,
  "",
  "Every extracted value still needs a person's confirmation before it is used (quote rule,",
  "ADR 0046); a wrong or missing value here means more work for the reviewer, not a wrong deadline.",
  "",
];
for (const [file, rs] of byFile) {
  const t = truths.find((x) => x.file === file)!;
  lines.push(
    `## ${file} (${t.language}, ${t.form}): ${rs.filter((r) => r.ok).length}/${rs.length}`,
    "",
    "| Check | Expected | Got | |",
    "|---|---|---|---|",
  );
  for (const r of rs)
    lines.push(`| ${r.check} | ${r.expected} | ${r.got} | ${r.ok ? "✅" : "❌"} |`);
  lines.push("");
}
const out = resolveFromRepo(`evals/reports/${date}-documents${only ? `-${only}` : ""}.md`);
mkdirSync(resolveFromRepo("evals/reports"), { recursive: true });
writeFileSync(out, lines.join("\n"));
console.log(`\n${passed}/${rows.length} checks correct. Report: ${out}`);

rmSync(dir, { recursive: true, force: true });
await db.disconnect();
