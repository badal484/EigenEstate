/**
 * The second lock (Prompt 2): inside a company context, the DATABASE also checks that
 * the person is an active member of an active company, or Eigen Estate staff with an
 * active support-access grant. Personal tables are visible only to their person.
 */
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/client.ts";
import {
  lookupAuthToken,
  lookupInvitation,
  lookupSession,
  lookupUserIdByEmail,
} from "../src/lookups.ts";
import { emitEvent } from "../src/outbox.ts";
import {
  platformListOrganizations,
  platformOrganizationSummary,
  platformSetOrganizationStatus,
} from "../src/platform.ts";
import {
  addTestMember,
  createTestDb,
  createTestOrganization,
  createTestUser,
} from "../src/testing.ts";
import { ownerRoleClient } from "./helpers.ts";

let db: Db;
let owner: pg.Client;
let a: Awaited<ReturnType<typeof createTestOrganization>>;
let b: Awaited<ReturnType<typeof createTestOrganization>>;
let staff: Awaited<ReturnType<typeof createTestUser>>;

const A = () => a.organization.id;
const B = () => b.organization.id;
const hash = () => `test-hash-${randomUUID()}`;

beforeAll(async () => {
  db = createTestDb();
  owner = await ownerRoleClient();
  a = await createTestOrganization(db, "Access A");
  b = await createTestOrganization(db, "Access B");
  staff = await createTestUser(db, "Staff");
  await owner.query("INSERT INTO platform_admins (user_id, created_by) VALUES ($1, 'test')", [
    staff.id,
  ]);
});

afterAll(async () => {
  await owner?.end();
  await db?.disconnect();
});

