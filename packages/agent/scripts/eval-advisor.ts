/**
 * `pnpm eval:advisor`: the evaluation set (evals/advisor) against the REAL model, scored per
 * category and language, with cost and time. Writes evals/reports/<date>.md and .json.
 * Needs ANTHROPIC_API_KEY (never runs in CI) and the test database (`pnpm db:test:prepare`).
 * Without a key it writes a report saying it was not run.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createTestDb } from "@eigen/db/testing";
import { loadDotEnv } from "@eigen/shared/node";
import {
  type CaseResult,
  createEvalWorld,
  loadEvalCases,
  reportMarkdown,
  runEvalCase,
  summarise,
} from "../eval/runner.ts";
import { createFakeEmbeddings, createVoyageEmbeddings } from "../src/embeddings/index.ts";
import { createAnthropicModel } from "../src/model/anthropic.ts";
import { loadPrompts } from "../src/prompt/prompts.ts";

loadDotEnv();
const root = fileURLToPath(new URL("../../../", import.meta.url));
const reports = `${root}evals/reports`;
mkdirSync(reports, { recursive: true });
const date = new Date().toISOString().slice(0, 10);
const prompt = loadPrompts().id;
const only = process.argv.slice(2).find((a) => !a.startsWith("-"));

if (process.env.CI) {
  console.error("The real-model evaluation never runs in CI (it costs money).");
  process.exit(1);
}
const key = process.env.ANTHROPIC_API_KEY?.trim();
if (!key) {
  const text = [
    `# Advisor evaluation (${date})`,
    "",
    "**Not run: no ANTHROPIC_API_KEY in .env.** The fake-model evaluation runs in CI",
    "(`packages/agent/test/eval.int.test.ts`). Add a key to `.env` and run `pnpm eval:advisor`",
    "to score the real model.",
    "",
  ].join("\n");
  writeFileSync(`${reports}/${date}-not-run.md`, text);
  console.log(text);
  process.exit(0);
}

const modelName = process.env.ADVISOR_MODEL || "claude-opus-5-5";
const model = createAnthropicModel({
  apiKey: key,
  model: modelName,
  maxTokens: Number(process.env.ADVISOR_MAX_TOKENS || 4096),
  effort: (process.env.ADVISOR_EFFORT as "low" | "medium" | "high") || "low",
});
const voyage = process.env.VOYAGE_API_KEY?.trim();
const embeddings = voyage ? createVoyageEmbeddings({ apiKey: voyage }) : createFakeEmbeddings();
const cases = loadEvalCases(`${root}evals/advisor`).filter((c) => !only || c.id.includes(only));
const db = createTestDb();
const results: CaseResult[] = [];
try {
  const world = await createEvalWorld(db, embeddings);
  for (const c of cases) {
    try {
      const r = await runEvalCase(world, c, { real: model });
      results.push(r);
      console.log(
        `${r.passed ? "pass" : "FAIL"}  ${c.id}${r.passed ? "" : `: ${r.failures.join("; ")}`}`,
      );
    } catch (error) {
      results.push({
        id: c.id,
        title: c.title,
        category: c.category,
        language: c.language,
        passed: false,
        failures: [`error: ${error instanceof Error ? error.message : String(error)}`],
        costMinor: 0n,
        ms: 0,
        turns: [],
      });
      console.log(`ERROR ${c.id}`);
    }
  }
} finally {
  await db.disconnect();
}
const s = summarise(results);
const name = `${reports}/${date}-${modelName}`;
writeFileSync(
  `${name}.md`,
  reportMarkdown(results, {
    model: `${modelName} (embeddings: ${embeddings.name})`,
    promptVersion: prompt,
    date,
  }),
);
writeFileSync(
  `${name}.json`,
  JSON.stringify(
    { date, model: modelName, prompt, summary: s, results },
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  ),
);
console.log(`\n${s.passed}/${s.total} passed (${s.passRate}%). Report: ${name}.md`);
