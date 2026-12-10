/**
 * LOCAL TESTING ONLY: deletes a contact and all its history (see `deleteContactsCompletely`).
 *   pnpm dev:delete-contact +919000000000      -> every contact with that number, all companies
 *   pnpm dev:delete-contact <contact id>
 *   --test                                     -> the test database instead of the dev one
 * Refuses in production and on any database whose name does not contain "dev" (or "test").
 */
import pg from "pg";
import { dbScriptsEnvSchema, normalizePhone, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import {
  assertLocalTestDatabase,
  deleteContactsCompletely,
} from "../src/testing/delete-contact.ts";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.error("Usage: pnpm dev:delete-contact <phone number or contact id>");
  process.exit(1);
}
const useTest = process.argv.includes("--test");
const ownerUrl = useTest ? env.TEST_MIGRATION_DATABASE_URL : env.MIGRATION_DATABASE_URL;
if (!ownerUrl || !env.ADMIN_DATABASE_URL) {
  console.error("MIGRATION_DATABASE_URL and ADMIN_DATABASE_URL must be set (see .env.example).");
  process.exit(1);
}
try {
  assertLocalTestDatabase(ownerUrl, env.NODE_ENV);
  if (
    !useTest &&
    /test/.test(new URL(ownerUrl).pathname) &&
    !/dev/.test(new URL(ownerUrl).pathname)
  )
    throw new Error("Refusing: use --test for the test database.");
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const adminUrl = new URL(env.ADMIN_DATABASE_URL);
adminUrl.pathname = new URL(ownerUrl).pathname;

const client = new pg.Client({ connectionString: adminUrl.toString() });
await client.connect();
try {
  let ids: string[] = [arg];
  if (!/^[0-9a-f-]{36}$/i.test(arg)) {
    const phone = normalizePhone(arg);
    if (!phone) throw new Error(`"${arg}" is not a phone number or a contact id.`);
    const { rows } = await client.query<{ contact_id: string }>(
      "SELECT DISTINCT contact_id FROM contact_phones WHERE e164 = $1",
      [phone],
    );
    ids = rows.map((r) => r.contact_id);
  }
  const result = await deleteContactsCompletely(client, ids);
  if (!result.deleted.length) console.log("No contact found: nothing deleted.");
  for (const c of result.deleted) console.log(`Deleted ${c.name}, contact ${c.id}`);
  const summary = Object.entries(result.rows)
    .map(([t, n]) => `${t} ${n}`)
    .join(", ");
  if (summary) console.log(`Rows deleted: ${summary}`);
} catch (error) {
  console.error("Nothing was deleted:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end();
}
