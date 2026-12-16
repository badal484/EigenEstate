/**
 * The campaign engine end to end in the worker, with fake providers (nothing leaves the
 * machine): the calling window is enforced when scheduling, when the worker picks contacts and
 * right before dialling (even when the scheduled time is changed in the database); a consent
 * withdrawn mid-campaign stops the next send; no valid caller ID pauses the campaign; call caps;
 * stuck enrollments are released; "stop all outbound" and the platform emergency stop take
 * effect before the next dial; retries; the journey limit per contact; and campaign messages
 * never delay a one-to-one service message.
 */
import { randomUUID } from "node:crypto";
import { createRuleBasedModel, fakeVoiceRooms, type FakeVoiceRooms } from "@eigen/agent";
import {
  campaignCallEnded,
  createContact,
  createJourneyVersion,
  type Db,
  endCall,
  enrollAudience,
  enterJourney,
  installStarterTemplates,
  recordConsent,
  releaseStuckEnrollments,
  sendNotification,
  SYSTEM_ACTOR,
  tickCampaign,
} from "@eigen/db";
import { clearEntitlementCache } from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone } from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { EventHandler } from "../src/handlers/types.ts";
import { runCampaignTick } from "../src/campaigns.ts";
import { hubOptions } from "../src/notify/deliver.ts";
import { createVoiceHandlers, RING_TIMEOUT_SECONDS } from "../src/voice.ts";
import { createAdvisorDeps } from "../src/worker.ts";
import { ownerQuery, testLogger, testNotifyDeps, testWorkerEnv } from "./helpers.ts";

/** Slow tests run in CI on main, nightly and by hand (RUN_SLOW_TESTS=1), not on every push. */
const SLOW = process.env.RUN_SLOW_TESTS === "1";

/** An India time as a UTC instant. 2026-12-07 is a Monday. */
const ist = (local: string) => new Date(`${local}:00+05:30`);

let db: Db;
let hub: ReturnType<typeof hubOptions>;
let rooms: FakeVoiceRooms;
let dial: EventHandler;

beforeAll(async () => {
  db = createTestDb();
  const notify = testNotifyDeps(db, { send: async () => undefined });
  hub = hubOptions(notify);
  const advisor = createAdvisorDeps(
    testWorkerEnv(),
    db,
    testLogger().logger,
    notify,
    createRuleBasedModel(),
  );
  rooms = fakeVoiceRooms();
  dial = createVoiceHandlers({
    engine: advisor.engine,
    rooms,
    removeFile: null,
    logger: testLogger().logger,
  }).find((h) => h.name === "voice.dial")!;
});
afterAll(async () => db?.disconnect());

// ------------------------------------------------------------------ helpers

interface Company {
  orgId: string;
  ownerId: string;
}

/**
 * A company with starter templates, fake channels and a calling window of 09:00 to 21:00 on
 * every day (the legal limit), so the edges can be tested.
 */
async function company(label: string): Promise<Company> {
  const o = await createTestOrganization(db, label);
  const orgId = o.organization.id;
  await db.withOrg(orgId, async (tx) => {
    await installStarterTemplates(tx, orgId, { approveForLocalUse: true });
    for (const channel of ["WHATSAPP", "SMS", "EMAIL"] as const) {
      await tx.channelConnection.create({
        data: { organizationId: orgId, channel, provider: "FAKE", name: channel, settings: {} },
      });
    }
    await tx.outboundSettings.create({
      data: {
        organizationId: orgId,
        callStartMinute: 9 * 60,
        callEndMinute: 21 * 60,
        callDays: [0, 1, 2, 3, 4, 5, 6],
      },
    });
    // The voice advisor is on (off, the agent would hang up at once, so nobody is dialled).
    await tx.advisorSettings.upsert({
      where: { organizationId: orgId },
      create: { organizationId: orgId, voiceMode: "AI_REPLIES" },
      update: { voiceMode: "AI_REPLIES" },
    });
  });
  return { orgId, ownerId: o.owner.id };
}

/** A contact with a phone, an email and consent for calls and email (service and marketing). */
async function person(c: Company, name = "Asha") {
  return db.withOrg(c.orgId, async (tx) => {
    const contact = await createContact(
      tx,
      c.orgId,
      {
        name,
        phones: [{ e164: fakePhone(), isPrimary: true }],
        emails: [{ email: `p-${randomUUID().slice(0, 8)}@example.com` }],
        ownerUserId: c.ownerId,
      },
      SYSTEM_ACTOR,
    );
    for (const channel of ["CALL", "EMAIL"] as const) {
      for (const purpose of ["SERVICE", "MARKETING"] as const) {
        await recordConsent(
          tx,
          c.orgId,
          {
            contactId: contact.id,
            channel,
            purpose,
            status: "GRANTED",
            source: "test",
            evidence: "test form",
            recordedAt: new Date("2026-01-01"),
          },
          SYSTEM_ACTOR,
        );
      }
    }
    return contact;
  });
}

