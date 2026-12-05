/**
 * `pnpm eval:voice`: the voice call evaluation (evals/voice) against the REAL model, over the
 * real voice gateway on the test database. Writes evals/reports/<date>-voice-<model>.md.
 * Needs ANTHROPIC_API_KEY (never runs in CI; CI runs the same calls with the fake model in
 * test/voice-eval.int.test.ts). Without a key it writes a report saying it was not run.
 * Speech (Sarvam, LiveKit) is not part of this evaluation: see apps/voice-agent tests.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createAnthropicModel,
  createFakeEmbeddings,
  createVoyageEmbeddings,
  loadPrompts,
} from "@eigen/agent";
import { createEvalWorld } from "@eigen/agent/eval";
import { loadDotEnv } from "@eigen/shared/node";
import {
  createVoiceWorld,
  loadVoiceCases,
  runVoiceCase,
  summariseVoice,
  type VoiceCaseResult,
  voiceReportMarkdown,
} from "../eval/voice-runner.ts";
import { testEnv } from "../test/helpers.ts";
import { intApp } from "../test/int-helpers.ts";

loadDotEnv();
const root = fileURLToPath(new URL("../../../", import.meta.url));
const reports = `${root}evals/reports`;
mkdirSync(reports, { recursive: true });
const date = new Date().toISOString().slice(0, 10);
const only = process.argv.slice(2).find((a) => !a.startsWith("-"));

if (process.env.CI) {
  console.error("The real-model voice evaluation never runs in CI (it costs money).");
  process.exit(1);
}
const key = process.env.ANTHROPIC_API_KEY?.trim();
if (!key) {
  const text = [
    `# Voice call evaluation (${date})`,
    "",
    "**Not run: no ANTHROPIC_API_KEY in .env.** The fake-model voice evaluation runs in CI",
    "(`apps/api/test/voice-eval.int.test.ts`). Add a key to `.env` and run `pnpm eval:voice`",
    "to score the real model on the calls.",
    "",
  ].join("\n");
  writeFileSync(`${reports}/${date}-voice-not-run.md`, text);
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
const cases = loadVoiceCases(`${root}evals/voice`).filter((c) => !only || c.id.includes(only));
const t = await intApp();
const results: VoiceCaseResult[] = [];
try {
  const world = await createVoiceWorld(
    t.app,
    await createEvalWorld(t.db, embeddings),
    testEnv().ADVISOR_SERVICE_TOKEN,
  );
  for (const c of cases) {
    try {
      const r = await runVoiceCase(world, c, { real: model });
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
        ms: 0,
        turns: [],
      });
      console.log(`ERROR ${c.id}`);
    }
  }
} finally {
  await t.close();
}
const s = summariseVoice(results);
const name = `${reports}/${date}-voice-${modelName}`;
writeFileSync(
  `${name}.md`,
  voiceReportMarkdown(results, { model: modelName, promptVersion: loadPrompts().id, date }),
);
writeFileSync(
  `${name}.json`,
  JSON.stringify({ date, model: modelName, summary: s, results }, null, 2),
);
console.log(`\n${s.passed}/${s.total} passed (${s.passRate}%). Report: ${name}.md`);
