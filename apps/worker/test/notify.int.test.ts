/**
 * The hub in the worker: what reaches a provider and what never does, retries, the circuit
 * breaker, fallback to the next allowed channel, webhook processing and site-visit messages.
 * Every provider is a spy: nothing leaves the machine.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createContact,
  type Db,
  emitEvent,
  installStarterTemplates,
  recordConsent,
  sendNotification,
  SYSTEM_ACTOR,
} from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone } from "@eigen/db/testing";
import type { EmailMessage, EmailSender } from "../src/email/sender.ts";
import { createHandlerRegistry } from "../src/handlers/index.ts";
import type { AdapterFactory, OutgoingMessage } from "../src/notify/adapters/index.ts";
import { ProviderError } from "../src/notify/adapters/index.ts";
import { CIRCUIT_FAILURE_LIMIT, deliverMessage } from "../src/notify/deliver.ts";
import { runNotifyTick } from "../src/notify/tick.ts";
import { processOutboxEvent } from "../src/outbox/process-event.ts";
import { testLogger, testNotifyDeps } from "./helpers.ts";

let db: Db;
let orgId: string;
const MONDAY_11 = new Date("2026-12-07T05:30:00Z");

/** Every call any adapter receives, from any connection. */
const calls: OutgoingMessage[] = [];
let behaviour: Partial<Record<string, "ok" | "retryable" | "permanent">> = {};
const spyAdapters: AdapterFactory = (connection) => ({
  provider: "SPY",
  async send(message) {
    calls.push(message);
    const b = behaviour[connection.channel] ?? "ok";
    if (b === "retryable") throw new ProviderError("DOWN", "provider down", true);
    if (b === "permanent") throw new ProviderError("REJECTED", "rejected", false);
    return { providerMessageId: `spy-${randomUUID()}` };
  },
  async submitTemplate(t) {
    return { providerTemplateId: `spy-${t.name}`, status: "APPROVED" };
  },
});
const platformSent: EmailMessage[] = [];
const platform: EmailSender = { send: async (m) => void platformSent.push(m) };
let clock = MONDAY_11;
const deps = () => testNotifyDeps(db, platform, { adapters: spyAdapters, now: () => clock });

beforeAll(async () => {
  db = createTestDb();
  orgId = (await createTestOrganization(db, "Worker Hub")).organization.id;
  await db.withOrg(orgId, async (tx) => {
    await installStarterTemplates(tx, orgId, { approveForLocalUse: true });
    for (const channel of ["WHATSAPP", "SMS", "EMAIL"] as const) {
      await tx.channelConnection.create({
        data: { organizationId: orgId, channel, provider: "FAKE", name: channel, settings: {} },
      });
    }
  });
});
afterAll(async () => db?.disconnect());
beforeEach(() => {
  calls.length = 0;
  behaviour = {};
  clock = MONDAY_11;
});

async function customer(consent: Array<["WHATSAPP" | "SMS" | "EMAIL", "SERVICE" | "MARKETING"]>) {
  return db.withOrg(orgId, async (tx) => {
    const c = await createContact(
      tx,
      orgId,
      {
        name: "Priya",
        phones: [{ e164: fakePhone(), isPrimary: true }],
        emails: [{ email: `priya-${randomUUID().slice(0, 8)}@example.com` }],
      },
      SYSTEM_ACTOR,
    );
    for (const [channel, purpose] of consent) {
      await recordConsent(
        tx,
        orgId,
        {
          contactId: c.id,
          channel,
          purpose,
          status: "GRANTED",
          source: "test",
          evidence: "test",
          recordedAt: new Date("2026-01-01"),
        },
        SYSTEM_ACTOR,
      );
    }
    return c;
  });
}

const queue = (contactId: string, extra: Partial<Parameters<typeof sendNotification>[1]> = {}) =>
  db.withOrg(orgId, (tx) =>
    sendNotification(tx, {
      organizationId: orgId,
      recipient: { type: "CONTACT", contactId },
      purpose: "SERVICE",
      templateKey: "enquiry_received",
      variables: { project: "Sunrise" },
      idempotencyKey: randomUUID(),
      now: clock,
      ...extra,
    }),
  );