async function listOf(c: Company, contactIds: string[]) {
  return db.withOrg(c.orgId, async (tx) => {
    const audience = await tx.audience.create({
      data: { organizationId: c.orgId, name: "List", kind: "LIST", createdByUserId: c.ownerId },
    });
    await tx.audienceMember.createMany({
      data: contactIds.map((contactId) => ({
        organizationId: c.orgId,
        audienceId: audience.id,
        contactId,
      })),
    });
    return audience;
  });
}

/** An approved, scheduled service campaign (email, or an AI call campaign). */
async function campaign(
  c: Company,
  audienceId: string,
  options: { voice?: boolean; startAt?: Date; perMinute?: number } = {},
) {
  return db.withOrg(c.orgId, (tx) =>
    tx.campaign.create({
      data: {
        organizationId: c.orgId,
        name: options.voice ? "Visit confirmations" : "Enquiry follow-up",
        purpose: "SERVICE",
        serviceReason: "Follow-up of the customer's own enquiry",
        channels: options.voice ? ["VOICE"] : ["EMAIL"],
        variants: options.voice
          ? []
          : [{ key: "A", percent: 100, templateKey: "enquiry_received" }],
        templateValues: { project: "Sunrise Heights" },
        voiceGoal: options.voice ? "CONFIRM_SITE_VISIT" : null,
        audienceId,
        startAt: options.startAt ?? ist("2026-12-07T09:00"),
        allowedDays: [0, 1, 2, 3, 4, 5, 6],
        perMinute: options.perMinute ?? 60,
        createdByUserId: c.ownerId,
        approvedByUserId: c.ownerId,
        approvedAt: new Date(),
        status: "SCHEDULED",
      },
    }),
  );
}

/** A service calling number, declared for automated calls (A2P). */
async function serviceNumber(c: Company) {
  return db.withOrg(c.orgId, (tx) =>
    tx.phoneNumber.create({
      data: {
        organizationId: c.orgId,
        e164: fakePhone(),
        purpose: "OUTBOUND_SERVICE",
        series: "MOBILE",
        provider: "FAKE",
        a2pDeclaredAt: new Date(),
      },
    }),
  );
}

const enrollments = (c: Company, campaignId: string) =>
  db.withOrg(c.orgId, (tx) =>
    tx.campaignEnrollment.findMany({ where: { campaignId }, orderBy: { id: "asc" } }),
  );

const tick = (c: Company, campaignId: string, base: Date, tickMs = 60_000) =>
  tickCampaign(db, c.orgId, campaignId, { hub, base, tickMs });

/**
 * Moves the company's development clock so that its "now" is the given India minute of the
 * day (used by the checks that read the company clock: right before dialling and sending).
 */
async function companyClockAt(c: Company, hour: number, minute: number) {
  const nowIst = new Date(Date.now() + 330 * 60_000);
  const minutesNow = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();
  const offset = (hour * 60 + minute - minutesNow + 24 * 60) % (24 * 60);
  await db.withOrg(c.orgId, (tx) =>
    tx.messagingSettings.upsert({
      where: { organizationId: c.orgId },
      create: { organizationId: c.orgId, devClockOffsetMinutes: offset },
      update: { devClockOffsetMinutes: offset },
    }),
  );
}

/** The company clock is real time again (no development offset). */
async function resetCompanyClock(c: Company) {
  await db.withOrg(c.orgId, (tx) =>
    tx.messagingSettings.updateMany({ data: { devClockOffsetMinutes: 0 } }),
  );
}

/** A raw SQL change made directly in the database, inside the company (row security applies). */
const rawSql = (c: Company, sql: string, ...params: unknown[]) =>
  db.withOrg(c.orgId, (tx) => tx.$executeRawUnsafe(sql, ...params));

/** Runs the dialler for a requested call, the way the outbox does. */
async function runDial(c: Company, callId: string) {
  await db.withOrg(c.orgId, (tx) =>
    dial.handle({
      tx,
      event: {
        id: randomUUID(),
        organizationId: c.orgId,
        userId: null,
        type: "call.requested",
        attempts: 0,
        createdAt: new Date(),
      },
      payload: { callId, requestedByUserId: null },
      logger: testLogger().logger,
    } as never),
  );
  return db.withOrg(c.orgId, (tx) => tx.call.findUniqueOrThrow({ where: { id: callId } }));
}

// ------------------------------------------------------------------ the calling window

