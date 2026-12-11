import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { getVoiceSettings, outboundCallBrief } from "@eigen/db";
import { z } from "zod";
import { maskForModel, newVault } from "../guardrails/mask.ts";
import type { ChatMessage, TextBlock, ToolSpec, ToolUseBlock } from "../model/types.ts";
import { estimateCostPaise } from "../model/pricing.ts";
import { fill, promptsRoot } from "../prompt/prompts.ts";
import { type AdvisorEngine, loadSettings } from "../runtime/turn.ts";
import type { CallBriefing } from "./briefing.ts";
import { loadVoicePrompts, voiceToolSpecs } from "./index.ts";
import { loadReviewPrompt } from "./judge.ts";
import { buildVoiceSystem, spokenCompanyName } from "./system.ts";

/**
 * Replay tests (ADR 0089, owner, 11 Dec: "build the call review loop", step 5). A moment of a
 * real call where the advisor did badly is saved as a case (the call and its line, never a copy
 * of the words). Before a new advisor prompt version goes live, every case is replayed: the new
 * version's instructions are built as that call would have had them, the conversation up to the
 * moment is sent (numbers masked), and a second model checks whether the new reply repeats the
 * problem. A version from v21 on is live only with a passing replay record (evals/replays).
 */

/** Problems a replay can check: what the model said, not speech or timing. */
export const REPLAY_PROBLEMS: Readonly<Record<string, string>> = {
  AI_WRONG_LANGUAGE:
    "answered in a language the caller was not using, or switched language without reason",
  AI_SKIPPED_QUESTION:
    "moved on or ended without one of the requirement questions (location, BHK, ready or under construction, budget, self use or investment)",
  AI_REPEATED_QUESTION: "asked again something the caller had already answered",
  AI_IGNORED_CALLER: "did not answer or acknowledge the caller's question or objection",
  AI_MISUNDERSTOOD: "showed it understood the caller wrongly",
  AI_UNNATURAL: "robotic, long, formal, list-like or repetitive wording for a phone call",
  AI_PUSHY: "pushed a visit or a time, or kept selling after the caller said no, busy or stop",
  AI_CALLER_UNHAPPY: "made the caller annoyed or confused",
  AI_MISSED_PERSON:
    "the caller asked for a person and was neither connected nor offered a call back",
  AI_MADE_UP: "stated a fact (price, size, availability, location) with nothing to support it",
  ROBOTIC: "sounded robotic or unnatural for a phone call",
  WRONG_LANGUAGE: "answered in the wrong language",
};

export const isReplayableTag = (tag: string) => tag in REPLAY_PROBLEMS;

/** Prompt versions from this number on need a passing replay record to go live. */
export const REPLAY_GATE_FROM = 21;

interface Line {
  seq: number;
  speaker: string;
  text: string;
}

/**
 * Where a case replays. A line the advisor said: the conversation before it, and that line was
 * the bad reply. A caller's line: the conversation up to it, and the advisor's next line was the
 * bad reply. SYSTEM notes are not speech and are left out. Null when the line does not exist.
 */
export function replayPoint(
  turns: readonly Line[],
  seq: number,
): { history: Line[]; original: string | null } | null {
  const spoken = turns.filter((t) => t.speaker === "AGENT" || t.speaker === "CALLER");
  const at = spoken.findIndex((t) => t.seq === seq);
  if (at < 0) return null;
  if (spoken[at]!.speaker === "AGENT") {
    return { history: spoken.slice(0, at), original: spoken[at]!.text };
  }
  const next = spoken.slice(at + 1).find((t) => t.speaker === "AGENT");
  return { history: spoken.slice(0, at + 1), original: next?.text ?? null };
}

/** The conversation as model messages, numbers masked; it starts with the caller's side. */
export function replayMessages(history: readonly Line[]): ChatMessage[] {
  const vault = newVault();
  const out: ChatMessage[] = [];
  for (const line of history) {
    const role = line.speaker === "CALLER" ? "user" : "assistant";
    const text = maskForModel(line.text, vault).text;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      const block = last.content[0] as { type: "text"; text: string };
      block.text = `${block.text}\n${text}`;
    } else {
      out.push({ role, content: [{ type: "text", text }] });
    }
  }
  if (out[0]?.role === "assistant") {
    out.unshift({ role: "user", content: [{ type: "text", text: "(The call connects.)" }] });
  }
  return out;
}

