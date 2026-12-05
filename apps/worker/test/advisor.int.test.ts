/**
 * The AI advisor in the worker: an incoming WhatsApp message queues one AI turn, the advisor
 * tick answers it through the hub, project changes refresh the project's knowledge, and
 * every advisor handler can run twice without harm.
 */
import { randomUUID } from "node:crypto";
import { createRuleBasedModel } from "@eigen/agent";
import {
  createContact,
  type Db,
  installStarterTemplates,
  recordConsent,
  recordInbound,
  SYSTEM_ACTOR,
} from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone, seedCrmFixture } from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AdvisorWorkerDeps, createAdvisorHandlers, runAdvisorTick } from "../src/advisor.ts";
import type { EventHandler } from "../src/handlers/types.ts";
import { createAdvisorDeps } from "../src/worker.ts";
import { testLogger, testNotifyDeps, testWorkerEnv } from "./helpers.ts";

let db: Db;
let orgId: string;
let deps: AdvisorWorkerDeps;
let handlers: EventHandler[];
const handler = (name: string, type: string) =>
  handlers.find((h) => h.name === name && h.eventType === type)!;

beforeAll(async () => {
  db = createTestDb();
  const org = await createTestOrganization(db, "Worker Advisor");
  orgId = org.organization.id;
  await seedCrmFixture(db, orgId, org.owner.id);
  await db.withOrg(orgId, async (tx) => {
    await installStarterTemplates(tx, orgId, { approveForLocalUse: true });
    await tx.advisorSettings.update({
      where: { organizationId: orgId },
      data: { whatsappMode: "AI_REPLIES" },
    });
  });
  const notify = testNotifyDeps(db, { send: async () => undefined });
  deps = createAdvisorDeps(
    testWorkerEnv(),
    db,
    testLogger().logger,
    notify,
    createRuleBasedModel(),
  );
  handlers = createAdvisorHandlers(deps);
});
afterAll(async () => db?.disconnect());

async function inbound(text: string) {
  return db.withOrg(orgId, async (tx) => {
    const phone = fakePhone();
    const contact = await createContact(
      tx,
      orgId,
      { name: "Kiran", phones: [{ e164: phone, isPrimary: true }] },
      SYSTEM_ACTOR,
    );
    await recordConsent(
      tx,
      orgId,
      {
        contactId: contact.id,
        channel: "WHATSAPP",
        purpose: "SERVICE",
        status: "GRANTED",
        source: "test",
        evidence: "test",
        recordedAt: new Date("2026-01-01"),
      },
      SYSTEM_ACTOR,
    );
    const connection = await tx.channelConnection.findFirstOrThrow({
      where: { channel: "WHATSAPP" },
    });
    const result = await recordInbound(tx, {
      organizationId: orgId,
      connection,
      channel: "WHATSAPP",
      from: phone,
      text,
      providerMessageId: randomUUID(),
      at: new Date(),
    });
    return { ...result, tx: undefined };
  });
}

