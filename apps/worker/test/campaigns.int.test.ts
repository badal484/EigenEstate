/**
 * Campaigns and journeys in the worker: approvers are told once, a contact enters a journey
 * once per trigger, people inside keep their version until an admin moves them, an opt-out
 * ends their journeys, starter journeys install switched off, and each handler can run twice.
 */
import { randomUUID } from "node:crypto";
import {
  createJourneyVersion,
  type Db,
  installStarterJourneys,
  moveEnrollmentsToCurrent,
  runJourneyEnrollment,
  SYSTEM_ACTOR,
  triggerJourneys,
} from "@eigen/db";
import {
  addTestMember,
  createTestDb,
  createTestOrganization,
  createTestUser,
} from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaignHandlers } from "../src/campaigns.ts";
import type { EventHandler } from "../src/handlers/types.ts";
import { hubOptions } from "../src/notify/deliver.ts";
import { testLogger, testNotifyDeps } from "./helpers.ts";

let db: Db;
let orgId: string;
let ownerId: string;
let handlers: EventHandler[];
let hub: ReturnType<typeof hubOptions>;

beforeAll(async () => {
  db = createTestDb();
  const org = await createTestOrganization(db, "Worker Campaigns");
  orgId = org.organization.id;
  ownerId = org.owner.id;
  const notify = testNotifyDeps(db, { send: async () => undefined });
  hub = hubOptions(notify);
  handlers = createCampaignHandlers({ db, hub, logger: testLogger().logger });
});
afterAll(async () => db?.disconnect());

/** Runs a handler the way the outbox does (inside the company). */
const run = (name: string, type: string, payload: Record<string, unknown>) =>
  db.withOrg(orgId, (tx) =>
    handlers
      .find((h) => h.name === name)!
      .handle({
        tx,
        event: {
          id: randomUUID(),
          organizationId: orgId,
          userId: null,
          type,
          attempts: 0,
          createdAt: new Date(),
        },
        payload,
        logger: testLogger().logger,
      } as never),
  );

async function contact(name: string) {
  return db.withOrg(orgId, (tx) =>
    tx.contact.create({ data: { organizationId: orgId, name, ownerUserId: ownerId } }),
  );
}

describe("campaign approval alerts", () => {
  it("tells each approver except the builder, once, even when run twice", async () => {
    const admin = await createTestUser(db, "approver");
    await addTestMember(db, orgId, admin.id, "ADMIN");
    const manager = await createTestUser(db, "builder");
    await addTestMember(db, orgId, manager.id, "MANAGER");
    const campaign = await db.withOrg(orgId, async (tx) => {
      const audience = await tx.audience.create({
        data: { organizationId: orgId, name: "A", kind: "LIST", createdByUserId: manager.id },
      });
      return tx.campaign.create({
        data: {
          organizationId: orgId,
          name: "Weekend open house",
          purpose: "MARKETING",
          channels: ["EMAIL"],
          audienceId: audience.id,
          startAt: new Date(),
          createdByUserId: manager.id,
          status: "PENDING_APPROVAL",
          submittedAt: new Date(),
        },
      });
    });
    await run("campaigns.notify-approvers", "campaign.submitted", { campaignId: campaign.id });
    await run("campaigns.notify-approvers", "campaign.submitted", { campaignId: campaign.id });
    const alerts = await db.withOrg(orgId, (tx) =>
      tx.inAppNotification.findMany({ where: { link: `/campaigns/${campaign.id}` } }),
    );
    // The owner and the admin may approve; the manager built it (and may not approve anyway).
    expect(alerts.map((a) => a.userId).sort()).toEqual([admin.id, ownerId].sort());
  });
});

