/**
 * LOCAL ONLY: adds the automatic call flags (silences, slow replies, failures; see
 * packages/agent/src/voice/flags.ts) to calls that ended before the flags existed, and prints
 * a summary. New calls get them when they end. Run: pnpm voice:flag-past-calls
 *
 * It reads every company's calls, so it uses the admin login like `pnpm dev:delete-contact`,
 * and refuses production and any database whose name has no "dev". It replaces only automatic
 * flags (no reviewer, "AUTO_" tags); tags people added are never touched.
 */
import pg from "pg";
import { AUTO_FLAGS, detectCallFlags } from "@eigen/agent";
import { loadDotEnv } from "@eigen/shared/node";

loadDotEnv();
const appUrl = process.env.DATABASE_URL;
const adminBase = process.env.ADMIN_DATABASE_URL;
if (!appUrl || !adminBase) {
  console.error("DATABASE_URL and ADMIN_DATABASE_URL must be set (see .env.example).");
  process.exit(1);
}
const dbName = new URL(appUrl).pathname;
if (process.env.NODE_ENV === "production" || !/dev/.test(dbName)) {
  console.error("Refusing: this only runs on a local dev database.");
  process.exit(1);
}
const adminUrl = new URL(adminBase);
adminUrl.pathname = dbName;

const client = new pg.Client({ connectionString: adminUrl.toString() });
await client.connect();
try {
  const { rows: calls } = await client.query<{
    id: string;
    organization_id: string;
    voice_profile_id: string | null;
    answered_ms: number | null;
    ended_ms: number | null;
  }>(
    `SELECT id, organization_id, voice_profile_id,
            (EXTRACT(EPOCH FROM answered_at - started_at) * 1000)::int AS answered_ms,
            (EXTRACT(EPOCH FROM ended_at - started_at) * 1000)::int AS ended_ms
       FROM calls WHERE ended_at IS NOT NULL ORDER BY started_at`,
  );
  const totals: Record<string, number> = {};
  let flagged = 0;
  for (const call of calls) {
    const { rows: turns } = await client.query<{
      seq: number;
      speaker: string;
      at_ms: number;
      total_ms: number | null;
      text: string | null;
      hearing_words: number | null;
      hearing_edits: number | null;
    }>(
      `SELECT seq, speaker, at_ms, total_ms, hearing_words, hearing_edits,
              CASE WHEN speaker = 'SYSTEM' THEN text END AS text
         FROM call_turns WHERE call_id = $1 ORDER BY seq`,
      [call.id],
    );
    const flags = detectCallFlags({
      turns: turns.map((t) => ({
        seq: t.seq,
        speaker: t.speaker,
        atMs: t.at_ms,
        totalMs: t.total_ms,
        text: t.text ?? undefined,
        hearingWords: t.hearing_words,
        hearingEdits: t.hearing_edits,
      })),
      answeredMs: call.answered_ms,
      endedMs: call.ended_ms,
    });
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM call_review_tags
        WHERE call_id = $1 AND reviewer_user_id IS NULL AND tag = ANY($2::text[])`,
      [call.id, [...AUTO_FLAGS]],
    );
    for (const f of flags) {
      await client.query(
        `INSERT INTO call_review_tags
           (organization_id, call_id, turn_seq, tag, notes, voice_profile_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [call.organization_id, call.id, f.turnSeq, f.tag, f.notes, call.voice_profile_id],
      );
      totals[f.tag] = (totals[f.tag] ?? 0) + 1;
    }
    await client.query("COMMIT");
    if (flags.length) flagged++;
  }
  console.log(`${calls.length} ended calls checked, ${flagged} with automatic flags.`);
  for (const [tag, n] of Object.entries(totals).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${tag}: ${n}`);
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
