/**
 * Campaigns at the database level: an audience never holds more than its builder may see,
 * the safety switches and the calling window close the outbound gate, enrollment is
 * idempotent, two workers never claim the same enrollment, and 10,000 contacts enroll quickly.
 * (Company isolation of every campaign table is covered by the CRM isolation test.)
 */
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/client.ts";
import {
  audienceContactPage,
  audienceOf,
  audienceSize,
  claimDue,
  enrollAudience,
  outboundGate,
  stopContactEverywhere,
} from "../src/index.ts";
import {
  addTestMember,
  createTestDb,
  createTestOrganization,
  createTestUser,
} from "../src/testing.ts";
import { ownerRoleClient } from "./helpers.ts";

/** An India time as a UTC instant. 2026-12-07 is a Monday. */
const ist = (local: string) => new Date(`${local}:00+05:30`);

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

async function campaignFor(orgId: string, userId: string, audienceId: string) {
  return db.withOrg(orgId, (tx) =>
    tx.campaign.create({
      data: {
        organizationId: orgId,
        name: "Site visit reminders",
        purpose: "SERVICE",
        serviceReason: "Reminder of a booked site visit",
        channels: ["EMAIL"],
        audienceId,
        startAt: ist("2026-12-07T11:00"),
        createdByUserId: userId,
        status: "SCHEDULED",
      },
    }),
  );
}

describe("audiences use the builder's record scope", () => {
  it("an agent's audience holds only the agent's own contacts", async () => {
    const o = await createTestOrganization(db, "Scope audience");
    const orgId = o.organization.id;
    const agent = await createTestUser(db, "aud-agent");
    await addTestMember(db, orgId, agent.id, "AGENT");
    const [agentAudience, ownerAudience] = await db.withOrg(orgId, async (tx) => {
      await tx.contact.createMany({
        data: [
          { organizationId: orgId, name: "Mine 1", tags: ["diwali"], ownerUserId: agent.id },
          { organizationId: orgId, name: "Mine 2", tags: ["diwali"], ownerUserId: agent.id },
          { organizationId: orgId, name: "Theirs", tags: ["diwali"], ownerUserId: o.owner.id },
        ],
      });
      return Promise.all(
        [agent.id, o.owner.id].map((createdByUserId) =>
          tx.audience.create({
            data: {
              organizationId: orgId,
              name: "Diwali",
              kind: "FILTER",
              filter: { tag: "diwali" },
              createdByUserId,
            },
          }),
        ),
      );
    });
    expect(await audienceSize(db, orgId, audienceOf(agentAudience!))).toBe(2);
    expect(await audienceSize(db, orgId, audienceOf(ownerAudience!))).toBe(3);

    // The builder leaves the company: the audience is empty (fail closed).
    await db.withOrg(orgId, (tx) =>
      tx.membership.updateMany({ where: { userId: agent.id }, data: { status: "DEACTIVATED" } }),
    );
    expect(await audienceContactPage(db, orgId, audienceOf(agentAudience!), null, 10)).toEqual([]);
  });
});

describe("the outbound gate", () => {
  let orgId: string;
  beforeAll(async () => {
    const o = await createTestOrganization(db, "Gate Co");
    orgId = o.organization.id;
  });
  const gate = (local: string) =>
    db.withOrg(orgId, (tx) => outboundGate(tx, orgId, { window: true, base: ist(local) }));

  it("is open inside the company window (default 10:00 to 19:00, Monday to Saturday)", async () => {
    expect((await gate("2026-12-07T12:00")).open).toBe(true);
    expect(await gate("2026-12-07T09:30")).toMatchObject({ open: false, reason: "BEFORE_WINDOW" });
    expect(await gate("2026-12-07T19:00")).toMatchObject({ open: false, reason: "AFTER_WINDOW" });
    expect(await gate("2026-12-13T12:00")).toMatchObject({
      open: false,
      reason: "NOT_A_CALLING_DAY",
    });
  });

  it("company holidays close it", async () => {
    await db.withOrg(orgId, (tx) =>
      tx.companyHoliday.create({
        data: { organizationId: orgId, date: new Date("2026-12-08"), name: "Local festival" },
      }),
    );
    expect(await gate("2026-12-08T12:00")).toMatchObject({ open: false, reason: "HOLIDAY" });
  });

  it("the company's 'stop all outbound' closes it", async () => {
    await db.withOrg(orgId, (tx) =>
      tx.outboundSettings.update({ where: { organizationId: orgId }, data: { stopAll: true } }),
    );
    try {
      expect(await gate("2026-12-07T12:00")).toMatchObject({ open: false, reason: "STOP_ALL" });
    } finally {
      await db.withOrg(orgId, (tx) =>
        tx.outboundSettings.update({ where: { organizationId: orgId }, data: { stopAll: false } }),
      );
    }
  });

  it("the platform emergency stop closes it for every company", async () => {
    await owner.query("UPDATE platform_controls SET emergency_stop = true WHERE id = 1");
    try {
      expect(await gate("2026-12-07T12:00")).toMatchObject({
        open: false,
        reason: "EMERGENCY_STOP",
      });
    } finally {
      await owner.query("UPDATE platform_controls SET emergency_stop = false WHERE id = 1");
    }
    expect((await gate("2026-12-07T12:00")).open).toBe(true);
  });

  it("the app cannot turn the emergency stop off outside the platform function", async () => {
    const { rows } = await owner.query<{ granted: boolean }>(
      "SELECT has_table_privilege('eigen_app', 'platform_controls', 'DELETE') AS granted",
    );
    expect(rows[0]!.granted).toBe(false);
  });
});

