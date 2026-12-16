/**
 * Calls whose end the voice agent never reports (the agent process stopped right after the
 * caller hung up, or its report was lost): the call must still be finished and the after-call
 * summary written. Two safety nets: LiveKit's "caller left" webhook, and the stuck-call sweep
 * for calls with no change for STALE_CALL_MINUTES. A report that arrives late changes nothing.
 */
import { randomUUID } from "node:crypto";
import {
  createRuleBasedModel,
  fakeVoiceRooms,
  type FakeVoiceRooms,
  judgeCall,
  runAfterCall,
  type ModelAdapter,
} from "@eigen/agent";
import { type Db, endCall } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { EventHandler } from "../src/handlers/types.ts";
import {
  createVoiceHandlers,
  runVoiceTick,
  STALE_CALL_MINUTES,
  UNANSWERED_CALL_MINUTES,
  type VoiceWorkerDeps,
} from "../src/voice.ts";
import { createAdvisorDeps } from "../src/worker.ts";
import { testLogger, testNotifyDeps, testWorkerEnv } from "./helpers.ts";

let db: Db;
let orgId: string;
let rooms: FakeVoiceRooms;
let deps: VoiceWorkerDeps;
let webhook: EventHandler;
let workerLog: string[];
const MINUTE = 60_000;

beforeAll(async () => {
  db = createTestDb();
  orgId = (await createTestOrganization(db, "Worker Voice")).organization.id;
  const notify = testNotifyDeps(db, { send: async () => undefined });
  const advisor = createAdvisorDeps(
    testWorkerEnv(),
    db,
    testLogger().logger,
    notify,
    createRuleBasedModel(),
  );
  rooms = fakeVoiceRooms();
  const log = testLogger();
  workerLog = log.lines;
  deps = { engine: advisor.engine, rooms, removeFile: null, logger: log.logger };
  webhook = createVoiceHandlers(deps).find((h) => h.name === "voice.webhook")!;
});
afterAll(async () => db?.disconnect());

/** An answered call in progress with a short transcript; `quietFor` = time since its last change. */
async function callInProgress(quietFor = 0) {
  const last = new Date(Date.now() - quietFor);
  const started = new Date(last.getTime() - 3 * MINUTE);
  return db.withOrg(orgId, async (tx) => {
    const call = await tx.call.create({
      data: {
        organizationId: orgId,
        direction: "INBOUND",
        mode: "PHONE",
        status: "IN_PROGRESS",
        fromNumber: "+919000012345",
        toNumber: "+919000098001",
        roomName: `call-${randomUUID()}`,
        startedAt: started,
        answeredAt: started,
        languages: ["en"],
        createdAt: started,
        // The updated_at trigger runs on UPDATE only: a new row keeps this time.
        updatedAt: last,
      },
    });
    const lines = [
      ["AGENT", "Hello! This is the AI assistant for Test Realty. This call may be recorded."],
      ["CALLER", "I want a 2 BHK in Baner."],
      ["AGENT", "Sure, I have noted a 2 BHK in Baner."],
    ] as const;
    for (const [seq, [speaker, text]] of lines.entries()) {
      await tx.callTurn.create({
        data: {
          organizationId: orgId,
          callId: call.id,
          seq: seq + 1,
          speaker,
          text,
          atMs: seq * 4000,
        },
      });
    }
    return call;
  });
}

const load = (id: string) =>
  db.withOrg(orgId, (tx) => tx.call.findUniqueOrThrow({ where: { id } }));

/** After-call errors for this call are logged, not thrown: show them in the failure. */
const noWorkerErrors = (callId: string) =>
  expect(workerLog.filter((l) => l.includes(callId))).toEqual([]);

/**
 * The worker ticks every few seconds and each tick takes the oldest ended calls first; other
 * test files share this database, so this call may wait a few ticks behind theirs.
 */
async function tickUntilAfterCallDone(callId: string) {
  for (let i = 0; i < 30; i++) {
    if ((await load(callId)).afterCallDoneAt) return;
    await runVoiceTick(deps);
  }
}

const endedEvents = (id: string) =>
  db.withOrg(orgId, (tx) =>
    tx.outboxEvent.count({
      where: { type: "call.ended", payload: { path: ["callId"], equals: id } },
    }),
  );

/** An outbound AI call still ringing (nobody answered) that started `ago` milliseconds ago. */
async function callRinging(ago: number) {
  const started = new Date(Date.now() - ago);
  return db.withOrg(orgId, (tx) =>
    tx.call.create({
      data: {
        organizationId: orgId,
        direction: "OUTBOUND",
        mode: "PHONE",
        status: "RINGING",
        fromNumber: "+919000098002",
        toNumber: "+919000012399",
        roomName: `call-${randomUUID()}`,
        providerCallId: `fake-sip-${randomUUID()}`,
        startedAt: started,
        createdAt: started,
        updatedAt: started,
      },
    }),
  );
}