describe("journeys", () => {
  it("starter journeys install switched off, once", async () => {
    const first = await db.withOrg(orgId, (tx) => installStarterJourneys(tx, orgId));
    const again = await db.withOrg(orgId, (tx) => installStarterJourneys(tx, orgId));
    expect(first).toBe(7);
    expect(again).toBe(0);
    const on = await db.withOrg(orgId, (tx) =>
      tx.journey.count({ where: { starterKey: { not: null }, status: "ON" } }),
    );
    expect(on).toBe(0);
  });

  it("enters once per trigger, runs its steps, keeps its version and moves on request", async () => {
    const journey = await db.withOrg(orgId, async (tx) => {
      const j = await tx.journey.create({
        data: {
          organizationId: orgId,
          name: "Tag then wait",
          trigger: "LEAD_CAPTURED",
          status: "ON",
        },
      });
      await createJourneyVersion(
        tx,
        j,
        [
          { id: "tag", type: "TAG", add: "welcomed", remove: null },
          { id: "wait", type: "WAIT", minutes: 60 * 24 },
          { id: "tag2", type: "TAG", add: "day-two", remove: null },
        ],
        [],
        ownerId,
        SYSTEM_ACTOR,
      );
      return j;
    });
    const c = await contact("Meera");
    const enter = () =>
      db.withOrg(orgId, async (tx) =>
        triggerJourneys(tx, "LEAD_CAPTURED", {
          contactIds: [c.id],
          triggerKey: "manual-1",
          context: {},
          now: new Date(),
          match: (j) => j.id === journey.id,
        }),
      );
    expect(Object.values(await enter())).toEqual(["ENROLLED"]);
    expect(Object.values(await enter())).toEqual(["ALREADY"]); // runs twice: still one

    const e = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findFirstOrThrow({ where: { journeyId: journey.id } }),
    );
    await runJourneyEnrollment(db, orgId, e.id, { hub });
    const after = await db.withOrg(orgId, (tx) =>
      Promise.all([
        tx.contact.findUniqueOrThrow({ where: { id: c.id } }),
        tx.journeyEnrollment.findUniqueOrThrow({ where: { id: e.id } }),
      ]),
    );
    expect(after[0].tags).toContain("welcomed");
    expect(after[1]).toMatchObject({ status: "ACTIVE", stepId: "wait" });

    // A new version: the person inside stays on version 1 until an admin moves them.
    const v2 = await db.withOrg(orgId, (tx) =>
      createJourneyVersion(
        tx,
        journey,
        [
          { id: "wait", type: "WAIT", minutes: 60 },
          { id: "tag3", type: "TAG", add: "v2", remove: null },
        ],
        [],
        ownerId,
        SYSTEM_ACTOR,
      ),
    );
    const still = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findUniqueOrThrow({ where: { id: e.id } }),
    );
    expect(still.versionId).toBe(e.versionId);
    const moved = await db.withOrg(orgId, (tx) =>
      moveEnrollmentsToCurrent(tx, journey.id, SYSTEM_ACTOR),
    );
    expect(moved).toBe(1);
    const now = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findUniqueOrThrow({ where: { id: e.id } }),
    );
    expect(now).toMatchObject({ versionId: v2.id, stepId: "wait" });
  });

  it("a wait counts from when the contact reached the step, even if the worker is late", async () => {
    const journey = await db.withOrg(orgId, async (tx) => {
      const j = await tx.journey.create({
        data: {
          organizationId: orgId,
          name: "Five minutes",
          trigger: "LEAD_CAPTURED",
          status: "ON",
        },
      });
      await createJourneyVersion(
        tx,
        j,
        [
          { id: "wait", type: "WAIT", minutes: 5 },
          { id: "tag", type: "TAG", add: "after-wait", remove: null },
        ],
        [],
        ownerId,
        SYSTEM_ACTOR,
      );
      return j;
    });
    const c = await contact("Late Worker");
    const entered = new Date(Date.now() - 60 * 60_000);
    await db.withOrg(orgId, (tx) =>
      triggerJourneys(tx, "LEAD_CAPTURED", {
        contactIds: [c.id],
        triggerKey: `late-${c.id}`,
        context: {},
        now: entered,
        match: (j) => j.id === journey.id,
      }),
    );
    const e = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findFirstOrThrow({ where: { journeyId: journey.id } }),
    );
    // The worker reaches the contact 6 minutes after they entered.
    await runJourneyEnrollment(db, orgId, e.id, {
      hub,
      base: new Date(entered.getTime() + 6 * 60_000),
    });
    const waiting = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findUniqueOrThrow({ where: { id: e.id } }),
    );
    expect(waiting.nextRunAt).toEqual(new Date(entered.getTime() + 5 * 60_000));
  });

  it("an opt-out ends the contact's journeys (twice is harmless)", async () => {
    const journey = await db.withOrg(orgId, async (tx) => {
      const j = await tx.journey.create({
        data: { organizationId: orgId, name: "Long wait", trigger: "LEAD_CAPTURED", status: "ON" },
      });
      await createJourneyVersion(
        tx,
        j,
        [{ id: "wait", type: "WAIT", minutes: 600 }],
        [],
        ownerId,
        SYSTEM_ACTOR,
      );
      return j;
    });
    const c = await contact("Ravi");
    await db.withOrg(orgId, (tx) =>
      triggerJourneys(tx, "LEAD_CAPTURED", {
        contactIds: [c.id],
        triggerKey: "manual-2",
        context: {},
        now: new Date(),
        match: (j) => j.id === journey.id,
      }),
    );
    await run("campaigns.opted-out", "contact.opted_out", { contactId: c.id });
    await run("campaigns.opted-out", "contact.opted_out", { contactId: c.id });
    const e = await db.withOrg(orgId, (tx) =>
      tx.journeyEnrollment.findFirstOrThrow({ where: { journeyId: journey.id, contactId: c.id } }),
    );
    expect(e).toMatchObject({ status: "EXITED", exitReason: "OPTED_OUT" });
    const exits = await db.withOrg(orgId, (tx) =>
      tx.outboxEvent.count({
        where: { type: "journey.exited", payload: { path: ["enrollmentId"], equals: e.id } },
      }),
    );
    expect(exits).toBe(1);
  });
});