const messageOf = (id: string) =>
  db.withOrg(orgId, (tx) => tx.message.findUniqueOrThrow({ where: { id } }));

describe("a blocked message never reaches a provider", () => {
  it("no adapter is called for messages blocked when queued or when checked again", async () => {
    const noConsent = await customer([]);
    const withdrawn = await customer([["WHATSAPP", "SERVICE"]]);
    const marketingNoConsent = await customer([["WHATSAPP", "SERVICE"]]);

    const blocked = await queue(noConsent.id);
    expect(blocked.message.status).toBe("BLOCKED");
    const marketing = await queue(marketingNoConsent.id, {
      purpose: "MARKETING",
      templateKey: "general_follow_up",
    });
    expect(marketing.message.status).toBe("BLOCKED");

    // Allowed when queued, then consent is withdrawn while it waits.
    const waiting = await queue(withdrawn.id);
    expect(waiting.message.status).toBe("QUEUED");
    await db.withOrg(orgId, (tx) =>
      recordConsent(
        tx,
        orgId,
        {
          contactId: withdrawn.id,
          channel: "WHATSAPP",
          purpose: "SERVICE",
          status: "WITHDRAWN",
          source: "test",
          evidence: "phone call",
        },
        SYSTEM_ACTOR,
      ),
    );
    for (const m of [blocked.message, marketing.message, waiting.message]) {
      await deliverMessage(deps(), orgId, m.id);
    }
    await runNotifyTick(deps(), undefined, { force: true });
    expect(calls.map((c) => c.messageId)).not.toContain(waiting.message.id);
    expect(calls.map((c) => c.messageId)).not.toContain(blocked.message.id);
    expect(calls.map((c) => c.messageId)).not.toContain(marketing.message.id);
    const after = await messageOf(waiting.message.id);
    expect(after.status).toBe("BLOCKED");
    expect(after.reasons).toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: "WITHDRAWN" })]),
    );
  });

  it("an allowed message reaches the provider once, with SENT and the provider id", async () => {
    const c = await customer([["WHATSAPP", "SERVICE"]]);
    const { message } = await queue(c.id);
    expect(await deliverMessage(deps(), orgId, message.id)).toBe("sent");
    expect(await deliverMessage(deps(), orgId, message.id)).toBe("not-due");
    expect(calls.filter((x) => x.messageId === message.id)).toHaveLength(1);
    const sent = await messageOf(message.id);
    expect(sent.status).toBe("SENT");
    expect(sent.providerMessageId).toMatch(/^spy-/);
    // Outside the 24-hour window WhatsApp needs the approved template with its parameters.
    expect(calls[0]!.whatsappTemplate).toMatchObject({ name: "enquiry_received", language: "en" });
    expect(calls[0]!.whatsappTemplate!.params).toContain("Sunrise");
  });
});

