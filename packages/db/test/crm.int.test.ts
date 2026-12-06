/**
 * CRM at the database level: company isolation for every CRM table, references that cannot
 * cross companies, record visibility per person (enforced by RLS), append-only history,
 * and the constraints that make double booking impossible.
 */
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db, TenantTx } from "../src/client.ts";
import {
  addTestMember,
  createTestDb,
  createTestOrganization,
  createTestUser,
  fakePhone,
  seedCrmFixture,
} from "../src/testing.ts";
import { appRoleClient, ownerRoleClient } from "./helpers.ts";

let db: Db;
let owner: pg.Client;
beforeAll(async () => {
  db = createTestDb();
  owner = await ownerRoleClient();
});
afterAll(async () => {
  await owner?.end();
  await db?.disconnect();
});

/** Company tables added by the CRM (every table with organization_id except the Prompt 1-2 ones). */
async function crmTables(): Promise<string[]> {
  const older = new Set([
    "memberships",
    "audit_events",
    "outbox_events",
    "invitations",
    "support_access_grants",
    "privacy_requests",
    "data_principal_requests",
    "email_deliveries",
    "platform_audit_events",
    // Owner-only (the app login has no rights on it); stored before the company is known.
    "billing_webhook_events",
    // Staff-only (a person's feedback on a help article); companies never read it.
    "help_feedback",
  ]);
  const { rows } = await owner.query<{ table: string }>(`
    SELECT c.table_name AS table FROM information_schema.columns c
     WHERE c.table_schema = 'public' AND c.column_name = 'organization_id'
     ORDER BY 1`);
  return rows.map((r) => r.table).filter((t) => !older.has(t));
}