describe("advisor in the worker", () => {
  it("queues one turn per WhatsApp message and answers it through the hub", async () => {
    const r = await inbound("Show me 2 bhk flats");
    const event = {
      id: randomUUID(),
      organizationId: orgId,
      userId: null,
      type: "message.received",
      attempts: 1,
      createdAt: new Date(),
    };
    const payload = {
      messageId: r.message.id,
      contactId: r.contactId,
      conversationId: r.message.conversationId!,
      channel: "WHATSAPP" as const,
      newContact: false,
    };
    const run = () =>
      db.withOrg(orgId, (tx) =>
        handler("advisor.inbound", "message.received").handle({
          tx,
          event,
          payload,
          logger: testLogger().logger,
        } as never),
      );
    await run();
    await run(); // runs twice: still one turn
    const turns = await db.withOrg(orgId, (tx) =>
      tx.advisorTurn.findMany({ where: { session: { conversationId: payload.conversationId } } }),
    );
    expect(turns).toHaveLength(1);

    // Queued turns of every company are taken oldest first, a few per pass.
    const turnStatus = () =>
      db.withOrg(orgId, (tx) =>
        tx.advisorTurn.findUniqueOrThrow({ where: { id: turns[0]!.id }, select: { status: true } }),
      );
    let answered = 0;
    for (let i = 0; i < 50 && (await turnStatus()).status === "PENDING"; i++) {
      const tick = await runAdvisorTick(deps);
      answered += tick.turns;
      if (tick.turns === 0) break;
    }
    expect(answered).toBeGreaterThanOrEqual(1);
    expect((await turnStatus()).status).toBe("DONE");
    const reply = await db.withOrg(orgId, (tx) =>
      tx.message.findFirst({ where: { idempotencyKey: `advisor-reply:${turns[0]!.id}` } }),
    );
    expect(reply?.channel).toBe("WHATSAPP");
    expect(reply?.bodyText).toMatch(/AI/);
    // A second tick does not answer again.
    await runAdvisorTick(deps);
    expect(
      await db.withOrg(orgId, (tx) =>
        tx.message.count({ where: { idempotencyKey: `advisor-reply:${turns[0]!.id}` } }),
      ),
    ).toBe(1);
  });

  it("refreshes and indexes a project's knowledge when the project changes (twice is harmless)", async () => {
    const project = await db.withOrg(orgId, (tx) => tx.project.findFirstOrThrow());
    const event = {
      id: randomUUID(),
      organizationId: orgId,
      userId: null,
      type: "project.updated",
      attempts: 1,
      createdAt: new Date(),
    };
    const run = () =>
      db.withOrg(orgId, (tx) =>
        handler("advisor.project-knowledge", "project.updated").handle({
          tx,
          event,
          payload: { projectId: project.id, changedFields: ["amenities"] },
          logger: testLogger().logger,
        } as never),
      );
    await run();
    await run();
    // The tick indexes a few sources per pass across all companies (other test files leave
    // pending ones in the shared test database), so run it until this project's turn comes.
    const statusOf = () =>
      db.withOrg(orgId, (tx) =>
        tx.knowledgeSource.findFirst({
          where: { projectId: project.id },
          select: { status: true },
        }),
      );
    for (let i = 0; i < 100 && (await statusOf())?.status !== "INDEXED"; i++) {
      if ((await runAdvisorTick(deps)).indexed === 0) break;
    }
    const sources = await db.withOrg(orgId, (tx) =>
      tx.knowledgeSource.findMany({ where: { projectId: project.id }, include: { chunks: true } }),
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]!.status).toBe("INDEXED");
    expect(sources[0]!.chunks.length).toBeGreaterThan(0);
  });

  it("indexes a new FAQ once, however often the event runs", async () => {
    const source = await db.withOrg(orgId, (tx) =>
      tx.knowledgeSource.create({
        data: {
          organizationId: orgId,
          kind: "FAQ",
          title: "Pets",
          question: "Are pets allowed?",
          answer: "Yes, pets are allowed in all towers.",
        },
      }),
    );
    const event = {
      id: randomUUID(),
      organizationId: orgId,
      userId: null,
      type: "knowledge.source_created",
      attempts: 1,
      createdAt: new Date(),
    };
    const run = () =>
      db.withOrg(orgId, (tx) =>
        handler("advisor.knowledge-index", "knowledge.source_created").handle({
          tx,
          event,
          payload: { sourceId: source.id, kind: "FAQ" },
          logger: testLogger().logger,
        } as never),
      );
    await run();
    await run();
    const chunks = await db.withOrg(orgId, (tx) =>
      tx.knowledgeChunk.findMany({ where: { sourceId: source.id } }),
    );
    expect(chunks).toHaveLength(1);
    const indexed = await db.withOrg(orgId, (tx) =>
      tx.knowledgeSource.findUniqueOrThrow({ where: { id: source.id } }),
    );
    expect(indexed.status).toBe("INDEXED");
  });
});