describe("the calling window is enforced at all three points", () => {
  it("1. scheduling: each contact waits for the first allowed time", async () => {
    const c = await company("Window schedule");
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id, {
      startAt: ist("2026-12-07T06:30"),
    });
    expect(await enrollAudience(db, c.orgId, camp.id)).toBe(1);
    const [e] = await enrollments(c, camp.id);
    expect(e!.status).toBe("SCHEDULED");
    expect(e!.nextAttemptAt).toEqual(ist("2026-12-07T09:00"));
  });

  it("2. picking: 08:59 and 21:00 claim nobody, 09:00 and 20:59 do", async () => {
    const c = await company("Window pick");
    const people = [await person(c, "A"), await person(c, "B")];
    const camp = await campaign(
      c,
      (
        await listOf(
          c,
          people.map((p) => p.id),
        )
      ).id,
      {
        startAt: ist("2026-12-07T08:00"),
        perMinute: 1,
      },
    );
    const early = await tick(c, camp.id, ist("2026-12-07T08:59"));
    expect(early).toMatchObject({ claimed: 0, waiting: "BEFORE_WINDOW" });
    expect((await tick(c, camp.id, ist("2026-12-07T09:00"))).sent).toBe(1);
    expect(await tick(c, camp.id, ist("2026-12-07T21:00"))).toMatchObject({
      claimed: 0,
      waiting: "AFTER_WINDOW",
    });
    expect((await tick(c, camp.id, ist("2026-12-07T20:59"))).sent).toBe(1);
    const all = await enrollments(c, camp.id);
    expect(all.map((e) => e.status)).toEqual(["COMPLETED", "COMPLETED"]);
  });

  it("2b. a scheduled time changed to quiet hours in the database still waits for the window", async () => {
    const c = await company("Window tamper");
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id);
    await enrollAudience(db, c.orgId, camp.id);
    // Someone edits the row directly: the contact is "due" at 23:30.
    const changed = await rawSql(
      c,
      `UPDATE campaign_enrollments SET next_attempt_at = $1 WHERE campaign_id = $2::uuid`,
      ist("2026-12-07T23:30"),
      camp.id,
    );
    expect(changed).toBe(1);
    const night = await tick(c, camp.id, ist("2026-12-07T23:45"));
    expect(night).toMatchObject({ claimed: 0, sent: 0, waiting: "AFTER_WINDOW" });
    const [waiting] = await enrollments(c, camp.id);
    expect(waiting!.status).toBe("SCHEDULED");
    expect(waiting!.messageId).toBeNull();
    // The next morning it goes out.
    expect((await tick(c, camp.id, ist("2026-12-08T09:00"))).sent).toBe(1);
  });

  it("weekends follow the campaign's days, and company holidays are closed", async () => {
    const c = await company("Window days");
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id);
    await db.withOrg(c.orgId, async (tx) => {
      await tx.campaign.update({
        where: { id: camp.id },
        data: { allowedDays: [1, 2, 3, 4, 5] }, // no weekends
      });
      await tx.companyHoliday.create({
        data: { organizationId: c.orgId, date: new Date("2026-12-07"), name: "Local holiday" },
      });
    });
    expect((await tick(c, camp.id, ist("2026-12-07T11:00"))).waiting).toBe("HOLIDAY");
    expect((await tick(c, camp.id, ist("2026-12-12T11:00"))).waiting).toBe("NOT_A_CALLING_DAY");
    expect((await tick(c, camp.id, ist("2026-12-08T11:00"))).sent).toBe(1);
  });

  it("3. right before dialling: a call requested in the window is not dialled after 21:00", async () => {
    const c = await company("Window dial");
    await serviceNumber(c);
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id, { voice: true });
    const picked = await tick(c, camp.id, ist("2026-12-07T20:59"));
    expect(picked.called).toBe(1);
    const [e] = await enrollments(c, camp.id);
    expect(e!.status).toBe("IN_PROGRESS");

    // The dialler runs a moment later, after 21:00 on the server clock.
    await companyClockAt(c, 21, 0);
    const dialledBefore = rooms.dialled.length;
    const call = await runDial(c, e!.callId!);
    expect(rooms.dialled.length).toBe(dialledBefore);
    expect(call.status).toBe("FAILED");
    expect(call.failureReason).toBe("NOT_DIALLED:AFTER_WINDOW");

    // The enrollment waits for 09:00 and the attempt is not counted.
    expect(await db.withOrg(c.orgId, (tx) => campaignCallEnded(tx, call.id))).toBe("RESCHEDULED");
    const [after] = await enrollments(c, camp.id);
    expect(after!.status).toBe("SCHEDULED");
    expect(after!.attempts).toBe(0);
    const at = new Date(after!.nextAttemptAt!.getTime() + 330 * 60_000);
    expect(at.getUTCHours() * 60 + at.getUTCMinutes()).toBe(9 * 60);
  });
});

// ------------------------------------------------------------------ consent and switches

