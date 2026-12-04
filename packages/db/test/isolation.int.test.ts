/**
 * Company isolation: proves that one company can never read, change or delete
 * another company's rows, and that nothing is visible without a company set.
 * These guarantees come from Postgres Row-Level Security, not from app code.
 */
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/client.ts";
import { emitEvent } from "../src/outbox.ts";
import { createTestDb, createTestOrganization } from "../src/testing.ts";
import { appRoleClient } from "./helpers.ts";

let db: Db;
let raw: pg.Client;
let a: Awaited<ReturnType<typeof createTestOrganization>>;
let b: Awaited<ReturnType<typeof createTestOrganization>>;
const A = () => a.organization.id;
const B = () => b.organization.id;

beforeAll(async () => {
  db = createTestDb();
  raw = await appRoleClient();
  a = await createTestOrganization(db, "Company A");
  b = await createTestOrganization(db, "Company B");
});

afterAll(async () => {
  await raw?.end();
  await db?.disconnect();
});

describe("company A cannot read company B", () => {
  it("sees only its own organization, members, users and events", async () => {
    await db.withOrg(A(), async (tx) => {
      expect((await tx.organization.findMany()).map((o) => o.id)).toEqual([A()]);
      expect((await tx.membership.findMany()).every((m) => m.organizationId === A())).toBe(true);
      expect((await tx.user.findMany()).map((u) => u.id)).toEqual([a.owner.id]);
      const events = await tx.outboxEvent.findMany();
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.organizationId === A())).toBe(true);
    });
  });

  it("gets nothing when asking for B's rows by id", async () => {
    await db.withOrg(A(), async (tx) => {
      expect(await tx.organization.findUnique({ where: { id: B() } })).toBeNull();
      expect(await tx.user.findUnique({ where: { id: b.owner.id } })).toBeNull();
      expect(await tx.membership.findMany({ where: { organizationId: B() } })).toEqual([]);
      expect(await tx.outboxEvent.count({ where: { organizationId: B() } })).toBe(0);
      const rows = await tx.$queryRaw<
        unknown[]
      >`SELECT * FROM organizations WHERE id = ${B()}::uuid`;
      expect(rows).toEqual([]);
    });
  });
});

