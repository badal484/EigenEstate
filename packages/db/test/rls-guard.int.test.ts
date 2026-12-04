/**
 * Guard for future modules: every table the app role can reach must have
 * Row-Level Security enabled AND forced, with at least one policy, and every
 * company-owned table must have an indexed, NOT NULL organization_id.
 * A new table without these fails here.
 */
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ownerRoleClient } from "./helpers.ts";

/** Tables that are global by design (protected by their own policies). */
const GLOBAL_TABLES = new Set(["organizations", "users"]);

let owner: pg.Client;
beforeAll(async () => {
  owner = await ownerRoleClient();
});
afterAll(async () => {
  await owner?.end();
});

describe("RLS guard", () => {
  it("every table the app role can use has forced RLS and policies", async () => {
    const { rows } = await owner.query<{
      table: string;
      rls: boolean;
      forced: boolean;
      policies: number;
    }>(`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND has_table_privilege('eigen_app', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
       ORDER BY 1`);
    expect(rows.map((r) => r.table)).toEqual(
      expect.arrayContaining([
        "audit_events",
        "memberships",
        "organizations",
        "outbox_events",
        "users",
      ]),
    );
    for (const r of rows) {
      expect({ table: r.table, rls: r.rls, forced: r.forced }).toEqual({
        table: r.table,
        rls: true,
        forced: true,
      });
      expect(r.policies, r.table).toBeGreaterThan(0);
    }
  });

  it("company-owned tables have an indexed NOT NULL organization_id", async () => {
    const { rows } = await owner.query<{
      table: string;
      notnull: boolean | null;
      indexed: boolean;
    }>(`
      SELECT c.relname AS table,
             a.attnotnull AS notnull,
             EXISTS (SELECT 1 FROM pg_index i
                      WHERE i.indrelid = c.oid AND i.indkey[0] = a.attnum) AS indexed
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id'
       WHERE n.nspname = 'public' AND c.relkind = 'r'
         AND has_table_privilege('eigen_app', c.oid, 'SELECT')`);
    for (const r of rows.filter((r) => !GLOBAL_TABLES.has(r.table))) {
      expect({ table: r.table, notnull: r.notnull, indexed: r.indexed }).toEqual({
        table: r.table,
        notnull: true,
        indexed: true,
      });
    }
  });

  it("the migrations table is not reachable by the app role", async () => {
    const { rows } = await owner.query(
      "SELECT has_table_privilege('eigen_app', '_prisma_migrations', 'SELECT') AS can",
    );
    expect(rows[0].can).toBe(false);
  });

  it("pgvector is installed", async () => {
    const { rows } = await owner.query(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
    );
    expect(rows).toHaveLength(1);
  });
});