describe("consent and the safety switches take effect before the next send or dial", () => {
  it("a consent withdrawn mid-campaign stops the next send", async () => {
    const c = await company("Withdrawn");
    const [a, b] = [await person(c, "A"), await person(c, "B")];
    const camp = await campaign(c, (await listOf(c, [a.id, b.id])).id, { perMinute: 1 });
    expect((await tick(c, camp.id, ist("2026-12-07T10:00"))).sent).toBe(1);
    const sentTo = (await enrollments(c, camp.id)).find((e) => e.status === "COMPLETED")!;
    const other = sentTo.contactId === a.id ? b : a;
    await db.withOrg(c.orgId, (tx) =>
      recordConsent(
        tx,
        c.orgId,
        {
          contactId: other.id,
          channel: "EMAIL",
          purpose: "SERVICE",
          status: "WITHDRAWN",
          source: "test",
          evidence: "Replied STOP",
        },
        SYSTEM_ACTOR,
      ),
    );
    await tick(c, camp.id, ist("2026-12-07T10:02"));
    const e = (await enrollments(c, camp.id)).find((x) => x.contactId === other.id)!;
    expect(e.status).toBe("OPTED_OUT");
    expect(e.messageId === null || e.reason === "WITHDRAWN").toBe(true);
    const sentMessages = await db.withOrg(c.orgId, (tx) =>
      tx.message.count({
        where: { contactId: other.id, status: { in: ["QUEUED", "SENT", "DELIVERED"] } },
      }),
    );
    expect(sentMessages).toBe(0);
  });

  it("a call consent withdrawn after the call was requested is checked again before dialling", async () => {
    const c = await company("Withdrawn call");
    await serviceNumber(c);
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id, { voice: true });
    await tick(c, camp.id, ist("2026-12-07T10:00"));
    const [e] = await enrollments(c, camp.id);
    await db.withOrg(c.orgId, (tx) =>
      recordConsent(
        tx,
        c.orgId,
        {
          contactId: a.id,
          channel: "CALL",
          purpose: "SERVICE",
          status: "WITHDRAWN",
          source: "test",
          evidence: "Asked not to be called",
        },
        SYSTEM_ACTOR,
      ),
    );
    await companyClockAt(c, 12, 0);
    const before = rooms.dialled.length;
    const call = await runDial(c, e!.callId!);
    expect(rooms.dialled.length).toBe(before);
    expect(call.failureReason).toBe("BLOCKED:WITHDRAWN");
  });

  it("'stop all outbound' and the platform emergency stop stop the next dial", async () => {
    const c = await company("Stop switches");
    await serviceNumber(c);
    const [a, b] = [await person(c, "A"), await person(c, "B")];
    const camp = await campaign(c, (await listOf(c, [a.id, b.id])).id, { voice: true });
    await db.withOrg(c.orgId, (tx) =>
      tx.outboundSettings.update({
        where: { organizationId: c.orgId },
        data: { maxConcurrentCalls: 5, maxConcurrentPerNumber: 5, callsPerMinutePerNumber: 5 },
      }),
    );
    expect((await tick(c, camp.id, ist("2026-12-07T10:00"))).called).toBe(2);
    const [e1, e2] = await enrollments(c, camp.id);
    await companyClockAt(c, 12, 0);

    // The company presses "stop all outbound" after the calls were requested.
    await db.withOrg(c.orgId, (tx) =>
      tx.outboundSettings.update({ where: { organizationId: c.orgId }, data: { stopAll: true } }),
    );
    const before = rooms.dialled.length;
    expect((await runDial(c, e1!.callId!)).failureReason).toBe("NOT_DIALLED:STOP_ALL");
    expect(rooms.dialled.length).toBe(before);
    expect((await tick(c, camp.id, ist("2026-12-07T10:05"))).waiting).toBe("STOP_ALL");
    await db.withOrg(c.orgId, (tx) =>
      tx.outboundSettings.update({ where: { organizationId: c.orgId }, data: { stopAll: false } }),
    );

    // Our staff press the platform emergency stop.
    await ownerQuery(
      `UPDATE platform_controls SET emergency_stop = true, reason = 'test', changed_at = now()`,
    );
    try {
      expect((await runDial(c, e2!.callId!)).failureReason).toBe("NOT_DIALLED:EMERGENCY_STOP");
      expect(rooms.dialled.length).toBe(before);
      expect((await tick(c, camp.id, ist("2026-12-07T10:06"))).waiting).toBe("EMERGENCY_STOP");
    } finally {
      await ownerQuery(`UPDATE platform_controls SET emergency_stop = false`);
    }
  });
});

describe("billing (the entitlements service) right before dialling", () => {
  it("a restricted account does not dial; restored, it dials again", async () => {
    const c = await company("Billing dial");
    await serviceNumber(c);
    const [a, b] = [await person(c, "A"), await person(c, "B")];
    const camp = await campaign(c, (await listOf(c, [a.id, b.id])).id, { voice: true });
    await db.withOrg(c.orgId, (tx) =>
      tx.outboundSettings.update({
        where: { organizationId: c.orgId },
        data: { maxConcurrentCalls: 5, maxConcurrentPerNumber: 5, callsPerMinutePerNumber: 5 },
      }),
    );
    expect((await tick(c, camp.id, ist("2026-12-07T10:00"))).called).toBe(2);
    const [e1, e2] = await enrollments(c, camp.id);
    await companyClockAt(c, 12, 0);
    await ownerQuery(
      `UPDATE billing_accounts SET status = 'RESTRICTED', status_reason = 'UNPAID' WHERE organization_id = $1`,
      [c.orgId],
    );
    clearEntitlementCache(c.orgId);
    const before = rooms.dialled.length;
    expect((await runDial(c, e1!.callId!)).failureReason).toBe("NOT_DIALLED:BILLING_RESTRICTED");
    expect(rooms.dialled.length).toBe(before);
    await ownerQuery(
      `UPDATE billing_accounts SET status = 'ACTIVE', status_reason = NULL WHERE organization_id = $1`,
      [c.orgId],
    );
    clearEntitlementCache(c.orgId);
    expect((await runDial(c, e2!.callId!)).failureReason ?? null).toBeNull();
    expect(rooms.dialled.length).toBe(before + 1);
    // The phone rings long enough to be answered (the clock starts before it rings).
    expect(rooms.dialled.at(-1)?.ringingTimeoutSeconds).toBe(RING_TIMEOUT_SECONDS);
  });
});