describe("a call nobody answers", () => {
  it("ends as no answer after the ringing time, even when the network never reports it", async () => {
    const old = await callRinging((UNANSWERED_CALL_MINUTES + 1) * MINUTE);
    const fresh = await callRinging(20_000);
    await runVoiceTick(deps);
    const ended = await load(old.id);
    expect(ended).toMatchObject({ status: "NO_ANSWER", failureReason: "RING_TIMEOUT" });
    expect(ended.endedAt).not.toBeNull();
    expect(rooms.closed).toContain(old.roomName);
    expect(await endedEvents(old.id)).toBe(1);
    // A call that is still ringing within the time is left alone.
    expect((await load(fresh.id)).status).toBe("RINGING");
    // Running again changes nothing.
    await runVoiceTick(deps);
    expect(await endedEvents(old.id)).toBe(1);
  });
});

describe("a call whose end is never reported", () => {
  it("is finished by the stuck-call sweep, and the after-call summary is written", async () => {
    const stuck = await callInProgress((STALE_CALL_MINUTES + 5) * MINUTE);
    const active = await callInProgress(2 * MINUTE);

    await runVoiceTick(deps);
    const swept = await load(stuck.id);
    expect(swept.status).toBe("COMPLETED");
    expect(swept.failureReason).toBe("STALE");
    expect(swept.endedAt).not.toBeNull();

    await tickUntilAfterCallDone(stuck.id);
    noWorkerErrors(stuck.id);
    const done = await load(stuck.id);
    expect(done.afterCallDoneAt).not.toBeNull();
    expect(done.summary).toBeTruthy();
    expect(rooms.closed).toContain(stuck.roomName);
    expect(await endedEvents(stuck.id)).toBe(1);
    // A call that is still going is left alone.
    expect((await load(active.id)).status).toBe("IN_PROGRESS");

    // The agent's report arrives late: nothing changes, nothing is announced twice.
    const late = await db.withOrg(orgId, (tx) => endCall(tx, stuck.id, "COMPLETED"));
    expect(late).toBeNull();
    await runVoiceTick(deps);
    const after = await load(stuck.id);
    expect(after.failureReason).toBe("STALE");
    expect(after.afterCallDoneAt).toEqual(done.afterCallDoneAt);
    expect(after.summary).toBe(done.summary);
    expect(await endedEvents(stuck.id)).toBe(1);
  });

  it("is finished at once when LiveKit reports that the caller left, and the summary is written", async () => {
    const call = await callInProgress(10_000);
    const row = await db.withOrg(orgId, (tx) =>
      tx.callWebhookEvent.create({
        data: {
          organizationId: orgId,
          source: "LIVEKIT",
          callId: call.id,
          bodyHash: randomUUID(),
          payload: {
            event: "participant_left",
            room: call.roomName,
            participantIdentity: "sip-caller",
            participantKind: "SIP",
          },
        },
      }),
    );
    const handle = () =>
      db.withOrg(orgId, (tx) =>
        webhook.handle({
          tx,
          event: {
            id: randomUUID(),
            organizationId: orgId,
            userId: null,
            type: "call.webhook_received",
            attempts: 0,
            createdAt: new Date(),
          },
          payload: { webhookId: row.id },
          logger: testLogger().logger,
        } as never),
      );
    await handle();
    await handle(); // runs twice: still one end

    expect((await load(call.id)).status).toBe("COMPLETED");
    expect(await endedEvents(call.id)).toBe(1);
    await tickUntilAfterCallDone(call.id);
    noWorkerErrors(call.id);
    const done = await load(call.id);
    expect(done.afterCallDoneAt).not.toBeNull();
    expect(done.summary).toBeTruthy();
  });
});

describe("the after-call record", () => {
  it("is written in English for the team, even when the company and the call are in Hindi", async () => {
    const call = await callInProgress(0);
    await db.withOrg(orgId, (tx) => endCall(tx, call.id, "COMPLETED"));
    await db.withOrg(orgId, (tx) =>
      tx.organization.update({ where: { id: orgId }, data: { defaultLocale: "hi" } }),
    );
    const systems: string[] = [];
    const model: ModelAdapter = {
      name: "test:after-call",
      async generate(req) {
        systems.push(req.system ?? "");
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                summary: "The caller wants a 2 BHK in Baner.",
                nextStep: "Call back with options.",
                outcome: "QUALIFIED",
              }),
            },
          ],
          stopReason: "end_turn",
          usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
          model: "test:after-call",
        };
      },
    };
    try {
      expect(await runAfterCall({ ...deps.engine, model }, orgId, call.id)).toBe("DONE");
    } finally {
      await db.withOrg(orgId, (tx) =>
        tx.organization.update({ where: { id: orgId }, data: { defaultLocale: "en" } }),
      );
    }
    expect(systems).toHaveLength(1);
    expect(systems[0]).toContain("sentences in English");
    expect(systems[0]).not.toMatch(/sentences in hi\b/);
    expect((await load(call.id)).summary).toBe("The caller wants a 2 BHK in Baner.");
  });
});