describe("enrollment and claiming", () => {
  it("10,000 contacts enroll quickly, once, and two workers never claim the same row", async () => {
    const o = await createTestOrganization(db, "Bulk Co");
    const orgId = o.organization.id;
    const audience = await db.withOrg(orgId, async (tx) => {
      for (let i = 0; i < 10; i++) {
        await tx.contact.createMany({
          data: Array.from({ length: 1000 }, (_, j) => ({
            organizationId: orgId,
            name: `Bulk ${i * 1000 + j}`,
            tags: ["bulk"],
          })),
        });
      }
      return tx.audience.create({
        data: {
          organizationId: orgId,
          name: "Everyone",
          kind: "FILTER",
          filter: { tag: "bulk" },
          createdByUserId: o.owner.id,
        },
      });
    });
    const campaign = await campaignFor(orgId, o.owner.id, audience.id);

    const started = performance.now();
    expect(await enrollAudience(db, orgId, campaign.id)).toBe(10_000);
    const ms = Math.round(performance.now() - started);
    console.info(`[campaigns] enrolled 10,000 contacts in ${ms} ms`);
    expect(ms).toBeLessThan(20_000);

    // Running it again adds nobody (one row per contact and campaign).
    expect(await enrollAudience(db, orgId, campaign.id)).toBe(0);
    const scheduled = await db.withOrg(orgId, (tx) =>
      tx.campaignEnrollment.findFirstOrThrow({ where: { campaignId: campaign.id } }),
    );
    // The first allowed time on or after the start (11:00 Monday is inside the window).
    expect(scheduled.status).toBe("SCHEDULED");
    expect(scheduled.nextAttemptAt).toEqual(ist("2026-12-07T11:00"));

    // Two workers claim at the same time: no enrollment is taken twice.
    const now = ist("2026-12-07T12:00");
    const [a, b] = await Promise.all([
      db.withOrg(orgId, (tx) => claimDue(tx, campaign.id, now, 300)),
      db.withOrg(orgId, (tx) => claimDue(tx, campaign.id, now, 300)),
    ]);
    const ids = [...a!, ...b!].map((c) => c.id);
    expect(ids).toHaveLength(600);
    expect(new Set(ids).size).toBe(600);
  }, 120_000);

  it("an opt-out stops the contact's waiting campaign enrollments", async () => {
    const o = await createTestOrganization(db, "Opt-out Co");
    const orgId = o.organization.id;
    const { contact, audience } = await db.withOrg(orgId, async (tx) => {
      const contact = await tx.contact.create({ data: { organizationId: orgId, name: "Asha" } });
      const audience = await tx.audience.create({
        data: { organizationId: orgId, name: "One", kind: "LIST", createdByUserId: o.owner.id },
      });
      await tx.audienceMember.create({
        data: { organizationId: orgId, audienceId: audience.id, contactId: contact.id },
      });
      return { contact, audience };
    });
    const campaign = await campaignFor(orgId, o.owner.id, audience.id);
    expect(await enrollAudience(db, orgId, campaign.id)).toBe(1);
    const stopped = await db.withOrg(orgId, (tx) =>
      stopContactEverywhere(tx, contact.id, "OPTED_OUT"),
    );
    expect(stopped).toBe(1);
    const e = await db.withOrg(orgId, (tx) =>
      tx.campaignEnrollment.findFirstOrThrow({ where: { campaignId: campaign.id } }),
    );
    expect(e.status).toBe("OPTED_OUT");
    const history = await db.withOrg(orgId, (tx) =>
      tx.campaignEnrollmentEvent.count({ where: { enrollmentId: e.id, toStatus: "OPTED_OUT" } }),
    );
    expect(history).toBe(1);
  });
});