// ------------------------------------------------------------------ caller id and capacity

describe("caller ID, number series and call capacity", () => {
  it("no valid caller ID pauses the campaign (NO_CALLER_ID) and alerts the owner", async () => {
    const c = await company("No caller id");
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id, { voice: true });
    // Only a promotional (140) number and a service number not declared for AI calls.
    await db.withOrg(c.orgId, async (tx) => {
      await tx.phoneNumber.create({
        data: {
          organizationId: c.orgId,
          e164: `+911400${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`,
          purpose: "OUTBOUND_PROMOTIONAL",
          series: "SERIES_140",
          provider: "FAKE",
          a2pDeclaredAt: new Date(),
        },
      });
      await tx.phoneNumber.create({
        data: {
          organizationId: c.orgId,
          e164: fakePhone(),
          purpose: "OUTBOUND_SERVICE",
          series: "MOBILE",
          provider: "FAKE",
        },
      });
    });
    const r = await tick(c, camp.id, ist("2026-12-07T10:00"));
    expect(r).toMatchObject({ claimed: 0, waiting: "NO_CALLER_ID" });
    const after = await db.withOrg(c.orgId, (tx) =>
      tx.campaign.findUniqueOrThrow({ where: { id: camp.id } }),
    );
    expect(after.status).toBe("PAUSED");
    expect(after.pausedReason).toBe("NO_CALLER_ID");
    const alerts = await db.withOrg(c.orgId, (tx) =>
      tx.inAppNotification.count({ where: { userId: c.ownerId, link: { contains: camp.id } } }),
    );
    expect(alerts).toBeGreaterThan(0);
    // Nothing was called.
    const calls = await db.withOrg(c.orgId, (tx) => tx.call.count({ where: { contactId: a.id } }));
    expect(calls).toBe(0);
  });

  it("a number in the wrong series is refused by the database and by the dialler", async () => {
    const c = await company("Series");
    await expect(
      db.withOrg(c.orgId, (tx) =>
        tx.phoneNumber.create({
          data: {
            organizationId: c.orgId,
            e164: fakePhone(),
            purpose: "OUTBOUND_PROMOTIONAL",
            series: "MOBILE",
            provider: "FAKE",
            a2pDeclaredAt: new Date(),
          },
        }),
      ),
    ).rejects.toThrow();
    // A service call that someone points at a promotional number is not dialled.
    const promo = await db.withOrg(c.orgId, (tx) =>
      tx.phoneNumber.create({
        data: {
          organizationId: c.orgId,
          e164: `+911400${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`,
          purpose: "OUTBOUND_PROMOTIONAL",
          series: "SERIES_140",
          provider: "FAKE",
          a2pDeclaredAt: new Date(),
        },
      }),
    );
    await serviceNumber(c);
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id, { voice: true });
    await tick(c, camp.id, ist("2026-12-07T10:00"));
    const [e] = await enrollments(c, camp.id);
    await db.withOrg(c.orgId, (tx) =>
      tx.call.update({ where: { id: e!.callId! }, data: { phoneNumberId: promo.id } }),
    );
    await companyClockAt(c, 12, 0);
    const before = rooms.dialled.length;
    expect((await runDial(c, e!.callId!)).failureReason).toBe("NO_CALLING_NUMBER");
    expect(rooms.dialled.length).toBe(before);

    // On the real phone network a test (FAKE) number is never used: not dialled, no fallback.
    const b = await person(c, "Real network");
    const camp2 = await campaign(c, (await listOf(c, [b.id])).id, { voice: true });
    // Back to the real clock first: the 12:00 company clock above would shift this 10:00
    // pick out of the calling window at some hours of the day (the test failed after 13:00).
    await resetCompanyClock(c);
    await tick(c, camp2.id, ist("2026-12-07T10:00"));
    const [e2] = await enrollments(c, camp2.id);
    await companyClockAt(c, 12, 0);
    rooms.dialsRealPhones = true;
    try {
      expect((await runDial(c, e2!.callId!)).failureReason).toBe("NO_CALLING_NUMBER");
      expect(rooms.dialled.length).toBe(before);
    } finally {
      rooms.dialsRealPhones = false;
    }

    // The voice advisor is off: the agent would hang up as soon as they answer, so no dial.
    await db.withOrg(c.orgId, (tx) =>
      tx.advisorSettings.update({ where: { organizationId: c.orgId }, data: { voiceMode: "OFF" } }),
    );
    const d = await person(c, "Voice off");
    const camp3 = await campaign(c, (await listOf(c, [d.id])).id, { voice: true });
    await resetCompanyClock(c);
    await tick(c, camp3.id, ist("2026-12-07T10:00"));
    const [e3] = await enrollments(c, camp3.id);
    await companyClockAt(c, 12, 0);
    expect((await runDial(c, e3!.callId!)).failureReason).toBe("NOT_DIALLED:VOICE_OFF");
    expect(rooms.dialled.length).toBe(before);
  });

  it("company and per-number concurrency, per-minute and daily caps limit new calls", async () => {
    const c = await company("Caps");
    await serviceNumber(c);
    const people = await Promise.all([1, 2, 3, 4, 5].map((i) => person(c, `P${i}`)));
    const camp = await campaign(
      c,
      (
        await listOf(
          c,
          people.map((p) => p.id),
        )
      ).id,
      {
        voice: true,
        perMinute: 60,
      },
    );
    await db.withOrg(c.orgId, (tx) =>
      tx.outboundSettings.update({
        where: { organizationId: c.orgId },
        data: { maxConcurrentCalls: 3, maxConcurrentPerNumber: 2, callsPerMinutePerNumber: 10 },
      }),
    );
    // Two live calls at most on the one number.
    expect((await tick(c, camp.id, ist("2026-12-07T10:00"))).called).toBe(2);
    expect((await tick(c, camp.id, ist("2026-12-07T10:01"))).called).toBe(0);
    // One ends: one more may start.
    const live = (await enrollments(c, camp.id)).filter((e) => e.callId);
    await db.withOrg(c.orgId, async (tx) => {
      await endCall(tx, live[0]!.callId!, "COMPLETED", { failureReason: null });
      await campaignCallEnded(tx, live[0]!.callId!);
    });
    expect((await tick(c, camp.id, ist("2026-12-07T10:02"))).called).toBe(1);
    // The per-minute cap: with plenty of concurrency, 2 calls a minute per number.
    await db.withOrg(c.orgId, async (tx) => {
      await tx.outboundSettings.update({
        where: { organizationId: c.orgId },
        data: { maxConcurrentCalls: 10, maxConcurrentPerNumber: 10, callsPerMinutePerNumber: 2 },
      });
      for (const e of (await enrollments(c, camp.id)).filter((x) => x.callId)) {
        await endCall(tx, e.callId!, "COMPLETED", { failureReason: null });
      }
    });
    // Calls were created moments ago (real clock): the minute's budget is already used.
    expect((await tick(c, camp.id, ist("2026-12-07T10:03"))).called).toBe(0);
    // The daily cap per number.
    await db.withOrg(c.orgId, (tx) =>
      tx.outboundSettings.update({
        where: { organizationId: c.orgId },
        data: { callsPerMinutePerNumber: 30, dailyCapPerNumber: 3 },
      }),
    );
    expect((await tick(c, camp.id, ist("2026-12-07T10:04"))).called).toBe(0);
  });
});

