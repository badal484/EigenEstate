/**
 * The release gate (ADR 0089): from v21 on (v20 was live before the gate), the live advisor prompt version needs a passing
 * replay record for exactly its prompt files (`pnpm voice:replay <version>` writes it). This
 * test is what blocks a release: changing CURRENT_PROMPT_VERSION, or editing that version's
 * files after the replay, fails it until the replays are run again and pass.
 */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CURRENT_PROMPT_VERSION,
  promptFolderHash,
  readReplayRecord,
  type ReplayRecord,
  replayGate,
} from "../src/index.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

describe("replay gate (ADR 0089)", () => {
  it("the live advisor prompt version passed its replays", () => {
    const gate = replayGate(
      CURRENT_PROMPT_VERSION,
      readReplayRecord(root, CURRENT_PROMPT_VERSION),
      promptFolderHash(CURRENT_PROMPT_VERSION),
    );
    expect(gate).toEqual({ ok: true });
  });

  const record = (over: Partial<ReplayRecord> = {}): ReplayRecord => ({
    version: "v21",
    promptHash: "abc",
    ranAt: "2026-12-11T00:00:00.000Z",
    model: "gemini:x",
    cases: 3,
    passed: 3,
    failures: [],
    ...over,
  });

  it("older versions need no record", () => {
    expect(replayGate("v20", null, "abc").ok).toBe(true);
  });

  it("blocks a version with no record, changed prompts or a failed replay", () => {
    expect(replayGate("v21", null, "abc").ok).toBe(false);
    expect(replayGate("v21", record(), "changed").ok).toBe(false);
    expect(replayGate("v21", record({ version: "v22" }), "abc").ok).toBe(false);
    expect(
      replayGate("v21", record({ passed: 2, failures: [{ caseId: "x", tag: "AI_PUSHY" }] }), "abc"),
    ).toEqual({ ok: false, reason: "1 of 3 replays failed on v21." });
    expect(replayGate("v21", record(), "abc").ok).toBe(true);
  });

  it("the hash covers every file of the version's folder", () => {
    expect(promptFolderHash("v20")).toMatch(/^[0-9a-f]{16}$/);
    expect(promptFolderHash("v20")).not.toBe(promptFolderHash("v19"));
  });
});
