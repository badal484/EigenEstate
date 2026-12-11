import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { maskForModel, newVault } from "../guardrails/mask.ts";
import { estimateCostPaise } from "../model/pricing.ts";
import { fill } from "../prompt/prompts.ts";
import type { AdvisorEngine } from "../runtime/turn.ts";

/**
 * The call judge (ADR 0087, owner, 11 Dec: "build the call review loop", step 3). After the
 * after-call record, a model reads the finished call's transcript (already masked: no phone,
 * Aadhaar or card numbers) and tags what the advisor did badly, from a fixed list, each at its
 * line. The tags are saved as review tags with no reviewer and an "AI_" name, next to the
 * timing flags (ADR 0085) on the call page. Text only: the recording never leaves India for it.
 */

export const JUDGE_PROMPT_VERSION = "v1";

/** What the judge may say about a call. The prompt lists the same names without "AI_". */
export const JUDGE_TAGS = [
  "AI_WRONG_LANGUAGE",
  "AI_SKIPPED_QUESTION",
  "AI_REPEATED_QUESTION",
  "AI_IGNORED_CALLER",
  "AI_MISUNDERSTOOD",
  "AI_UNNATURAL",
  "AI_PUSHY",
  "AI_CALLER_UNHAPPY",
  "AI_MISSED_PERSON",
  "AI_MADE_UP",
] as const;
export type JudgeTag = (typeof JUDGE_TAGS)[number];
/** Always saved once a call was judged: its notes hold the one-sentence verdict. */
export const JUDGE_REVIEWED = "AI_REVIEWED";
/** Every tag the judge writes (and replaces when a call is judged again). */
export const JUDGE_ALL_TAGS = [...JUDGE_TAGS, JUDGE_REVIEWED] as const;

const MAX_TAGS = 8;

const judgeOutputSchema = z.object({
  tags: z
    .array(
      z.object({
        tag: z.string(),
        line: z.number().int(),
        why: z.string().catch(""),
      }),
    )
    .catch([]),
  verdict: z.string().catch(""),
});

export interface JudgeFinding {
  tag: JudgeTag | typeof JUDGE_REVIEWED;
  turnSeq: number | null;
  notes: string;
}

/** Phone numbers, emails, Aadhaar, card numbers and codes hidden, as for every model request
 * (the stored transcript keeps phone numbers; the model never sees them). */
function masked(text: string, vault = newVault()): string {
  return maskForModel(text, vault).text;
}

/** Short, masked, one line: the judge is told to leave out names and numbers; this makes sure
 * no phone, Aadhaar or card number gets through even if it does not. */
function cleanNote(text: string, max = 200): string {
  return masked(text.replace(/\s+/g, " ").trim())
    .replace(/\[(PHONE|EMAIL|CODE)_\d+\]/g, "[number]")
    .slice(0, max);
}

/**
 * The judge's reply as findings: only known tags, only lines that exist, at most 8, never two
 * of the same tag on one line; plus the AI_REVIEWED marker with the verdict. Null when the reply
 * is not the JSON asked for (nothing is saved then).
 */