// ------------------------------------------------------------------ retries and stuck calls

describe("retries and stuck calls", () => {
  it("no answer is retried 4 hours later inside the window; the third failure ends it", async () => {
    const c = await company("Retries");
    await serviceNumber(c);
    const a = await person(c);
    const camp = await campaign(c, (await listOf(c, [a.id])).id, { voice: true });
    // The per-minute cap counts real minutes; this test is about retry timing.
    await db.withOrg(c.orgId, (tx) =>
      tx.outboundSettings.update({
        where: { organizationId: c.orgId },
        data: { callsPerMinutePerNumber: 30 },
      }),
    );
    const noAnswer = async (base: Date) => {
      expect((await tick(c, camp.id, base)).called).toBe(1);
      const [e] = await enrollments(c, camp.id);
      await db.withOrg(c.orgId, async (tx) => {
        await endCall(tx, e!.callId!, "NO_ANSWER", { at: base });
        await campaignCallEnded(tx, e!.callId!);
      });
      return (await enrollments(c, camp.id))[0]!;
    };
    const first = await noAnswer(ist("2026-12-07T10:00"));
    expect(first).toMatchObject({ status: "SCHEDULED", attempts: 1, reason: "NO_ANSWER" });
    expect(first.nextAttemptAt).toEqual(ist("2026-12-07T14:00"));
    // Too early for the retry: nobody is called.
    expect((await tick(c, camp.id, ist("2026-12-07T13:59"))).claimed).toBe(0);
    // Second no answer at 18:00: 22:00 is after the window, so the retry waits for 09:00.
    const second = await noAnswer(ist("2026-12-07T18:00"));
    expect(second.nextAttemptAt).toEqual(ist("2026-12-08T09:00"));
    const third = await noAnswer(ist("2026-12-08T09:00"));
    expect(third).toMatchObject({ status: "FAILED", attempts: 3 });
  });

  it("an enrollment in progress for over 15 minutes with no live call is released", async () => {
    const c = await company("Stuck");
    const people = [await person(c, "A"), await person(c, "B")];
    const camp = await campaign(
      c,
      (
        await listOf(
          c,
          people.map((p) => p.id),
        )
      ).id,
    );
    await enrollAudience(db, c.orgId, camp.id);
    const [e1, e2] = await enrollments(c, camp.id);
    // A worker took both and stopped: one 20 minutes ago (stuck), one just now (still working).
    await rawSql(
      c,
      `UPDATE campaign_enrollments SET status = 'IN_PROGRESS', attempts = 1,
              started_at = now() - interval '20 minutes' WHERE id = $1::uuid`,
      e1!.id,
    );
    await rawSql(
      c,
      `UPDATE campaign_enrollments SET status = 'IN_PROGRESS', attempts = 1, started_at = now()
        WHERE id = $1::uuid`,
      e2!.id,
    );
    expect(await releaseStuckEnrollments(db)).toBeGreaterThanOrEqual(1);
    const after = await enrollments(c, camp.id);
    expect(after.find((e) => e.id === e1!.id)).toMatchObject({
      status: "SCHEDULED",
      reason: "STUCK",
    });
    expect(after.find((e) => e.id === e2!.id)!.status).toBe("IN_PROGRESS");
    // After the attempt limit, a stuck enrollment fails instead.
    await rawSql(
      c,
      `UPDATE campaign_enrollments SET status = 'IN_PROGRESS', attempts = 3,
              started_at = now() - interval '20 minutes' WHERE id = $1::uuid`,
      e1!.id,
    );
    await releaseStuckEnrollments(db);
    expect((await enrollments(c, camp.id)).find((e) => e.id === e1!.id)).toMatchObject({
      status: "FAILED",
      reason: "STUCK",
    });
  });
});