describe("company A cannot change or delete company B's rows", () => {
  it("updates of B's rows change nothing", async () => {
    await db.withOrg(A(), async (tx) => {
      const r = await tx.organization.updateMany({ where: { id: B() }, data: { name: "Hacked" } });
      expect(r.count).toBe(0);
      const u = await tx.user.updateMany({ where: { id: b.owner.id }, data: { name: "Hacked" } });
      expect(u.count).toBe(0);
      const n = await tx.$executeRaw`UPDATE organizations SET name = 'Hacked'`;
      expect(n).toBe(1); // only A itself
      await tx.organization.update({ where: { id: A() }, data: { name: a.organization.name } });
    });
    const bNow = await db.withOrg(B(), (tx) =>
      tx.organization.findUniqueOrThrow({ where: { id: B() } }),
    );
    expect(bNow.name).toBe(b.organization.name);
  });

  it("deletes of B's rows remove nothing", async () => {
    await db.withOrg(A(), async (tx) => {
      expect((await tx.membership.deleteMany({ where: { organizationId: B() } })).count).toBe(0);
      expect(
        await tx.$executeRaw`DELETE FROM memberships WHERE organization_id = ${B()}::uuid`,
      ).toBe(0);
    });
    expect(await db.withOrg(B(), (tx) => tx.membership.count())).toBe(1);
  });

  it("cannot write rows that belong to B", async () => {
    await expect(
      db.withOrg(A(), (tx) =>
        tx.membership.create({ data: { organizationId: B(), userId: a.owner.id, role: "VIEWER" } }),
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      db.withOrg(A(), (tx) =>
        emitEvent(tx, {
          organizationId: B(),
          type: "organization.created",
          payload: { organizationId: B(), name: "x", slug: "x", createdByUserId: null },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      db.withOrg(A(), (tx) => tx.organization.update({ where: { id: A() }, data: { id: B() } })),
    ).rejects.toThrow();
  });
});

describe("no company set", () => {
  it("returns zero rows from every company table", async () => {
    expect(await db.prisma.organization.count()).toBe(0);
    expect(await db.prisma.user.count()).toBe(0);
    expect(await db.prisma.membership.count()).toBe(0);
    expect(await db.prisma.auditEvent.count()).toBe(0);
    expect(await db.prisma.outboxEvent.count()).toBe(0);
    for (const table of [
      "organizations",
      "users",
      "memberships",
      "audit_events",
      "outbox_events",
    ]) {
      expect((await raw.query(`SELECT * FROM ${table}`)).rowCount, table).toBe(0);
    }
  });

  it("refuses writes", async () => {
    await expect(
      db.prisma.organization.create({ data: { name: "Ghost", slug: `ghost-${Date.now()}` } }),
    ).rejects.toThrow(/row-level security/i);
    expect(await db.prisma.organization.updateMany({ data: { name: "x" } })).toEqual({ count: 0 });
  });

  it("does not keep a company's context after withOrg ends (pooled connections)", async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => {
        const [org, other] = i % 2 ? [A(), B()] : [B(), A()];
        return db.withOrg(org, async (tx) => {
          const ids = (await tx.organization.findMany()).map((o) => o.id);
          expect(ids).toEqual([org]);
          expect(ids).not.toContain(other);
        });
      }),
    );
    expect(await db.prisma.organization.count()).toBe(0);
    // A raw session that sets the value without LOCAL is reset by the next transaction too.
    await raw.query("BEGIN");
    await raw.query(
      "SELECT set_config('app.org_id', $1, true), set_config('app.actor', 'system', true)",
      [A()],
    );
    expect((await raw.query("SELECT * FROM organizations")).rowCount).toBe(1);
    await raw.query("COMMIT");
    expect((await raw.query("SELECT * FROM organizations")).rowCount).toBe(0);
  });

  it("rejects malformed company ids before they reach the database", async () => {
    await expect(db.withOrg("' OR 1=1 --", async () => 1)).rejects.toThrow();
    await expect(db.withOrg("", async () => 1)).rejects.toThrow();
  });
});

describe("the app role cannot turn isolation off", () => {
  it("is not a superuser, has no BYPASSRLS and owns no company tables", async () => {
    const role = await raw.query(
      "SELECT rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname = current_user",
    );
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false });
    const owned = await raw.query(
      // (It does own the job-queue tables in the separate "pgboss" schema, by design.)
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = current_user`,
    );
    expect(owned.rows).toEqual([]);
  });

  it.each([
    "ALTER TABLE organizations DISABLE ROW LEVEL SECURITY",
    "ALTER TABLE memberships NO FORCE ROW LEVEL SECURITY",
    "DROP POLICY tenant_isolation ON memberships",
    "ALTER POLICY tenant_isolation ON memberships USING (true)",
    "CREATE POLICY sneaky ON memberships USING (true)",
    "SET ROLE eigen_owner",
    "ALTER ROLE eigen_app BYPASSRLS",
    "ALTER TABLE sessions DISABLE ROW LEVEL SECURITY",
    "DROP POLICY tenant_isolation ON invitations",
    "INSERT INTO platform_admins (user_id, created_by) VALUES (gen_random_uuid(), 'x')",
  ])("refuses: %s", async (sql) => {
    await expect(raw.query(sql)).rejects.toThrow(
      /must be owner|permission denied|must have|only roles with|row-level security/i,
    );
  });

  it("cannot read with row_security switched off", async () => {
    await raw.query("SET row_security = off");
    try {
      await expect(raw.query("SELECT * FROM organizations")).rejects.toThrow(/row-level security/i);
    } finally {
      await raw.query("RESET row_security");
    }
  });

  it("cannot change or delete audit history", async () => {
    await expect(db.withOrg(A(), (tx) => tx.$executeRaw`DELETE FROM audit_events`)).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      db.withOrg(A(), (tx) => tx.$executeRaw`UPDATE audit_events SET action = 'x'`),
    ).rejects.toThrow(/permission denied/i);
  });
});

describe("transactions", () => {
  it("saves a change and its event together or not at all", async () => {
    const before = await db.withOrg(A(), (tx) => tx.outboxEvent.count());
    await expect(
      db.withOrg(A(), async (tx) => {
        await tx.organization.update({ where: { id: A() }, data: { name: "Renamed" } });
        await emitEvent(tx, {
          organizationId: A(),
          type: "organization.created",
          payload: { organizationId: A(), name: "Renamed", slug: "x", createdByUserId: null },
        });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await db.withOrg(A(), async (tx) => {
      expect(await tx.outboxEvent.count()).toBe(before);
      expect((await tx.organization.findUniqueOrThrow({ where: { id: A() } })).name).toBe(
        a.organization.name,
      );
    });
  });

  it("emitting the same idempotency key twice stores one event", async () => {
    const key = `test-key-${Date.now()}`;
    const payload = { organizationId: A(), name: "n", slug: "s", createdByUserId: null };
    for (let i = 0; i < 2; i++) {
      await db.withOrg(A(), (tx) =>
        emitEvent(tx, {
          organizationId: A(),
          type: "organization.created",
          payload,
          idempotencyKey: key,
        }),
      );
    }
    expect(
      await db.withOrg(A(), (tx) => tx.outboxEvent.count({ where: { idempotencyKey: key } })),
    ).toBe(1);
  });
});