export function parseJudge(text: string, lines: ReadonlySet<number>): JudgeFinding[] | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = judgeOutputSchema.safeParse(raw);
  if (!parsed.success) return null;
  const known = new Set<string>(JUDGE_TAGS);
  const seen = new Set<string>();
  const findings: JudgeFinding[] = [];
  for (const t of parsed.data.tags) {
    const tag = `AI_${t.tag.trim().toUpperCase()}`;
    if (!known.has(tag) || !lines.has(t.line)) continue;
    const key = `${tag}:${t.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ tag: tag as JudgeTag, turnSeq: t.line, notes: cleanNote(t.why) });
    if (findings.length >= MAX_TAGS) break;
  }
  findings.push({
    tag: JUDGE_REVIEWED,
    turnSeq: null,
    notes: cleanNote(parsed.data.verdict) || "Reviewed.",
  });
  return findings;
}

/** The transcript as the judge reads it: "12 CALLER [hi]: ...", numbers masked ([PHONE_1]). */
export function judgeTranscript(
  turns: ReadonlyArray<{ seq: number; speaker: string; locale: string | null; text: string }>,
): string {
  const vault = newVault(); // one per call: the same number is the same placeholder
  return turns
    .map(
      (t) => `${t.seq} ${t.speaker}${t.locale ? ` [${t.locale}]` : ""}: ${masked(t.text, vault)}`,
    )
    .join("\n")
    .slice(0, 30_000);
}

const reviewCache = new Map<string, string>();

function reviewRoot(): string {
  if (process.env.REVIEW_PROMPTS_DIR) return process.env.REVIEW_PROMPTS_DIR;
  for (const start of [path.dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
      const candidate = path.join(dir, "prompts", "review");
      if (existsSync(candidate)) return candidate;
      dir = path.dirname(dir);
    }
  }
  throw new Error("prompts/review not found: set REVIEW_PROMPTS_DIR");
}

/** A prompt of prompts/review/<JUDGE_PROMPT_VERSION> by its manifest key ("judge", "replayCheck"). */
export function loadReviewPrompt(key: "judge" | "replayCheck"): string {
  const hit = reviewCache.get(key);
  if (hit) return hit;
  const dir = path.join(reviewRoot(), JUDGE_PROMPT_VERSION);
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as {
    files: Record<string, string>;
  };
  const file = manifest.files[key];
  if (!file) throw new Error(`prompts/review/${JUDGE_PROMPT_VERSION} has no ${key}`);
  const text = readFileSync(path.join(dir, file), "utf8");
  reviewCache.set(key, text);
  return text;
}

export const loadJudgePrompt = () => loadReviewPrompt("judge");

/**
 * Judges one ended call and saves its findings (replacing an earlier judgement of it). Skips
 * calls where the caller said nothing, and runs only with a real model. Its cost is added to
 * the call's model cost. Never throws for a bad model reply: nothing is saved then.
 */
export async function judgeCall(
  engine: AdvisorEngine,
  orgId: string,
  callId: string,
): Promise<"JUDGED" | "SKIPPED"> {
  if (engine.model.name.startsWith("fake")) return "SKIPPED";
  const { db } = engine;
  const sys = { actor: "system" as const, orgId };
  const loaded = await db.withContext(sys, async (tx) => {
    const call = await tx.call.findUnique({ where: { id: callId } });
    if (!call?.endedAt) return null;
    const [turns, uses, org, contact] = await Promise.all([
      tx.callTurn.findMany({ where: { callId }, orderBy: { seq: "asc" } }),
      tx.callToolUse.findMany({ where: { callId }, orderBy: { createdAt: "asc" } }),
      tx.organization.findUniqueOrThrow({ where: { id: orgId } }),
      call.contactId ? tx.contact.findUnique({ where: { id: call.contactId } }) : null,
    ]);
    return { call, turns, uses, org, contact };
  });
  if (!loaded || !loaded.turns.some((t) => t.speaker === "CALLER")) return "SKIPPED";
  const { call, turns, uses, org, contact } = loaded;

  const response = await engine.model.generate({
    system: fill(loadJudgePrompt(), {
      companyName: org.name,
      language: contact?.preferredLocale ?? call.languages[0] ?? org.defaultLocale,
      facts: masked(
        JSON.stringify(
          uses.filter((u) => u.ok).map((u) => ({ tool: u.name, result: u.output })),
        ).slice(0, 8000),
      ),
      transcript: judgeTranscript(turns),
    }),
    messages: [{ role: "user", content: [{ type: "text", text: "Review this call now." }] }],
    tools: [],
    maxTokens: 700,
  });
  const cost = estimateCostPaise(response.model, response.usage, engine.usdToInr);
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("");
  const findings = parseJudge(text, new Set(turns.map((t) => t.seq)));

  await db.withContext(sys, async (tx) => {
    await tx.call.update({ where: { id: callId }, data: { modelMinor: { increment: cost } } });
    if (!findings) return;
    await tx.callReviewTag.deleteMany({
      where: { callId, reviewerUserId: null, tag: { in: [...JUDGE_ALL_TAGS] } },
    });
    await tx.callReviewTag.createMany({
      data: findings.map((f) => ({
        organizationId: orgId,
        callId,
        turnSeq: f.turnSeq,
        tag: f.tag,
        notes: f.notes,
        voiceProfileId: call.voiceProfileId ?? null,
      })),
    });
  });
  if (!findings) engine.log?.warn?.({ callId }, "call judge: the reply was not the JSON asked for");
  return findings ? "JUDGED" : "SKIPPED";
}