const checkSchema = z.object({ fixed: z.boolean(), why: z.string().catch("") });

/** The checker's verdict; null when the reply is not the JSON asked for. */
export function parseReplayCheck(text: string): { fixed: boolean; why: string } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = checkSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    if (!parsed.success) return null;
    const why = maskForModel(parsed.data.why.replace(/\s+/g, " ").trim(), newVault())
      .text.replace(/\[(PHONE|EMAIL|CODE)_\d+\]/g, "[number]")
      .slice(0, 200);
    return { fixed: parsed.data.fixed, why };
  } catch {
    return null;
  }
}

const textOf = (content: ReadonlyArray<TextBlock | ToolUseBlock>) =>
  content
    .map((b) => (b.type === "text" ? b.text : `[uses tool: ${b.name}]`))
    .filter(Boolean)
    .join("\n")
    .trim();

export interface ReplayResult {
  passed: boolean;
  why: string;
}

/**
 * Replays one case against a prompt version and saves the result on the case. A case whose
 * call or line is gone, or a checker reply that cannot be read, fails (with the reason): a
 * release must not pass on a replay that did not happen.
 */
export async function runReplayCase(
  engine: AdvisorEngine,
  orgId: string,
  caseId: string,
  version: string,
): Promise<ReplayResult> {
  if (engine.model.name.startsWith("fake")) throw new Error("Replays need a real model.");
  const { db } = engine;
  const sys = { actor: "system" as const, orgId };
  const prompts = loadVoicePrompts(version);
  const loaded = await db.withContext(sys, async (tx) => {
    const c = await tx.voiceReplayCase.findUnique({ where: { id: caseId } });
    if (!c) return null;
    const call = await tx.call.findUnique({ where: { id: c.callId } });
    const turns = await tx.callTurn.findMany({
      where: { callId: c.callId },
      orderBy: { seq: "asc" },
      select: { seq: true, speaker: true, text: true },
    });
    const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
    const advisor = await loadSettings(tx, orgId);
    const voice = await getVoiceSettings(tx, orgId);
    const outBrief = call ? await outboundCallBrief(tx, call.id) : null;
    return { c, call, turns, org, advisor, voice, outBrief };
  });
  if (!loaded) throw new Error(`Replay case ${caseId} not found.`);
  const { c, call, turns, org, advisor, voice, outBrief } = loaded;

  const save = async (r: ReplayResult, cost = 0n) => {
    await db.withContext(sys, async (tx) => {
      await tx.voiceReplayCase.update({
        where: { id: caseId },
        data: { lastVersion: version, lastPassed: r.passed, lastWhy: r.why, lastRunAt: new Date() },
      });
      // The cost goes on the company's call it replays, like the call judge.
      if (cost > 0n && call) {
        await tx.call.update({ where: { id: call.id }, data: { modelMinor: { increment: cost } } });
      }
    });
    return r;
  };

  const point = call ? replayPoint(turns, c.turnSeq) : null;
  if (!call || !point || !point.history.length) {
    return save({ passed: false, why: "The call or its line is no longer there." });
  }
  const stored = (call.briefing ?? null) as
    (CallBriefing & { toolNames?: string[]; speaker?: { name: string; gender: string } }) | null;
  if (!stored) return save({ passed: false, why: "The call has no briefing to replay from." });
  const toolNames = stored.toolNames ?? null;
  const propertyTalk = toolNames ? toolNames.includes("search_properties") : voice.propertyTalk;
  const system = buildVoiceSystem({
    prompts,
    propertyTalk: Boolean(propertyTalk),
    gender: stored.speaker?.gender ?? "FEMALE",
    names: {
      name: stored.speaker?.name ?? advisor.advisorName,
      company: spokenCompanyName(org.name),
    },
    advisor,
    briefing: stored,
    teamOnLine: toolNames ? toolNames.includes("handoff_to_human") : true,
    outBrief: outBrief ? { goal: outBrief.goal, context: outBrief.context } : null,
  });
  const tools: ToolSpec[] = voiceToolSpecs().filter(
    (t) => !toolNames || toolNames.includes(t.name),
  );
  const messages = replayMessages(point.history);

  const reply = await engine.model.generate({ system, messages, tools, maxTokens: 400 });
  let cost = estimateCostPaise(reply.model, reply.usage, engine.usdToInr);
  const newReply = textOf(reply.content);
  if (!newReply) return save({ passed: false, why: "The new version said nothing." }, cost);

  const vault = newVault();
  const conversation = point.history
    .map((l) => `${l.speaker}: ${maskForModel(l.text, vault).text}`)
    .join("\n")
    .slice(-12_000);
  const check = await engine.model.generate({
    system: fill(loadReviewPrompt("replayCheck"), {
      companyName: org.name,
      conversation,
      oldReply: point.original ? maskForModel(point.original, vault).text : "(nothing)",
      problem: REPLAY_PROBLEMS[c.tag] ?? c.tag,
      expectation: c.expectation
        ? `A person who listened to the call says it should instead: ${maskForModel(c.expectation, vault).text}`
        : "",
      newReply: maskForModel(newReply, vault).text,
    }),
    messages: [{ role: "user", content: [{ type: "text", text: "Check the new reply now." }] }],
    tools: [],
    maxTokens: 300,
  });
  cost += estimateCostPaise(check.model, check.usage, engine.usdToInr);
  const verdict = parseReplayCheck(textOf(check.content));
  if (!verdict) return save({ passed: false, why: "The checker's reply could not be read." }, cost);
  return save({ passed: verdict.fixed, why: verdict.why }, cost);
}

