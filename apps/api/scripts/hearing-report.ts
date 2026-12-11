/**
 * LOCAL ONLY: how well the live speech-to-text hears callers, per language (ADR 0086).
 * Run: pnpm voice:hearing-report [days]   (default: the last 7 days)
 *
 * Each caller line was heard a second time by a slower, more accurate transcription; this adds
 * up the words in those second listens and how many the live line got wrong. Numbers only:
 * no words are read. Uses the admin login like `pnpm voice:flag-past-calls` (all companies),
 * and refuses production and any database whose name has no "dev".
 */
import pg from "pg";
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
const days = Math.max(1, Math.min(365, Number(process.argv[2] ?? "7") || 7));
const adminUrl = new URL(adminBase);
adminUrl.pathname = dbName;

const client = new pg.Client({ connectionString: adminUrl.toString() });
await client.connect();
try {
  const { rows } = await client.query<{
    locale: string;
    calls: number;
    lines: number;
    words: number;
    edits: number;
    bad_lines: number;
  }>(
    `SELECT COALESCE(t.locale, c.languages[1], '?') AS locale,
            COUNT(DISTINCT t.call_id)::int AS calls,
            COUNT(*)::int AS lines,
            SUM(t.hearing_words)::int AS words,
            SUM(t.hearing_edits)::int AS edits,
            COUNT(*) FILTER (WHERE t.hearing_words >= 3
                               AND t.hearing_edits >= t.hearing_words * 0.4)::int AS bad_lines
       FROM call_turns t JOIN calls c ON c.id = t.call_id
      WHERE t.speaker = 'CALLER' AND t.hearing_words IS NOT NULL
        AND t.created_at > now() - make_interval(days => $1)
      GROUP BY 1 ORDER BY lines DESC`,
    [days],
  );
  if (!rows.length) {
    console.log(
      `No measured caller lines in the last ${days} days. Lines are measured on calls made ` +
        "after this change (voice agent with VOICE_HEARING_CHECK on, the default).",
    );
  } else {
    console.log(`Hearing, last ${days} days (second listen as the reference):\n`);
    console.log("Language  Calls  Lines   Words  Heard right  Badly heard lines");
    for (const r of rows) {
      const right = r.words ? Math.max(0, Math.round((1 - r.edits / r.words) * 1000) / 10) : 0;
      console.log(
        `${r.locale.padEnd(8)}  ${String(r.calls).padStart(5)}  ${String(r.lines).padStart(5)}` +
          `  ${String(r.words).padStart(6)}  ${`${right}%`.padStart(11)}` +
          `  ${String(r.bad_lines).padStart(17)}`,
      );
    }
    console.log("\nA badly heard line: 3+ words, 40% or more of them wrong live.");
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
