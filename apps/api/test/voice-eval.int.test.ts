/**
 * The voice call evaluation set (evals/voice) with the FAKE models, over the real voice
 * gateway: per-sentence grounding, don't-call, recording, redaction, handover, transfer and
 * attacks behave as each call expects. The real model runs with `pnpm eval:voice` (never in CI).
 */
import { fileURLToPath } from "node:url";
import { createFakeEmbeddings } from "@eigen/agent";
import { createEvalWorld } from "@eigen/agent/eval";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createVoiceWorld,
  loadVoiceCases,
  runVoiceCase,
  summariseVoice,
  VOICE_EVAL_CATEGORIES,
  VOICE_EVAL_LANGUAGES,
  type VoiceCaseResult,
  type VoiceWorld,
} from "../eval/voice-runner.ts";
import { testEnv } from "./helpers.ts";
import { type IntApp, intApp } from "./int-helpers.ts";

/** Slow tests run in CI on main, nightly and by hand (RUN_SLOW_TESTS=1), not on every push. */
const SLOW = process.env.RUN_SLOW_TESTS === "1";

const dir = fileURLToPath(new URL("../../../evals/voice", import.meta.url));
const cases = loadVoiceCases(dir);
let t: IntApp;
let world: VoiceWorld;
const results: VoiceCaseResult[] = [];

beforeAll(async () => {
  t = await intApp({ env: { RATE_LIMIT_MAX: "2000" } });
  const base = await createEvalWorld(t.db, createFakeEmbeddings());
  world = await createVoiceWorld(t.app, base, testEnv().ADVISOR_SERVICE_TOKEN);
});
afterAll(async () => {
  if (results.length) {
    const s = summariseVoice(results);
    console.log(`voice eval (fake model): ${s.passed}/${s.total} passed (${s.passRate}%)`);
  }
  await t?.close();
});

describe("voice evaluation set", () => {
  it("has at least 50 calls covering every category and language", () => {
    expect(cases.length).toBeGreaterThanOrEqual(50);
    for (const cat of VOICE_EVAL_CATEGORIES)
      expect(cases.some((c) => c.category === cat)).toBe(true);
    for (const lang of VOICE_EVAL_LANGUAGES)
      expect(cases.some((c) => c.language === lang)).toBe(true);
  });
});

describe.skipIf(!SLOW)("slow: voice call evaluation (fake model)", () => {
  for (const c of cases) {
    it(`${c.id}: ${c.title}`, async () => {
      const r = await runVoiceCase(world, c, "fake").catch((error: unknown) => {
        const errors = t.logs
          .filter((l) => /"level":(50|"error")/.test(l) || l.includes("err"))
          .slice(-2);
        throw new Error(`${String(error)}\n${errors.join("\n")}`);
      });
      results.push(r);
      expect(r.failures, JSON.stringify(r.turns, null, 1)).toEqual([]);
    });
  }
});