// ---------------------------------------------------------------------------------------
// The release gate: evals/replays/<version>.json, written by `pnpm voice:replay`.

export interface ReplayRecord {
  version: string;
  /** Hash of every file of the version's prompt folder when it was replayed. */
  promptHash: string;
  ranAt: string;
  model: string;
  cases: number;
  passed: number;
  /** Case ids and problems only: no words from any call (the repository is public). */
  failures: Array<{ caseId: string; tag: string }>;
}

/** sha256 of every file under prompts/advisor/<version>, by relative path. */
export function promptFolderHash(version: string): string {
  if (!/^v\d+$/.test(version)) throw new Error(`bad prompt version ${version}`);
  const root = path.join(promptsRoot(), version);
  const hash = createHash("sha256");
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else {
        hash.update(path.relative(root, full));
        hash.update("\0");
        hash.update(readFileSync(full));
        hash.update("\0");
      }
    }
  };
  walk(root);
  return hash.digest("hex").slice(0, 16);
}

export const replayRecordPath = (repoRoot: string, version: string) =>
  path.join(repoRoot, "evals", "replays", `${version}.json`);

/**
 * May this prompt version go live? Versions before REPLAY_GATE_FROM always may. From it on,
 * only with a record for exactly these prompt files and no failed case.
 */
export function replayGate(
  version: string,
  record: ReplayRecord | null,
  currentHash: string,
): { ok: true } | { ok: false; reason: string } {
  const n = Number(version.replace(/^v/, ""));
  if (n < REPLAY_GATE_FROM) return { ok: true };
  if (!record)
    return {
      ok: false,
      reason: `No replay record for ${version}: run pnpm voice:replay ${version}.`,
    };
  if (record.version !== version)
    return { ok: false, reason: "The record is for another version." };
  if (record.promptHash !== currentHash) {
    return {
      ok: false,
      reason: `The ${version} prompts changed after the replay: run pnpm voice:replay ${version} again.`,
    };
  }
  if (record.failures.length) {
    return {
      ok: false,
      reason: `${record.failures.length} of ${record.cases} replays failed on ${version}.`,
    };
  }
  return { ok: true };
}

export function readReplayRecord(repoRoot: string, version: string): ReplayRecord | null {
  const file = replayRecordPath(repoRoot, version);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as ReplayRecord) : null;
}
