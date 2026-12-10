/**
 * LOCAL TESTING ONLY: deletes a contact and everything that belongs to it (calls, enquiries,
 * consent, tasks, activities, AI chats...), so one test phone number can start again as a new
 * lead.
 *   pnpm dev:delete-contact +919000000000      -> every contact with that number, all companies
 *   pnpm dev:delete-contact <contact id>
 *
 * In production a person is never deleted: consent and call history are kept, and a buyer's
 * erasure request goes through Data and privacy (`erasePrincipal`), which keeps legal records.
 *
 * Safety: refuses when NODE_ENV=production and on any database whose name does not contain
 * "dev". Runs as the local superuser (ADMIN_DATABASE_URL), because the app role may never delete
 * these records. One transaction: if anything fails, nothing is deleted. Deals and documents
 * stay (only their link to the person goes).
 */
import pg from "pg";
import { dbScriptsEnvSchema, normalizePhone, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.error("Usage: pnpm dev:delete-contact <phone number or contact id>");
  process.exit(1);
}
// --test: the test database (used to check this script itself).
const useTest = process.argv.includes("--test");
const ownerUrl = useTest ? env.TEST_MIGRATION_DATABASE_URL : env.MIGRATION_DATABASE_URL;
const dbName = ownerUrl ? new URL(ownerUrl).pathname.slice(1) : "";
if (env.NODE_ENV === "production" || !(useTest ? /test/ : /dev/).test(dbName)) {
  console.error(`Refusing: contacts can only be deleted in a local *dev* database ("${dbName}").`);
  process.exit(1);
}
if (!env.ADMIN_DATABASE_URL) {
  console.error("ADMIN_DATABASE_URL is not set (see .env.example).");
  process.exit(1);
}
const adminUrl = new URL(env.ADMIN_DATABASE_URL);
adminUrl.pathname = `/${dbName}`;

interface Link {
  child: string;
  childCols: string[];
  parentCols: string[];
  onDelete: string; // a = no action, r = restrict, c = cascade, n = set null, d = set default
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
const cols = (names: string[]) => names.map(ident).join(", ");

const client = new pg.Client({ connectionString: adminUrl.toString() });
await client.connect();
try {
  const links = new Map<string, Link[]>();
  async function linksTo(table: string): Promise<Link[]> {
    const known = links.get(table);
    if (known) return known;
    const { rows } = await client.query<{
      child: string;
      child_cols: string[];
      parent_cols: string[];
      on_delete: string;
    }>(
      `SELECT c.conrelid::regclass::text AS child,
              array(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.i) AS child_cols,
              array(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.i) AS parent_cols,
              c.confdeltype::text AS on_delete
         FROM pg_constraint c
        WHERE c.contype = 'f' AND c.confrelid = $1::regclass`,
      [table],
    );
    const list = rows.map((r) => ({
      child: r.child,
      childCols: r.child_cols,
      parentCols: r.parent_cols,
      onDelete: r.on_delete,
    }));
    links.set(table, list);
    return list;
  }

  const counts = new Map<string, number>();
  /** Deletes the rows of `table` matching `where` (SQL on the bare table), children first. */
  async function remove(table: string, where: string, path: string[]): Promise<void> {
    for (const link of await linksTo(table)) {
      // Only the part of a composite key that is not the company id says "belongs to".
      const own = link.childCols.filter((c) => c !== "organization_id");
      const match = `(${cols(link.childCols)}) IN (SELECT ${cols(link.parentCols)} FROM ${table} WHERE ${where})`;
      if (link.child === table || path.includes(link.child)) {
        // A loop (a contact merged into this one): unlink instead of following it.
        if (own.length) {
          await client.query(
            `UPDATE ${link.child} SET ${own.map((c) => `${ident(c)} = NULL`).join(", ")} WHERE ${match}`,
          );
        }
        continue;
      }
      if (link.onDelete === "n" || link.onDelete === "d") {
        // Deals, listings and documents stay: only the link to this person goes.
        if (own.length) {
          await client.query(
            `UPDATE ${link.child} SET ${own.map((c) => `${ident(c)} = NULL`).join(", ")} WHERE ${match}`,
          );
        }
        continue;
      }
      await remove(link.child, match, [...path, table]);
    }
    const res = await client.query(`DELETE FROM ${table} WHERE ${where}`);
    if (res.rowCount) counts.set(table, (counts.get(table) ?? 0) + res.rowCount);
  }

  let ids: string[];
  if (UUID.test(arg)) {
    ids = [arg];
  } else {
    const phone = normalizePhone(arg);
    if (!phone) {
      console.error(`"${arg}" is not a phone number or a contact id.`);
      process.exit(1);
    }
    const { rows } = await client.query<{ contact_id: string }>(
      "SELECT DISTINCT contact_id FROM contact_phones WHERE e164 = $1",
      [phone],
    );
    ids = rows.map((r) => r.contact_id);
  }
  const { rows: found } = await client.query<{ id: string; name: string; org: string }>(
    `SELECT c.id, c.name, o.name AS org FROM contacts c JOIN organizations o ON o.id = c.organization_id
      WHERE c.id = ANY ($1::uuid[])`,
    [ids],
  );
  if (!found.length) {
    console.log("No contact found: nothing deleted.");
    process.exit(0);
  }

  await client.query("BEGIN");
  const list = found.map((f) => `'${f.id}'`).join(", ");
  await remove("contacts", `id IN (${list})`, []);
  await client.query("COMMIT");
  for (const f of found) console.log(`Deleted ${f.name} (${f.org}), contact ${f.id}`);
  const summary = [...counts.entries()].map(([t, n]) => `${t} ${n}`).join(", ");
  console.log(`Rows deleted: ${summary}`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  console.error("Nothing was deleted:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end();
}