describe("company isolation for every CRM table", () => {
  it("company A can read, change and delete none of company B's CRM rows", async () => {
    const a = await createTestOrganization(db, "CRM A");
    const b = await createTestOrganization(db, "CRM B");
    await seedCrmFixture(db, b.organization.id, b.owner.id);
    const tables = await crmTables();
    expect(tables.length).toBeGreaterThanOrEqual(37);

    // Counted as a trusted system step inside company B (RLS applies to every login).
    const countB = async (t: string) =>
      db.withOrg(b.organization.id, async (tx) => {
        const rows = await tx.$queryRawUnsafe<Array<{ n: bigint }>>(
          `SELECT count(*) AS n FROM ${t}`,
        );
        return Number(rows[0]!.n);
      });
    const before: Record<string, number> = {};
    for (const t of tables) {
      before[t] = await countB(t);
      // The fixture must cover every CRM table: add a row to seedCrmFixture for new tables.
      expect(before[t], `seedCrmFixture has no row for ${t}`).toBeGreaterThan(0);
    }

    const app = await appRoleClient();
    try {
      for (const t of tables) {
        await app.query("BEGIN");
        await app.query(
          "SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true), set_config('app.actor', 'member', true)",
          [a.organization.id, a.owner.id],
        );
        const read = await app.query(`SELECT count(*) AS n FROM ${t} WHERE organization_id = $1`, [
          b.organization.id,
        ]);
        expect(Number(read.rows[0].n), `${t} readable`).toBe(0);
        const upd = await app
          .query(`UPDATE ${t} SET updated_at = now() WHERE organization_id = $1`, [
            b.organization.id,
          ])
          .catch((e: Error) => e);
        if (!(upd instanceof Error)) expect(upd.rowCount, `${t} updatable`).toBe(0);
        await app.query("ROLLBACK");
        await app.query("BEGIN");
        await app.query(
          "SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true), set_config('app.actor', 'member', true)",
          [a.organization.id, a.owner.id],
        );
        const del = await app
          .query(`DELETE FROM ${t} WHERE organization_id = $1`, [b.organization.id])
          .catch((e: Error) => e);
        if (!(del instanceof Error)) expect(del.rowCount, `${t} deletable`).toBe(0);
        await app.query("ROLLBACK");
      }
    } finally {
      await app.end();
    }
    for (const t of tables) expect(await countB(t), `${t} changed`).toBe(before[t]);
  });

  it("references cannot point at another company's rows", async () => {
    const a = await createTestOrganization(db, "Ref A");
    const b = await createTestOrganization(db, "Ref B");
    const fb = await seedCrmFixture(db, b.organization.id, b.owner.id);
    await expect(
      db.withOrg(a.organization.id, (tx) =>
        tx.contactPhone.create({
          data: { organizationId: a.organization.id, contactId: fb.contact.id, e164: fakePhone() },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      db.withOrg(a.organization.id, (tx) =>
        tx.contact.create({
          data: { organizationId: a.organization.id, name: "X", channelPartnerFirmId: fb.firm.id },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("record visibility (scope) is enforced by the database", () => {
  let orgId: string;
  const people: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const as = <T>(who: string, fn: (tx: TenantTx) => Promise<T>) =>
    db.withMember({ orgId, userId: people[who]! }, fn);
  const visibleContacts = (who: string) =>
    as(who, async (tx) =>
      (await tx.contact.findMany({ orderBy: { name: "asc" } })).map((c) => c.name),
    );

  beforeAll(async () => {
    const org = await createTestOrganization(db, "Scope Co");
    orgId = org.organization.id;
    people.owner = org.owner.id;
    for (const [who, role] of [
      ["manager", "MANAGER"],
      ["agent1", "AGENT"],
      ["agent2", "AGENT"],
      ["partner1", "CHANNEL_PARTNER"],
      ["partner2", "CHANNEL_PARTNER"],
      ["viewer", "VIEWER"],
    ] as const) {
      const u = await createTestUser(db, who);
      people[who] = u.id;
      await addTestMember(db, orgId, u.id, role);
    }
    await db.withOrg(orgId, async (tx) => {
      const f1 = await tx.channelPartnerFirm.create({
        data: { organizationId: orgId, name: "Firm One" },
      });
      const f2 = await tx.channelPartnerFirm.create({
        data: { organizationId: orgId, name: "Firm Two" },
      });
      ids.firm1 = f1.id;
      ids.firm2 = f2.id;
      await tx.membership.updateMany({
        where: { userId: people.partner1 },
        data: { channelPartnerFirmId: f1.id },
      });
      await tx.membership.updateMany({
        where: { userId: people.partner2 },
        data: { channelPartnerFirmId: f2.id },
      });
      await tx.membership.updateMany({
        where: { userId: people.manager },
        data: { managerScope: "TEAMS" },
      });
      const team = await tx.team.create({ data: { organizationId: orgId, name: "West" } });
      await tx.teamMember.createMany({
        data: [people.manager!, people.agent1!].map((userId) => ({
          organizationId: orgId,
          teamId: team.id,
          userId,
        })),
      });
      const mk = async (name: string, extra: object) => {
        const c = await tx.contact.create({ data: { organizationId: orgId, name, ...extra } });
        await tx.contactPhone.create({
          data: { organizationId: orgId, contactId: c.id, e164: fakePhone() },
        });
        ids[name] = c.id;
        return c;
      };
      await mk("c1 agent1", { ownerUserId: people.agent1 });
      await mk("c2 agent2", { ownerUserId: people.agent2 });
      await mk("c3 firm1", { channelPartnerFirmId: f1.id });
      await mk("c4 firm2", { channelPartnerFirmId: f2.id });
      const c5 = await mk("c5 owner", { ownerUserId: people.owner });
      const stage = await tx.pipelineStage.findFirstOrThrow();
      const deal = await tx.deal.create({
        data: {
          organizationId: orgId,
          title: "agent1 deal",
          stageId: stage.id,
          ownerUserId: people.agent1,
        },
      });
      ids.deal = deal.id;
      await tx.dealContact.create({
        data: { organizationId: orgId, dealId: deal.id, contactId: c5.id, isMain: true },
      });
      await tx.deal.create({
        data: {
          organizationId: orgId,
          title: "agent2 deal",
          stageId: stage.id,
          ownerUserId: people.agent2,
        },
      });
    });
  });

  it("full-visibility roles see every contact", async () => {
    const all = ["c1 agent1", "c2 agent2", "c3 firm1", "c4 firm2", "c5 owner"];
    expect(await visibleContacts("owner")).toEqual(all);
    expect(await visibleContacts("viewer")).toEqual(all);
  });

  it("an agent sees their own contacts, and the contacts of their deals", async () => {
    expect(await visibleContacts("agent1")).toEqual(["c1 agent1", "c5 owner"]);
    expect(await as("agent1", (tx) => tx.deal.findMany())).toHaveLength(1);
    // Child rows follow: phones of invisible contacts are invisible too.
    const phones = await as("agent1", (tx) => tx.contactPhone.findMany());
    expect(new Set(phones.map((p) => p.contactId))).toEqual(
      new Set([ids["c1 agent1"], ids["c5 owner"]]),
    );
    // Direct look-ups and raw SQL find nothing either.
    expect(
      await as("agent1", (tx) => tx.contact.findUnique({ where: { id: ids["c2 agent2"]! } })),
    ).toBeNull();
    const raw = await as(
      "agent1",
      (tx) => tx.$queryRaw<unknown[]>`SELECT id FROM contacts WHERE name ILIKE '%agent2%'`,
    );
    expect(raw).toEqual([]);
  });

  it("an agent cannot change, delete or take over other people's records", async () => {
    const updated = await as("agent1", (tx) =>
      tx.contact.updateMany({ where: { id: ids["c2 agent2"] }, data: { name: "taken" } }),
    );
    expect(updated.count).toBe(0);
    await expect(
      as("agent1", (tx) =>
        tx.contact.create({
          data: { organizationId: orgId, name: "for agent2", ownerUserId: people.agent2 },
        }),
      ),
    ).rejects.toThrow();
    // Giving away one's own contact is also refused (it would leave their sight).
    await expect(
      as("agent1", (tx) =>
        tx.contact.update({
          where: { id: ids["c1 agent1"] },
          data: { ownerUserId: people.agent2 },
        }),
      ),
    ).rejects.toThrow();
  });

  it("a channel partner sees only their firm's records", async () => {
    expect(await visibleContacts("partner1")).toEqual(["c3 firm1"]);
    expect(await visibleContacts("partner2")).toEqual(["c4 firm2"]);
    const firms = await as("partner1", (tx) => tx.channelPartnerFirm.findMany());
    expect(firms.map((f) => f.name)).toEqual(["Firm One"]);
  });

  it("a team manager sees their team's records; a company manager sees all", async () => {
    // c1 is owned by agent1 (same team); c5 is the buyer on agent1's deal.
    expect(await visibleContacts("manager")).toEqual(["c1 agent1", "c5 owner"]);
    expect(await visibleContacts("manager")).not.toContain("c2 agent2");
    await db.withOrg(orgId, (tx) =>
      tx.membership.updateMany({
        where: { userId: people.manager },
        data: { managerScope: "COMPANY" },
      }),
    );
    expect(await visibleContacts("manager")).toHaveLength(5);
    await db.withOrg(orgId, (tx) =>
      tx.membership.updateMany({
        where: { userId: people.manager },
        data: { managerScope: "TEAMS" },
      }),
    );
  });

  it("sharing and role changes apply immediately", async () => {
    await db.withOrg(orgId, (tx) =>
      tx.recordShare.create({
        data: {
          organizationId: orgId,
          entityType: "CONTACT",
          entityId: ids["c2 agent2"]!,
          userId: people.agent1!,
        },
      }),
    );
    expect(await visibleContacts("agent1")).toContain("c2 agent2");
    await db.withOrg(orgId, (tx) =>
      tx.membership.updateMany({ where: { userId: people.agent2 }, data: { role: "ADMIN" } }),
    );
    expect(await visibleContacts("agent2")).toHaveLength(5);
    await db.withOrg(orgId, (tx) =>
      tx.membership.updateMany({
        where: { userId: people.agent2 },
        data: { status: "DEACTIVATED" },
      }),
    );
    expect(await visibleContacts("agent2")).toEqual([]);
  });

  it("the scope is available to the app as a per-transaction setting", async () => {
    const { crmScope } = await import("../src/client.ts");
    expect(await as("agent1", (tx) => crmScope(tx))).toBe("OWN");
    expect(await as("partner1", (tx) => crmScope(tx))).toBe("PARTNER");
    expect(await as("owner", (tx) => crmScope(tx))).toBe("ALL");
  });
});

describe("history and bookings", () => {
  it("consent records cannot be changed or deleted", async () => {
    const o = await createTestOrganization(db, "Consent Co");
    await seedCrmFixture(db, o.organization.id, o.owner.id);
    await expect(
      db.withOrg(o.organization.id, (tx) =>
        tx.consentRecord.updateMany({ data: { status: "WITHDRAWN" } }),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.withOrg(o.organization.id, (tx) => tx.consentRecord.deleteMany({})),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.withOrg(o.organization.id, (tx) =>
        tx.attributionEvidence.updateMany({ data: { details: {} } }),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("a unit can have only one active booking and one active hold", async () => {
    const o = await createTestOrganization(db, "Booking Co");
    const f = await seedCrmFixture(db, o.organization.id, o.owner.id);
    const booking = (ref: string) => ({
      organizationId: o.organization.id,
      reference: ref,
      unitId: f.unit.id,
      dealId: f.deal.id,
      bookingDate: new Date("2026-12-10"),
      bookingAmountMinor: 100n,
      costSheet: {},
      paymentSchedule: [],
    });
    await db.withOrg(o.organization.id, (tx) => tx.booking.create({ data: booking("BK-1") }));
    await expect(
      db.withOrg(o.organization.id, (tx) => tx.booking.create({ data: booking("BK-2") })),
    ).rejects.toThrow(/bookings_one_active_per_unit|Unique constraint/);
    const hold = {
      organizationId: o.organization.id,
      unitId: f.unit.id,
      expiresAt: new Date(Date.now() + 60_000),
    };
    await db.withOrg(o.organization.id, (tx) => tx.hold.create({ data: hold }));
    await expect(
      db.withOrg(o.organization.id, (tx) => tx.hold.create({ data: hold })),
    ).rejects.toThrow();
  });
});

describe("lead protection function", () => {
  it("protects a registered customer from other firms without saying who has them", async () => {
    const o = await createTestOrganization(db, "Protect Co");
    const orgId = o.organization.id;
    const f = await seedCrmFixture(db, orgId, o.owner.id);
    const other = await db.withOrg(orgId, (tx) =>
      tx.channelPartnerFirm.create({ data: { organizationId: orgId, name: "Other firm" } }),
    );
    const phone = fakePhone();
    const check = (firm: string, e164 = phone) =>
      db.withOrg(
        orgId,
        (tx) =>
          tx.$queryRaw<Array<{ status: string; contact_id: string | null }>>`
          SELECT * FROM crm_lead_protection(${e164}, ${firm}::uuid)`,
      );
    expect((await check(f.firm.id))[0]!.status).toBe("FREE");
    await db.withOrg(orgId, async (tx) => {
      const c = await tx.contact.create({
        data: { organizationId: orgId, name: "Reg", channelPartnerFirmId: f.firm.id },
      });
      await tx.contactPhone.create({
        data: { organizationId: orgId, contactId: c.id, e164: phone },
      });
      await tx.leadRegistration.create({
        data: {
          organizationId: orgId,
          firmId: f.firm.id,
          contactId: c.id,
          e164: phone,
          protectionEndsAt: new Date(Date.now() + 86_400_000),
        },
      });
    });
    expect((await check(f.firm.id))[0]!.status).toBe("ALREADY_YOURS");
    const rejected = (await check(other.id))[0]!;
    expect(rejected).toEqual({ status: "PROTECTED", protection_ends_at: null, contact_id: null });
    // A customer the company itself added recently is protected too.
    expect((await check(other.id, f.phone))[0]!.status).toBe("PROTECTED");
  });
});