// ------------------------------------------------------------------ journeys and the hub

describe("journey limit and hub priority", () => {
  it("a contact is in at most N journeys; a higher priority journey replaces the lowest", async () => {
    const c = await company("Journey limit");
    const a = await person(c);
    const journeys = await db.withOrg(c.orgId, async (tx) => {
      await tx.outboundSettings.update({
        where: { organizationId: c.orgId },
        data: { maxJourneysPerContact: 2 },
      });
      const out = [];
      for (const [name, priority] of [
        ["Low", 10],
        ["Middle", 50],
        ["Also low", 5],
        ["High", 90],
      ] as const) {
        const j = await tx.journey.create({
          data: { organizationId: c.orgId, name, trigger: "LEAD_CAPTURED", priority, status: "ON" },
        });
        const v = await createJourneyVersion(
          tx,
          j,
          [{ id: "wait", type: "WAIT", minutes: 60 }],
          ["REPLIED"],
          c.ownerId,
          SYSTEM_ACTOR,
        );
        out.push(await tx.journey.findUniqueOrThrow({ where: { id: v.journeyId } }));
      }
      return out;
    });
    const enter = (i: number) =>
      db.withOrg(c.orgId, (tx) =>
        enterJourney(tx, journeys[i]!, {
          contactId: a.id,
          triggerKey: `lead:${a.id}`,
          context: {},
          now: ist("2026-12-07T10:00"),
        }),
      );
    expect(await enter(0)).toBe("ENROLLED");
    expect(await enter(1)).toBe("ENROLLED");
    expect(await enter(2)).toBe("LIMIT"); // lower than both
    expect(await enter(3)).toBe("ENROLLED"); // replaces "Low"
    const active = await db.withOrg(c.orgId, (tx) =>
      tx.journeyEnrollment.findMany({ where: { contactId: a.id } }),
    );
    expect(active.filter((e) => e.status === "ACTIVE")).toHaveLength(2);
    expect(active.find((e) => e.journeyId === journeys[0]!.id)).toMatchObject({
      status: "EXITED",
      exitReason: "REPLACED_BY_PRIORITY",
    });
  });

  it("campaign messages never delay a one-to-one service message", async () => {
    const c = await company("Priority");
    const people = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => person(c, `P${i}`)));
    // Inside the window: the most recent 12:00 India time (messages are due at once).
    const nowIst = new Date(Date.now() + 330 * 60_000);
    const sinceNoon = (nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes() - 12 * 60 + 1440) % 1440;
    const base = new Date(Date.now() - sinceNoon * 60_000 - 60_000);
    const camp = await campaign(
      c,
      (
        await listOf(
          c,
          people.slice(0, 5).map((p) => p.id),
        )
      ).id,
      {
        startAt: base,
      },
    );
    // Five campaign messages are queued first...
    expect((await tick(c, camp.id, base)).sent).toBe(5);
    // ...then a one-to-one service message.
    const service = await db.withOrg(c.orgId, (tx) =>
      sendNotification(
        tx,
        {
          organizationId: c.orgId,
          recipient: { type: "CONTACT", contactId: people[5]!.id },
          purpose: "SERVICE",
          templateKey: "enquiry_received",
          variables: { project: "Sunrise Heights" },
          channels: ["EMAIL"],
          idempotencyKey: `one-to-one:${randomUUID()}`,
          now: new Date(base.getTime() + 60_000),
        },
        hub,
      ),
    );
    expect(service.message.status).toBe("QUEUED");
    const due = await db.prisma.$queryRaw<Array<{ organization_id: string; message_id: string }>>`
      SELECT * FROM notify_due_messages(${100_000}::int)`;
    const mine = due.filter((d) => d.organization_id === c.orgId).map((d) => d.message_id);
    const bulk = await db.withOrg(c.orgId, (tx) =>
      tx.message.findMany({ where: { priority: "BULK" }, select: { id: true } }),
    );
    expect(bulk).toHaveLength(5);
    // The service message comes before every campaign message, although it is newer.
    expect(mine.indexOf(service.message.id)).toBeGreaterThanOrEqual(0);
    for (const b of bulk) {
      expect(mine.indexOf(b.id)).toBeGreaterThan(mine.indexOf(service.message.id));
    }
  });
});

// ------------------------------------------------------------------ many campaigns