describe("member context", () => {
  it("an active member sees their company", async () => {
    const n = await db.withMember({ orgId: A(), userId: a.owner.id }, (tx) =>
      tx.organization.count(),
    );
    expect(n).toBe(1);
  });

  it("a person who is not a member sees nothing, even with the company id set", async () => {
    await db.withMember({ orgId: B(), userId: a.owner.id }, async (tx) => {
      expect(await tx.organization.count()).toBe(0);
      expect(await tx.membership.count()).toBe(0);
      expect(await tx.auditEvent.count()).toBe(0);
      expect(await tx.invitation.count()).toBe(0);
      const n = await tx.organization.updateMany({ data: { name: "Hacked" } });
      expect(n.count).toBe(0);
    });
    await expect(
      db.withMember({ orgId: B(), userId: a.owner.id }, (tx) =>
        tx.invitation.create({
          data: {
            organizationId: B(),
            email: "x@example.com",
            role: "ADMIN",
            expiresAt: new Date(),
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("a deactivated member sees nothing", async () => {
    const person = await createTestUser(db);
    const m = await addTestMember(db, A(), person.id, "AGENT");
    expect(
      await db.withMember({ orgId: A(), userId: person.id }, (tx) => tx.organization.count()),
    ).toBe(1);
    await db.withOrg(A(), (tx) =>
      tx.membership.update({ where: { id: m.id }, data: { status: "DEACTIVATED" } }),
    );
    expect(
      await db.withMember({ orgId: A(), userId: person.id }, (tx) => tx.organization.count()),
    ).toBe(0);
  });

  it("members of a suspended company see nothing", async () => {
    const c = await createTestOrganization(db, "Suspended Co");
    await owner.query("UPDATE organizations SET status = 'SUSPENDED' WHERE id = $1", [
      c.organization.id,
    ]);
    expect(
      await db.withMember({ orgId: c.organization.id, userId: c.owner.id }, (tx) =>
        tx.organization.count(),
      ),
    ).toBe(0);
  });
});

describe("support access (Eigen Estate staff)", () => {
  const support = <T>(orgId: string, fn: Parameters<Db["withSupport"]>[1]) =>
    db.withSupport({ orgId, adminUserId: staff.id }, fn as never) as Promise<T>;

  it("staff without a grant cannot read company data", async () => {
    expect(await support(A(), (tx) => tx.organization.count())).toBe(0);
    expect(await support(A(), (tx) => tx.membership.count())).toBe(0);
    expect(await support(A(), (tx) => tx.auditEvent.count())).toBe(0);
  });

  it("an active grant opens read access; revoking or expiry closes it", async () => {
    const grant = await db.withOrg(A(), (tx) =>
      tx.supportAccessGrant.create({
        data: {
          organizationId: A(),
          grantedByUserId: a.owner.id,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      }),
    );
    expect(await support(A(), (tx) => tx.organization.count())).toBe(1);
    expect(await support(B(), (tx) => tx.organization.count())).toBe(0); // only the granting company
    await db.withOrg(A(), (tx) =>
      tx.supportAccessGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } }),
    );
    expect(await support(A(), (tx) => tx.organization.count())).toBe(0);
    await db.withOrg(A(), (tx) =>
      tx.supportAccessGrant.create({
        data: {
          organizationId: A(),
          grantedByUserId: a.owner.id,
          expiresAt: new Date(Date.now() - 1000),
        },
      }),
    );
    expect(await support(A(), (tx) => tx.organization.count())).toBe(0);
  });

  it("a grant does not help someone who is not staff", async () => {
    const outsider = await createTestUser(db);
    await db.withOrg(B(), (tx) =>
      tx.supportAccessGrant.create({
        data: {
          organizationId: B(),
          grantedByUserId: b.owner.id,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      }),
    );
    expect(
      await db.withSupport({ orgId: B(), adminUserId: outsider.id }, (tx) =>
        tx.organization.count(),
      ),
    ).toBe(0);
  });
});

describe("personal tables", () => {
  it("sessions, sign-in links and recovery codes are visible only to their person", async () => {
    const expiresAt = new Date(Date.now() + 3600_000);
    await db.withUser(a.owner.id, async (tx) => {
      await tx.session.create({ data: { tokenHash: hash(), userId: a.owner.id, expiresAt } });
      await tx.authToken.create({
        data: { userId: a.owner.id, purpose: "VERIFY_EMAIL", tokenHash: hash(), expiresAt },
      });
      await tx.recoveryCode.create({ data: { userId: a.owner.id, codeHash: hash() } });
    });
    await db.withUser(b.owner.id, async (tx) => {
      expect(await tx.session.count({ where: { userId: a.owner.id } })).toBe(0);
      expect(await tx.authToken.count({ where: { userId: a.owner.id } })).toBe(0);
      expect(await tx.recoveryCode.count({ where: { userId: a.owner.id } })).toBe(0);
    });
    await expect(
      db.withUser(b.owner.id, (tx) =>
        tx.session.create({ data: { tokenHash: hash(), userId: a.owner.id, expiresAt } }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("outside a company, a person sees only their own companies and memberships", async () => {
    await db.withUser(a.owner.id, async (tx) => {
      const orgs = await tx.organization.findMany();
      expect(orgs.map((o) => o.id)).toContain(A());
      expect(orgs.map((o) => o.id)).not.toContain(B());
      expect((await tx.membership.findMany()).every((m) => m.userId === a.owner.id)).toBe(true);
      expect(await tx.user.findUnique({ where: { id: b.owner.id } })).toBeNull();
    });
  });

  it("a person can change only their own user row", async () => {
    const n = await db.withMember({ orgId: A(), userId: a.owner.id }, async (tx) => {
      const other = await createTestUser(db);
      await addTestMember(db, A(), other.id, "AGENT");
      return tx.user.updateMany({ where: { id: other.id }, data: { name: "Changed" } });
    });
    expect(n.count).toBe(0);
  });

  it("personal events and audit entries stay with their person", async () => {
    await db.withUser(a.owner.id, (tx) =>
      emitEvent(tx, { type: "mfa.enabled", userId: a.owner.id, payload: { userId: a.owner.id } }),
    );
    expect(
      await db.withUser(a.owner.id, (tx) =>
        tx.auditEvent.count({ where: { action: "mfa.enabled" } }),
      ),
    ).toBe(1);
    expect(
      await db.withUser(b.owner.id, (tx) =>
        tx.auditEvent.count({ where: { action: "mfa.enabled" } }),
      ),
    ).toBe(0);
    expect(
      await db.withMember({ orgId: A(), userId: a.owner.id }, (tx) =>
        tx.auditEvent.count({ where: { action: "mfa.enabled" } }),
      ),
    ).toBe(0); // personal entries are not part of the company log
  });
});

describe("look-ups before sign-in return ids only for valid secrets", () => {
  it("email, session, link and invitation look-ups", async () => {
    expect(await lookupUserIdByEmail(db, a.owner.email.toUpperCase())).toBe(a.owner.id);
    expect(await lookupUserIdByEmail(db, "nobody@example.com")).toBeNull();

    const live = hash();
    const revoked = hash();
    const future = new Date(Date.now() + 3600_000);
    await db.withUser(a.owner.id, async (tx) => {
      await tx.session.create({ data: { tokenHash: live, userId: a.owner.id, expiresAt: future } });
      await tx.session.create({
        data: { tokenHash: revoked, userId: a.owner.id, expiresAt: future, revokedAt: new Date() },
      });
    });
    expect(await lookupSession(db, live)).toMatchObject({ userId: a.owner.id });
    expect(await lookupSession(db, revoked)).toBeNull();

    const used = hash();
    const expired = hash();
    const good = hash();
    await db.withUser(a.owner.id, async (tx) => {
      await tx.authToken.create({
        data: {
          userId: a.owner.id,
          purpose: "RESET_PASSWORD",
          tokenHash: used,
          expiresAt: future,
          usedAt: new Date(),
        },
      });
      await tx.authToken.create({
        data: {
          userId: a.owner.id,
          purpose: "RESET_PASSWORD",
          tokenHash: expired,
          expiresAt: new Date(Date.now() - 1),
        },
      });
      await tx.authToken.create({
        data: { userId: a.owner.id, purpose: "RESET_PASSWORD", tokenHash: good, expiresAt: future },
      });
    });
    expect(await lookupAuthToken(db, used, "RESET_PASSWORD")).toBeNull();
    expect(await lookupAuthToken(db, expired, "RESET_PASSWORD")).toBeNull();
    expect(await lookupAuthToken(db, good, "VERIFY_EMAIL")).toBeNull(); // wrong purpose
    expect(await lookupAuthToken(db, good, "RESET_PASSWORD")).toMatchObject({ userId: a.owner.id });

    const inviteHash = hash();
    await db.withOrg(A(), (tx) =>
      tx.invitation.create({
        data: {
          organizationId: A(),
          email: "invitee@example.com",
          role: "AGENT",
          tokenHash: inviteHash,
          expiresAt: future,
        },
      }),
    );
    expect(await lookupInvitation(db, inviteHash)).toMatchObject({
      organizationId: A(),
      email: "invitee@example.com",
      status: "PENDING",
    });
    expect(await lookupInvitation(db, hash())).toBeNull();
  });
});

describe("platform functions", () => {
  it("refuse anyone who is not staff", async () => {
    await expect(
      db.withUser(a.owner.id, (tx) => platformListOrganizations(tx, { limit: 10, offset: 0 })),
    ).rejects.toThrow(/platform admin required/);
    await expect(
      db.withUser(a.owner.id, (tx) =>
        platformSetOrganizationStatus(tx, { organizationId: B(), status: "SUSPENDED" }),
      ),
    ).rejects.toThrow(/platform admin required/);
  });

  it("work for staff, and every call is audited", async () => {
    const before = await owner.query(
      "SELECT count(*)::int AS n FROM platform_audit_events WHERE admin_user_id = $1",
      [staff.id],
    );
    const list = await db.withUser(staff.id, (tx) =>
      platformListOrganizations(tx, { search: "Access A", limit: 10, offset: 0 }),
    );
    expect(list.items.map((o) => o.id)).toContain(A());
    const summary = await db.withUser(staff.id, (tx) => platformOrganizationSummary(tx, A()));
    expect(summary).toMatchObject({ id: A(), ownerCount: 1 });
    const after = await owner.query(
      "SELECT count(*)::int AS n FROM platform_audit_events WHERE admin_user_id = $1",
      [staff.id],
    );
    expect(after.rows[0].n - before.rows[0].n).toBe(2);
  });

  it("suspending writes the company's audit log and an event; members are then locked out", async () => {
    const c = await createTestOrganization(db, "To Suspend");
    const id = c.organization.id;
    expect(
      await db.withUser(staff.id, (tx) =>
        platformSetOrganizationStatus(tx, {
          organizationId: id,
          status: "SUSPENDED",
          reason: "test",
        }),
      ),
    ).toBe(true);
    const audit = await db.withOrg(id, (tx) =>
      tx.auditEvent.findFirst({ where: { action: "organization.suspended" } }),
    );
    expect(audit).toMatchObject({ actorType: "PLATFORM_ADMIN", actorUserId: staff.id });
    expect(
      await db.withOrg(id, (tx) =>
        tx.outboxEvent.count({ where: { type: "organization.suspended" } }),
      ),
    ).toBe(1);
    expect(
      await db.withMember({ orgId: id, userId: c.owner.id }, (tx) => tx.organization.count()),
    ).toBe(0);
    await db.withUser(staff.id, (tx) =>
      platformSetOrganizationStatus(tx, { organizationId: id, status: "ACTIVE" }),
    );
    expect(
      await db.withMember({ orgId: id, userId: c.owner.id }, (tx) => tx.organization.count()),
    ).toBe(1);
  });

  it("staff read the platform audit log; others cannot", async () => {
    expect(await db.withUser(staff.id, (tx) => tx.platformAuditEvent.count())).toBeGreaterThan(0);
    expect(await db.withUser(a.owner.id, (tx) => tx.platformAuditEvent.count())).toBe(0);
  });
});