describe("a call only a machine answered", () => {
  it("is recorded as not reached, with no model record and no call-back task", async () => {
    const owner = await db.withOrg(orgId, (tx) =>
      tx.membership.findFirstOrThrow({ where: { role: "OWNER" } }),
    );
    const call = await db.withOrg(orgId, async (tx) => {
      const contact = await tx.contact.create({
        data: { organizationId: orgId, name: "Voicemail Test", ownerUserId: owner.userId },
      });
      const started = new Date(Date.now() - 2 * MINUTE);
      const c = await tx.call.create({
        data: {
          organizationId: orgId,
          contactId: contact.id,
          direction: "OUTBOUND",
          mode: "PHONE",
          status: "IN_PROGRESS",
          fromNumber: "+919000098002",
          toNumber: "+919000012398",
          roomName: `call-${randomUUID()}`,
          startedAt: started,
          answeredAt: started,
          languages: ["en"],
          createdAt: started,
        },
      });
      const lines = [
        ["AGENT", "Hello! This is the AI assistant for Test Realty."],
        ["CALLER", "The person you're trying to reach is not available."],
        ["CALLER", "At the tone. Please record your message."],
      ] as const;
      for (const [seq, [speaker, text]] of lines.entries()) {
        await tx.callTurn.create({
          data: {
            organizationId: orgId,
            callId: c.id,
            seq: seq + 1,
            speaker,
            text,
            atMs: seq * 3000,
          },
        });
      }
      return c;
    });
    await db.withOrg(orgId, (tx) => endCall(tx, call.id, "COMPLETED"));
    let asked = 0;
    const model: ModelAdapter = {
      name: "test:after-call",
      async generate() {
        asked += 1;
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                summary: "Reached voicemail.",
                nextStep: "Call the customer back.",
                outcome: "CALLBACK_REQUESTED",
              }),
            },
          ],
          stopReason: "end_turn",
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          model: "test:after-call",
        };
      },
    };
    expect(await runAfterCall({ ...deps.engine, model }, orgId, call.id)).toBe("DONE");
    expect(asked).toBe(0);
    const after = await load(call.id);
    expect(after.outcome).toBe("OTHER");
    expect(after.nextStep).toBeNull();
    const tasks = await db.withOrg(orgId, (tx) =>
      tx.crmTask.count({ where: { contactId: call.contactId! } }),
    );
    expect(tasks).toBe(0);
  });
});

describe("the call judge (ADR 0087)", () => {
  /** A model that answers like the judge: one known tag, one unknown, one at a missing line. */
  const judgeModel = (reply: string): ModelAdapter => ({
    name: "test:judge",
    async generate() {
      return {
        content: [{ type: "text", text: reply }],
        stopReason: "end_turn",
        usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
        model: "test:judge",
      };
    },
  });
  const tags = (org: string, callId: string) =>
    db.withOrg(org, (tx) =>
      tx.callReviewTag.findMany({ where: { callId }, orderBy: { tag: "asc" } }),
    );

  it("tags the call's lines, replaces its earlier review, and only its company sees it", async () => {
    const call = await callInProgress(0);
    await db.withOrg(orgId, (tx) => endCall(tx, call.id, "COMPLETED"));
    const reply = JSON.stringify({
      tags: [
        { tag: "UNNATURAL", line: 3, why: "Repeated the caller's words back like a form." },
        { tag: "HACK", line: 2, why: "x" },
        { tag: "PUSHY", line: 40, why: "no such line" },
      ],
      verdict: "Short call; the requirement was noted.",
    });
    const engine = { ...deps.engine, model: judgeModel(reply) };

    expect(await judgeCall(engine, orgId, call.id)).toBe("JUDGED");
    expect(await judgeCall(engine, orgId, call.id)).toBe("JUDGED"); // a second run replaces
    const saved = await tags(orgId, call.id);
    expect(saved.map((t) => [t.tag, t.turnSeq, t.reviewerUserId])).toEqual([
      ["AI_REVIEWED", null, null],
      ["AI_UNNATURAL", 3, null],
    ]);
    expect(saved[0]!.notes).toBe("Short call; the requirement was noted.");
    expect((await load(call.id)).modelMinor).toBeGreaterThan(0n);

    const other = (await createTestOrganization(db, "Worker Voice B")).organization.id;
    expect(await tags(other, call.id)).toEqual([]);
    // Another company's id finds nothing to judge.
    expect(await judgeCall(engine, other, call.id)).toBe("SKIPPED");
  });

  it("saves nothing when the reply is not the JSON asked for, and skips the rule-based model", async () => {
    const call = await callInProgress(0);
    await db.withOrg(orgId, (tx) => endCall(tx, call.id, "COMPLETED"));
    const engine = { ...deps.engine, model: judgeModel("Sorry, I can't.") };
    expect(await judgeCall(engine, orgId, call.id)).toBe("SKIPPED");
    expect(await judgeCall(deps.engine, orgId, call.id)).toBe("SKIPPED");
    expect(await tags(orgId, call.id)).toEqual([]);
  });
});
