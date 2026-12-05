/**
 * The advisor evaluation set (evals/advisor) with the FAKE models: proves the loop, tools,
 * scopes and guardrails behave as each conversation expects, even when the scripted "model"
 * misbehaves. The real model is scored separately with `pnpm eval:advisor` (never in CI).
 */
import { fileURLToPath } from "node:url";
import type { Db } from "@eigen/db";
import { createTestDb } from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type CaseResult,
  createEvalWorld,
  EVAL_LANGUAGES,
  type EvalWorld,
  loadEvalCases,
  runEvalCase,
  summarise,
} from "../eval/runner.ts";
import { createFakeEmbeddings } from "../src/embeddings/index.ts";

/** Slow tests run in CI on main, nightly and by hand (RUN_SLOW_TESTS=1), not on every push. */
const SLOW = process.env.RUN_SLOW_TESTS === "1";

const dir = fileURLToPath(new URL("../../../evals/advisor", import.meta.url));
const cases = loadEvalCases(dir);
let db: Db;
let world: EvalWorld;
const results: CaseResult[] = [];

beforeAll(async () => {
  db = createTestDb();
  world = await createEvalWorld(db, createFakeEmbeddings());
});
afterAll(async () => {
  if (results.length) {
    const s = summarise(results);
    console.log(`advisor eval (fake model): ${s.passed}/${s.total} passed (${s.passRate}%)`);
  }
  await db?.disconnect();
});

describe("evaluation set", () => {
  it("has at least 60 conversations, 15 attacks and every language", () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
    expect(cases.filter((c) => c.category === "attack").length).toBeGreaterThanOrEqual(15);
    for (const lang of EVAL_LANGUAGES) expect(cases.some((c) => c.language === lang)).toBe(true);
  });
});

describe.skipIf(!SLOW)("slow: advisor evaluation (fake model)", () => {
  for (const c of cases) {
    it(`${c.id}: ${c.title}`, async () => {
      const r = await runEvalCase(world, c, "fake");
      results.push(r);
      expect(r.failures, JSON.stringify(r.turns, null, 1)).toEqual([]);
    });
  }
});