describe("provider failures", () => {
  it("retries a temporary failure with backoff, then succeeds", async () => {
    const c = await customer([["WHATSAPP", "SERVICE"]]);
    const { message } = await queue(c.id);
    behaviour.WHATSAPP = "retryable";
    expect(await deliverMessage(deps(), orgId, message.id)).toBe("retry");
    const waiting = await messageOf(message.id);
    expect(waiting.status).toBe("QUEUED");
    expect(waiting.nextAttemptAt!.getTime()).toBe(MONDAY_11.getTime() + 60_000);
    // Not due yet.
    expect(await deliverMessage(deps(), orgId, message.id)).toBe("not-due");
    behaviour.WHATSAPP = "ok";
    clock = new Date(MONDAY_11.getTime() + 61_000);
    expect(await deliverMessage(deps(), orgId, message.id)).toBe("sent");
    await db.withOrg(orgId, (tx) =>
      tx.channelConnection.updateMany({
        data: { consecutiveFailures: 0, circuitState: "CLOSED", pausedUntil: null },
      }),
    );
  });

  it("falls back from WhatsApp to SMS after a final failure, only when SMS is allowed", async () => {
    const smsOk = await customer([
      ["WHATSAPP", "SERVICE"],
      ["SMS", "SERVICE"],
    ]);
    const smsNo = await customer([["WHATSAPP", "SERVICE"]]);
    behaviour.WHATSAPP = "permanent";
    const vars = { amount: "5000000", due_date: "2026-12-10", unit: "B-402" };
    const a = await queue(smsOk.id, {
      templateKey: "payment_due_3d",
      variables: vars,
      channels: ["WHATSAPP", "SMS"],
    });
    const b = await queue(smsNo.id, {
      templateKey: "payment_due_3d",
      variables: vars,
      channels: ["WHATSAPP", "SMS"],
    });
    expect(await deliverMessage(deps(), orgId, a.message.id)).toBe("failed");
    expect(await deliverMessage(deps(), orgId, b.message.id)).toBe("failed");
    const fallbacks = await db.withOrg(orgId, (tx) =>
      tx.message.findMany({
        where: {
          idempotencyKey: { endsWith: ":fallback:WHATSAPP" },
          contactId: { in: [smsOk.id, smsNo.id] },
        },
      }),
    );
    const forOk = fallbacks.find((m) => m.contactId === smsOk.id)!;
    const forNo = fallbacks.find((m) => m.contactId === smsNo.id)!;
    expect(forOk).toMatchObject({ channel: "SMS", status: "QUEUED" });
    expect(forNo.status).toBe("BLOCKED");
    expect(await deliverMessage(deps(), orgId, forOk.id)).toBe("sent");
    expect(calls.find((c) => c.messageId === forOk.id)!.dlt).toMatchObject({ header: "EIGENX" });
    expect(calls.map((c) => c.messageId)).not.toContain(forNo.id);
  });

  it("the circuit breaker pauses a provider after repeated failures and alerts admins", async () => {
    behaviour.EMAIL = "retryable";
    const ids: string[] = [];
    for (let i = 0; i < CIRCUIT_FAILURE_LIMIT + 1; i++) {
      const c = await customer([["EMAIL", "SERVICE"]]);
      ids.push((await queue(c.id, { channels: ["EMAIL"] })).message.id);
    }
    for (const id of ids.slice(0, CIRCUIT_FAILURE_LIMIT)) await deliverMessage(deps(), orgId, id);
    const connection = await db.withOrg(orgId, (tx) =>
      tx.channelConnection.findFirstOrThrow({ where: { channel: "EMAIL" } }),
    );
    expect(connection.circuitState).toBe("OPEN");
    expect(connection.pausedUntil).not.toBeNull();
    const before = calls.length;
    expect(await deliverMessage(deps(), orgId, ids.at(-1)!)).toBe("paused");
    expect(calls.length).toBe(before); // paused: the provider is not called
    const event = await db.withOrg(orgId, (tx) =>
      tx.outboxEvent.findFirstOrThrow({ where: { type: "connection.circuit_opened" } }),
    );
    const sender: EmailSender = { send: async () => undefined };
    const registry = createHandlerRegistry({
      notify: testNotifyDeps(db, sender, { adapters: spyAdapters }),
    });
    expect(
      await processOutboxEvent(
        { db, registry, logger: testLogger().logger, maxAttempts: 3 },
        { eventId: event.id, organizationId: orgId },
      ),
    ).toBe("processed");
    const alerts = await db.withOrg(orgId, (tx) =>
      tx.inAppNotification.findMany({ where: { kind: "SYSTEM_ALERT" } }),
    );
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    await db.withOrg(orgId, (tx) =>
      tx.channelConnection.updateMany({
        data: { consecutiveFailures: 0, circuitState: "CLOSED", pausedUntil: null },
      }),
    );
  });
});