describe("the worker visits every active campaign", () => {
  it("more than one page of campaigns: all of them are processed in one pass", async () => {
    const c = await company("Many campaigns");
    const empty = await listOf(c, []);
    await db.withOrg(c.orgId, (tx) =>
      tx.campaign.createMany({
        data: Array.from({ length: 55 }, (_, i) => ({
          organizationId: c.orgId,
          name: `Empty ${i}`,
          purpose: "SERVICE" as const,
          serviceReason: "Follow-up of the customer's own enquiry",
          channels: ["EMAIL" as const],
          variants: [{ key: "A", percent: 100, templateKey: "enquiry_received" }],
          audienceId: empty.id,
          startAt: new Date(Date.now() - 3_600_000),
          allowedDays: [0, 1, 2, 3, 4, 5, 6],
          createdByUserId: c.ownerId,
          approvedByUserId: c.ownerId,
          approvedAt: new Date(),
          status: "RUNNING" as const,
        })),
      }),
    );
    await runCampaignTick({ db, hub, logger: testLogger().logger });
    const left = await db.withOrg(c.orgId, (tx) =>
      tx.campaign.count({ where: { status: { in: ["SCHEDULED", "RUNNING"] } } }),
    );
    expect(left).toBe(0);
  });
});

// ------------------------------------------------------------------ 10,000 contacts

describe.skipIf(!SLOW)("slow: a 10,000-contact campaign", () => {
  it("two worker copies finish it: every enrollment final, nobody messaged twice", async () => {
    // This test checks correctness under load, not speed: shared CI machines can be several
    // times slower than a laptop, so its ticks get a longer transaction limit.
    const slowDb = createTestDb({ transactionTimeoutMs: 60_000 });
    const tick = (c: Company, campaignId: string, base: Date) =>
      tickCampaign(slowDb, c.orgId, campaignId, { hub, base, tickMs: 60_000 });
    const c = await company("Ten thousand");
    const N = 10_000;
    const tag = `bulk-${randomUUID().slice(0, 6)}`;
    const audience = await db.withOrg(c.orgId, async (tx) => {
      for (let i = 0; i < N; i += 2_000) {
        await tx.contact.createMany({
          data: Array.from({ length: Math.min(2_000, N - i) }, (_, k) => ({
            organizationId: c.orgId,
            name: `Bulk ${i + k}`,
            tags: [tag],
            ownerUserId: c.ownerId,
          })),
        });
      }
      const ids = (
        await tx.contact.findMany({ where: { tags: { has: tag } }, select: { id: true } })
      ).map((r) => r.id);
      for (let i = 0; i < ids.length; i += 2_000) {
        const page = ids.slice(i, i + 2_000);
        await tx.contactEmail.createMany({
          data: page.map((contactId, k) => ({
            organizationId: c.orgId,
            contactId,
            email: `bulk-${tag}-${i + k}@example.com`,
            isPrimary: true,
          })),
        });
        await tx.consentRecord.createMany({
          data: page.map((contactId) => ({
            organizationId: c.orgId,
            contactId,
            channel: "EMAIL" as const,
            purpose: "SERVICE" as const,
            status: "GRANTED" as const,
            source: "test",
            evidence: "test form",
            recordedAt: new Date("2026-01-01"),
          })),
        });
      }
      return tx.audience.create({
        data: {
          organizationId: c.orgId,
          name: "Everyone",
          kind: "FILTER",
          filter: { tag },
          createdByUserId: c.ownerId,
        },
      });
    });
    const camp = await campaign(c, audience.id, {
      startAt: ist("2026-12-07T09:00"),
      perMinute: 600,
    });

    const started = performance.now();
    let minute = ist("2026-12-07T09:00").getTime();
    for (let round = 0; round < 60; round++) {
      const base = new Date(minute);
      // Two worker copies run the same campaign at the same moment.
      const [r1, r2] = await Promise.all([tick(c, camp.id, base), tick(c, camp.id, base)]);
      if (r1.waiting === "DONE" || r2.waiting === "DONE") break;
      minute += 60_000;
    }
    const ms = Math.round(performance.now() - started);

    const status = await db.withOrg(c.orgId, (tx) =>
      tx.campaignEnrollment.groupBy({
        by: ["status"],
        where: { campaignId: camp.id },
        _count: { _all: true },
      }),
    );
    const counts = Object.fromEntries(status.map((s) => [s.status, s._count._all]));
    console.info(
      `[campaigns] 10,000-contact campaign finished in ${ms} ms: ${JSON.stringify(counts)}`,
    );
    expect(counts).toEqual({ COMPLETED: N });
    const dupes = await db.withOrg(
      c.orgId,
      (tx) =>
        tx.$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*) AS n FROM (
          SELECT contact_id FROM messages WHERE priority = 'BULK'
           GROUP BY contact_id HAVING count(*) > 1) d`,
    );
    expect(Number(dupes[0]!.n)).toBe(0);
    const messages = await db.withOrg(c.orgId, (tx) =>
      tx.message.count({ where: { priority: "BULK" } }),
    );
    expect(messages).toBe(N);
    const finished = await db.withOrg(c.orgId, (tx) =>
      tx.campaign.findUniqueOrThrow({ where: { id: camp.id } }),
    );
    expect(finished.status).toBe("COMPLETED");
    await slowDb.disconnect();
  }, 600_000);
});
