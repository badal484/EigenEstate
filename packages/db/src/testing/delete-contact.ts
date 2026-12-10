/**
 * LOCAL TESTING ONLY: deletes contacts and everything that belongs to them (calls, enquiries,
 * consent, tasks, activities, AI chats...), so one test phone number can start again as a new
 * lead. Used by `pnpm dev:delete-contact` and the contact page's "Delete (testing)" button,
 * which exists only with ENABLE_TEST_CONTACT_DELETE=true outside production.
 *
 * In production a person is never deleted: consent and call history are kept, and a buyer's
 * erasure request goes through Data and privacy (`erasePrincipal`), which keeps legal records.
 *
 * Needs a connection that may delete these rows (the local superuser): the app role never can.
 * One transaction: if anything fails, nothing is deleted. Deals, listings and documents stay
 * (only their link to the person goes).
 */
import type pg from "pg";

interface Link {
  child: string;
  childCols: string[];
  parentCols: string[];
  onDelete: string; // a = no action, r = restrict, c = cascade, n = set null, d = set default
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
const cols = (names: string[]) => names.map(ident).join(", ");

/** Refuses anything but a local development or test database. */
export function assertLocalTestDatabase(url: string, nodeEnv: string): void {
  const name = new URL(url).pathname.slice(1);
  if (nodeEnv === "production" || !/(dev|test)/.test(name)) {
    throw new Error(`Refusing: contacts can only be deleted in a local dev or test database.`);
  }
}

/**
 * Deletes the contacts (only those of `organizationId` when given) with all their history.
 * Returns the deleted contacts and how many rows went from each table.
 */
export async function deleteContactsCompletely(
  client: pg.ClientBase,
  contactIds: string[],
  organizationId?: string,
): Promise<{ deleted: Array<{ id: string; name: string }>; rows: Record<string, number> }> {
  const ids = contactIds.filter((id) => UUID.test(id));
  if (organizationId !== undefined && !UUID.test(organizationId)) throw new Error("Bad company id");
  if (!ids.length) return { deleted: [], rows: {} };
  const root =
    `id IN (${ids.map((id) => `'${id}'`).join(", ")})` +
    (organizationId ? ` AND organization_id = '${organizationId}'` : "");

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

  const counts: Record<string, number> = {};
  /** Deletes the rows of `table` matching `where` (SQL on the bare table), children first. */
  async function remove(table: string, where: string, path: string[]): Promise<void> {
    for (const link of await linksTo(table)) {
      // Only the part of a composite key that is not the company id says "belongs to".
      const own = link.childCols.filter((c) => c !== "organization_id");
      const match = `(${cols(link.childCols)}) IN (SELECT ${cols(link.parentCols)} FROM ${table} WHERE ${where})`;
      const loop = link.child === table || path.includes(link.child);
      if (loop || link.onDelete === "n" || link.onDelete === "d") {
        // A loop (a contact merged into this one), or a deal, listing or document: it stays,
        // only its link to this person goes.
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
    if (res.rowCount) counts[table] = (counts[table] ?? 0) + res.rowCount;
  }

  await client.query("BEGIN");
  try {
    const { rows: deleted } = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM contacts WHERE ${root}`,
    );
    if (deleted.length) await remove("contacts", root, []);
    await client.query("COMMIT");
    return { deleted, rows: counts };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