describe("one-time codes to a customer", () => {
  const code = "482913";
  const sendCode = (contactId: string, sealed: boolean) =>
    db.withOrg(orgId, (tx) =>
      sendNotification(
        tx,
        {
          organizationId: orgId,
          recipient: { type: "CONTACT", contactId },
          purpose: "SERVICE",
          templateKey: "verification_code",
          variables: { code, minutes: "5" },
          channels: ["WHATSAPP", "SMS"],
          idempotencyKey: randomUUID(),
          hasSecret: true,
          now: clock,
        },
        sealed ? { encryption: deps().encryption } : {},
      ),
    );

  it("is stored only sealed, reaches the provider with the code, falls back and is erased", async () => {
    const c = await customer([
      ["WHATSAPP", "SERVICE"],
      ["SMS", "SERVICE"],
    ]);
    const queued = await sendCode(c.id, true);
    const stored = await messageOf(queued.message.id);
    expect(stored).toMatchObject({ status: "QUEUED", bodyText: null, variables: {} });
    expect(stored.sealedContent).toBeTruthy();
    expect(stored.sealedContent).not.toContain(code);

    // WhatsApp refuses it for good: the SMS fallback still carries the code, sealed.
    behaviour.WHATSAPP = "permanent";
    expect(await deliverMessage(deps(), orgId, queued.message.id)).toBe("failed");
    expect(JSON.stringify(calls.at(-1))).toContain(code);
    expect((await messageOf(queued.message.id)).sealedContent).toBeNull();
    const fallback = await db.withOrg(orgId, (tx) =>
      tx.message.findFirstOrThrow({
        where: { idempotencyKey: `${queued.message.idempotencyKey}:fallback:WHATSAPP` },
      }),
    );
    expect(fallback).toMatchObject({ channel: "SMS", status: "QUEUED", bodyText: null });
    expect(await deliverMessage(deps(), orgId, fallback.id)).toBe("sent");
    expect(calls.at(-1)!.text).toContain(code);
    expect((await messageOf(fallback.id)).sealedContent).toBeNull();
  });

  it("is never sent empty: without sealed content it fails, and an old code is not sent", async () => {
    const c = await customer([["WHATSAPP", "SERVICE"]]);
    const unsealed = await sendCode(c.id, false);
    expect(await deliverMessage(deps(), orgId, unsealed.message.id)).toBe("failed");
    const events = await db.withOrg(orgId, (tx) =>
      tx.messageStatusEvent.findMany({ where: { messageId: unsealed.message.id } }),
    );
    expect(events.map((e) => e.detail)).toContain("CONTENT_NOT_STORED");
    const old = await sendCode(c.id, true);
    clock = new Date(MONDAY_11.getTime() + 20 * 60_000);
    expect(await deliverMessage(deps(), orgId, old.message.id)).toBe("failed");
    expect((await messageOf(old.message.id)).sealedContent).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("webhooks", () => {
  it("statuses move the message forward and a replay is processed once", async () => {
    const c = await customer([["WHATSAPP", "SERVICE"]]);
    const { message } = await queue(c.id);
    await deliverMessage(deps(), orgId, message.id);
    const sent = await messageOf(message.id);
    const connection = await db.withOrg(orgId, (tx) =>
      tx.channelConnection.findFirstOrThrow({ where: { channel: "WHATSAPP" } }),
    );
    const body = {
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                statuses: [
                  { id: sent.providerMessageId, status: "read", timestamp: "1796621400" },
                  { id: sent.providerMessageId, status: "delivered", timestamp: "1796621300" },
                ],
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(body);
    const store = () =>
      db.withOrg(orgId, async (tx) => {
        const hash = createHash("sha256").update(raw).digest("hex");
        const existing = await tx.webhookEvent.findFirst({
          where: { connectionId: connection.id, bodyHash: hash },
        });
        if (existing) return null;
        const ev = await tx.webhookEvent.create({
          data: {
            organizationId: orgId,
            connectionId: connection.id,
            provider: "FAKE",
            bodyHash: hash,
            payload: body,
          },
        });
        return emitEvent(tx, {
          type: "webhook.received",
          organizationId: orgId,
          payload: { webhookEventId: ev.id },
        });
      });
    const eventId = await store();
    expect(await store()).toBeNull(); // replay: stored once
    const registry = createHandlerRegistry({ notify: deps() });
    const ctx = { db, registry, logger: testLogger().logger, maxAttempts: 3 };
    expect(await processOutboxEvent(ctx, { eventId: eventId!, organizationId: orgId })).toBe(
      "processed",
    );
    expect(await processOutboxEvent(ctx, { eventId: eventId!, organizationId: orgId })).toBe(
      "skipped",
    );
    const after = await db.withOrg(orgId, (tx) =>
      tx.message.findUniqueOrThrow({ where: { id: message.id }, include: { statusEvents: true } }),
    );
    expect(after.status).toBe("READ");
    expect(
      after.statusEvents.filter((e) => e.status === "DELIVERED").map((e) => e.applied),
    ).toEqual([false]);
  });
});

describe("site visit messages to the customer", () => {
  it("a confirmation now and reminders 1 day and 2 hours before, cancelled when rescheduled", async () => {
    const c = await customer([["WHATSAPP", "SERVICE"]]);
    const realNow = new Date();
    clock = realNow;
    const visitAt = new Date(realNow.getTime() + 3 * 86_400_000);
    visitAt.setUTCHours(6, 30, 0, 0); // 12:00 India time
    const visit = await db.withOrg(orgId, (tx) =>
      tx.siteVisit.create({
        data: { organizationId: orgId, contactId: c.id, scheduledAt: visitAt },
      }),
    );
    const scheduledEvent = await db.withOrg(orgId, (tx) =>
      emitEvent(tx, {
        type: "site_visit.scheduled",
        organizationId: orgId,
        payload: { siteVisitId: visit.id, scheduledAt: visitAt.toISOString() },
      }),
    );
    const registry = createHandlerRegistry({ notify: deps() });
    const ctx = { db, registry, logger: testLogger().logger, maxAttempts: 3 };
    expect(await processOutboxEvent(ctx, { eventId: scheduledEvent!, organizationId: orgId })).toBe(
      "processed",
    );
    const msgs = await db.withOrg(orgId, (tx) =>
      tx.message.findMany({ where: { siteVisitId: visit.id }, orderBy: { createdAt: "asc" } }),
    );
    const byKey = Object.fromEntries(msgs.map((m) => [m.templateKey, m]));
    // Sent at once, or at 09:00 if the test runs during quiet hours.
    expect(["QUEUED", "SCHEDULED"]).toContain(byKey.site_visit_confirmed!.status);
    expect(byKey.site_visit_reminder_1d!.scheduledFor!.getTime()).toBe(
      visitAt.getTime() - 86_400_000,
    );
    expect(byKey.site_visit_reminder_2h!.scheduledFor!.getTime()).toBe(
      visitAt.getTime() - 2 * 3_600_000,
    );

    // Rescheduled: old reminders are cancelled, new ones created.
    const newAt = new Date(visitAt.getTime() + 86_400_000);
    await db.withOrg(orgId, (tx) =>
      tx.siteVisit.update({ where: { id: visit.id }, data: { scheduledAt: newAt } }),
    );
    const rescheduled = await db.withOrg(orgId, (tx) =>
      emitEvent(tx, {
        type: "site_visit.rescheduled",
        organizationId: orgId,
        payload: { siteVisitId: visit.id, scheduledAt: newAt.toISOString() },
      }),
    );
    await processOutboxEvent(ctx, { eventId: rescheduled!, organizationId: orgId });
    const all = await db.withOrg(orgId, (tx) =>
      tx.message.findMany({ where: { siteVisitId: visit.id } }),
    );
    expect(all.filter((m) => m.status === "CANCELLED")).toHaveLength(2);
    expect(
      all.filter(
        (m) => m.status === "SCHEDULED" && m.templateKey?.startsWith("site_visit_reminder"),
      ),
    ).toHaveLength(2);

    // At reminder time (clock moved forward) the reminder is sent.
    clock = new Date(newAt.getTime() - 2 * 3_600_000 + 1000);
    const twoHour = all.find(
      (m) => m.status === "SCHEDULED" && m.templateKey === "site_visit_reminder_2h",
    )!;
    expect(await deliverMessage(deps(), orgId, twoHour.id)).toBe("sent");
  });
});
