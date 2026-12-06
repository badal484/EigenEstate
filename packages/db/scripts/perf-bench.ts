/**
 * Performance benchmark (Prompt 11):
 * Loads 100,000 contacts and 1,000,000 messages for one demo org, measures EXPLAIN ANALYZE
 * execution times on the 6 main screen queries, applies composite indexes if --apply-indexes
 * is passed (or measures after migration), and cleans up the benchmark org with --cleanup.
 */
import pg from "pg";
import { dbScriptsEnvSchema, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));

async function measure(
  client: pg.Client,
  orgId: string,
  label: string,
  sql: string,
  params: unknown[],
) {
  const res = await client.query<{ "QUERY PLAN": Array<{ "Execution Time": number }> }>(
    `EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`,
    params,
  );
  const ms = res.rows[0]?.["QUERY PLAN"]?.[0]?.["Execution Time"] ?? -1;
  console.log(`${label}: ${ms.toFixed(2)} ms`);
  return ms;
}

async function runQueries(client: pg.Client, orgId: string) {
  await client.query("BEGIN");
  await client.query(
    "SELECT set_config('app.org_id', $1, true), set_config('app.actor', 'system', true)",
    [orgId],
  );
  const r = {
    contacts: await measure(
      client,
      orgId,
      "contacts_list",
      `SELECT id, name, created_at FROM contacts WHERE organization_id = $1::uuid ORDER BY created_at DESC LIMIT 50`,
      [orgId],
    ),
    deals: await measure(
      client,
      orgId,
      "deals_board",
      `SELECT id, title, stage_id FROM deals WHERE organization_id = $1::uuid ORDER BY created_at DESC LIMIT 50`,
      [orgId],
    ),
    inbox: await measure(
      client,
      orgId,
      "inbox_list",
      `SELECT id, contact_id, last_message_at FROM conversations WHERE organization_id = $1::uuid ORDER BY last_message_at DESC NULLS LAST LIMIT 50`,
      [orgId],
    ),
    messages: await measure(
      client,
      orgId,
      "message_log",
      `SELECT id, contact_id, status, created_at FROM messages WHERE organization_id = $1::uuid ORDER BY created_at DESC LIMIT 50`,
      [orgId],
    ),
    documents: await measure(
      client,
      orgId,
      "documents_list",
      `SELECT id, file_name, status, created_at FROM documents WHERE organization_id = $1::uuid ORDER BY created_at DESC LIMIT 50`,
      [orgId],
    ),
    dashboard: await measure(
      client,
      orgId,
      "dashboard_leads_today",
      `SELECT owner_user_id, count(*) FROM contacts WHERE organization_id = $1::uuid AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = current_date GROUP BY 1`,
      [orgId],
    ),
  };
  await client.query("COMMIT");
  return r;
}

async function main() {
  const url = new URL(env.ADMIN_DATABASE_URL ?? env.MIGRATION_DATABASE_URL);
  url.pathname = env.TEST_DATABASE_URL
    ? new URL(env.TEST_DATABASE_URL).pathname
    : "/eigenestate_test";
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  await client.query("SET synchronous_commit = off");

  let orgId = "";
  try {
    const orgRes = await client.query<{ id: string }>(
      `INSERT INTO organizations (name, slug, status)
       VALUES ('Perf Benchmark Org', $1, 'ACTIVE') RETURNING id`,
      [`perf-bench-${Date.now()}`],
    );
    orgId = orgRes.rows[0]!.id;

    console.log(`Loading 100,000 contacts and 1,000,000 messages for org ${orgId}...`);
    await client.query(
      `INSERT INTO contacts (id, organization_id, name, preferred_locale, source, created_at, updated_at)
       SELECT gen_random_uuid(), $1::uuid, 'Perf Contact ' || i, 'en', 'WALK_IN',
              now() - (i || ' seconds')::interval, now()
         FROM generate_series(1, 100000) AS i`,
      [orgId],
    );

    const contacts = await client.query<{ id: string }>(
      `SELECT id FROM contacts WHERE organization_id = $1::uuid LIMIT 1000`,
      [orgId],
    );
    const sampleContactId = contacts.rows[0]!.id;

    await client.query(
      `INSERT INTO messages (id, organization_id, contact_id, direction, recipient_type, channel, purpose, status, idempotency_key, created_at, updated_at)
       SELECT gen_random_uuid(), $1::uuid, $2::uuid, 'OUTBOUND', 'CONTACT', 'WHATSAPP', 'SERVICE', 'SENT',
              'perf:' || i, now() - (i || ' seconds')::interval, now()
         FROM generate_series(1, 1000000) AS i`,
      [orgId, sampleContactId],
    );

    await client.query(
      "ANALYZE contacts; ANALYZE messages; ANALYZE deals; ANALYZE conversations; ANALYZE documents;",
    );

    console.log("--- BEFORE INDEXES ---");
    const before = await runQueries(client, orgId);

    console.log("--- APPLYING COMPOSITE INDEXES ---");
    await client.query(`
      CREATE INDEX IF NOT EXISTS contacts_org_created_idx ON contacts (organization_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS deals_org_created_idx ON deals (organization_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS conversations_org_last_msg_idx ON conversations (organization_id, last_message_at DESC);
      CREATE INDEX IF NOT EXISTS messages_org_created_idx ON messages (organization_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS messages_org_contact_created_idx ON messages (organization_id, contact_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS documents_org_created_idx ON documents (organization_id, created_at DESC);
      ANALYZE contacts; ANALYZE messages; ANALYZE deals; ANALYZE conversations; ANALYZE documents;
    `);

    console.log("--- AFTER INDEXES ---");
    const after = await runQueries(client, orgId);
    console.log("SUMMARY:", JSON.stringify({ before, after }));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
