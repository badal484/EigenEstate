/**
 * The notification hub at the database level: idempotency, dedupe, language fallback,
 * permission checks per channel, quiet hours, the second check before sending, status order,
 * incoming messages and opt-outs, retention, and inbox visibility per person.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db, TenantTx } from "../src/client.ts";
import { recordConsent } from "../src/crm/consent.ts";
import { createContact } from "../src/crm/contacts.ts";
import {
  applyMessageStatus,
  checkBeforeSend,
  claimMessage,
  HubError,
  installStarterTemplates,
  markSent,
  purgeExpiredContent,
  recordInbound,
  sendNotification,
} from "../src/notify/index.ts";
import { SYSTEM_ACTOR } from "../src/outbox.ts";
import {
  addTestMember,
  createTestDb,
  createTestOrganization,
  createTestUser,
  fakePhone,
} from "../src/testing.ts";

let db: Db;
let org: Awaited<ReturnType<typeof createTestOrganization>>;
const O = () => org.organization.id;
/** Monday 7 December 2026, 11:00 India time. */
const MONDAY_11 = new Date("2026-12-07T05:30:00Z");
const at = (iso: string) => new Date(iso);
let seq = 0;
const key = () => `test-${Date.now()}-${seq++}`;

const sys = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withOrg(O(), fn);

async function connect(channel: "WHATSAPP" | "SMS" | "EMAIL") {
  return sys((tx) =>
    tx.channelConnection.create({
      data: {
        organizationId: O(),
        channel,
        provider: "FAKE",
        name: `Fake ${channel}`,
        settings: {},
      },
    }),
  );
}

async function customer(options: {
  locale?: string;
  consent?: Array<["WHATSAPP" | "SMS" | "EMAIL", "SERVICE" | "MARKETING"]>;
  owner?: string | null;
}) {
  return sys(async (tx) => {
    const contact = await createContact(
      tx,
      O(),
      {
        name: "Ravi Kumar",
        phones: [{ e164: fakePhone(), isPrimary: true }],
        emails: [{ email: `ravi-${key()}@example.com` }],
        preferredLocale: options.locale ?? "en",
        ownerUserId: options.owner ?? null,
      },
      SYSTEM_ACTOR,
    );
    for (const [channel, purpose] of options.consent ?? []) {
      await recordConsent(
        tx,
        O(),
        {
          contactId: contact.id,
          channel,
          purpose,
          status: "GRANTED",
          source: "test",
          evidence: "test",
          recordedAt: new Date("2026-01-01T00:00:00Z"),
        },
        SYSTEM_ACTOR,
      );
    }
    return contact;
  });
}

const visitVars = {
  visit_time: "2026-12-08T05:30:00.000Z",
  project: "Sunrise Heights",
  agent: "Asha",
};

beforeAll(async () => {
  db = createTestDb();
  org = await createTestOrganization(db, "Hub Co");
  await sys((tx) => installStarterTemplates(tx, O(), { approveForLocalUse: true }));
  await connect("WHATSAPP");
  await connect("SMS");
  await connect("EMAIL");
});
afterAll(async () => {
  await db?.disconnect();
});

describe("sendNotification", () => {
  it("queues a service message on the first allowed channel, rendered in the contact's language", async () => {
    const c = await customer({ locale: "hi", consent: [["WHATSAPP", "SERVICE"]] });
    const { message, created } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "site_visit_confirmed",
        variables: visitVars,
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    expect(created).toBe(true);
    expect(message).toMatchObject({
      status: "QUEUED",
      channel: "WHATSAPP",
      locale: "hi",
      languageFallbackFrom: null,
    });
    expect(message.bodyText).toContain("Sunrise Heights");
    expect(message.bodyText).toContain("8 दिसंबर 2026");
    expect(message.conversationId).toBeTruthy();
    const events = await sys((tx) =>
      tx.outboxEvent.findMany({ where: { type: "message.queued" } }),
    );
    expect(events.some((e) => (e.payload as { messageId: string }).messageId === message.id)).toBe(
      true,
    );
  });

  it("the same idempotency key never creates a second message", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const k = key();
    const send = () =>
      sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId: c.id },
          purpose: "SERVICE",
          templateKey: "enquiry_received",
          variables: { project: "Sunrise" },
          idempotencyKey: k,
          now: MONDAY_11,
        }),
      );
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.message.id).toBe(b.message.id);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(await sys((tx) => tx.message.count({ where: { idempotencyKey: k } }))).toBe(1);
  });

  it("a repeat inside the dedupe window is recorded as SKIPPED", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const send = () =>
      sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId: c.id },
          purpose: "SERVICE",
          templateKey: "enquiry_received",
          variables: { project: "Sunrise" },
          idempotencyKey: key(),
          dedupe: { key: "enquiry-ack", windowMinutes: 60 },
          now: MONDAY_11,
        }),
      );
    const first = await send();
    const second = await send();
    expect(first.message.status).toBe("QUEUED");
    expect(second.message.status).toBe("SKIPPED");
    expect(second.message.reasons).toEqual([{ reason: "DUPLICATE", detail: first.message.id }]);
  });

  it("falls back to the company language, then English, and records it", async () => {
    // Tamil has no template version: company default (en here) is used.
    const c = await customer({ locale: "ta", consent: [["EMAIL", "SERVICE"]] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        channels: ["EMAIL"],
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    expect(message).toMatchObject({ status: "QUEUED", locale: "en", languageFallbackFrom: "ta" });
    expect(message.bodyHtml).toContain("<html");
    const history = await sys((tx) =>
      tx.messageStatusEvent.findMany({ where: { messageId: message.id } }),
    );
    expect(history[0]!.detail).toContain("wanted ta");
  });

  it("is BLOCKED with every channel's reason when no channel is allowed", async () => {
    const c = await customer({ consent: [] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    expect(message.status).toBe("BLOCKED");
    expect(message.reasons).toEqual([
      { channel: "WHATSAPP", reason: "NO_CONSENT" },
      { channel: "SMS", reason: "NO_CONSENT" },
      { channel: "EMAIL", reason: "NO_CONSENT" },
    ]);
    expect(message.bodyText).toBeNull();
  });

  it("uses SMS when WhatsApp is not allowed, but only if SMS is allowed", async () => {
    const withSms = await customer({ consent: [["SMS", "SERVICE"]] });
    const withoutSms = await customer({ consent: [["EMAIL", "SERVICE"]] });
    const send = (contactId: string) =>
      sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId },
          purpose: "SERVICE",
          templateKey: "payment_due_3d",
          variables: { amount: "125000000", due_date: "2026-12-10", unit: "A-1203" },
          channels: ["WHATSAPP", "SMS"],
          idempotencyKey: key(),
          now: MONDAY_11,
        }),
      );
    const a = (await send(withSms.id)).message;
    expect(a).toMatchObject({ status: "QUEUED", channel: "SMS" });
    expect(a.bodyText).toContain("₹12,50,000");
    const b = (await send(withoutSms.id)).message;
    expect(b.status).toBe("BLOCKED");
    expect((b.reasons as Array<{ reason: string }>).map((r) => r.reason)).toEqual([
      "NO_CONSENT",
      "NO_CONSENT",
    ]);
  });

  it("an SMS without a registered DLT template is blocked with a clear reason", async () => {
    const c = await customer({ consent: [["SMS", "SERVICE"]] });
    await sys((tx) =>
      tx.templateVersion.updateMany({
        where: { template: { key: "document_requested" }, channel: "SMS" },
        data: { dltTemplateId: null },
      }),
    );
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "document_requested",
        variables: { document: "PAN card" },
        channels: ["SMS"],
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    expect(message.status).toBe("BLOCKED");
    expect(message.reasons).toEqual([{ channel: "SMS", reason: "NO_DLT_TEMPLATE" }]);
  });

  it("a marketing template cannot be sent as a service message", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    await expect(
      sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId: c.id },
          purpose: "SERVICE",
          templateKey: "new_project_launch",
          variables: { project: "X", details: "Y" },
          idempotencyKey: key(),
          now: MONDAY_11,
        }),
      ),
    ).rejects.toBeInstanceOf(HubError);
  });

  it("quiet hours move a normal service message to 09:00 India time", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const lateEvening = at("2026-12-07T16:30:00Z"); // 22:00 IST
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        now: lateEvening,
      }),
    );
    expect(message.status).toBe("SCHEDULED");
    expect(message.scheduledFor?.toISOString()).toBe("2026-12-08T03:30:00.000Z"); // 09:00 IST
  });

  it("urgent service messages go out in quiet hours only if the company allows it", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const lateEvening = at("2026-12-07T16:30:00Z");
    const send = () =>
      sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId: c.id },
          purpose: "SERVICE",
          priority: "URGENT",
          templateKey: "enquiry_received",
          variables: { project: "Sunrise" },
          idempotencyKey: key(),
          now: lateEvening,
        }),
      );
    expect((await send()).message.status).toBe("SCHEDULED");
    await sys((tx) =>
      tx.messagingSettings.upsert({
        where: { organizationId: O() },
        create: { organizationId: O(), allowUrgentInQuietHours: true },
        update: { allowUrgentInQuietHours: true },
      }),
    );
    expect((await send()).message.status).toBe("QUEUED");
    await sys((tx) =>
      tx.messagingSettings.update({
        where: { organizationId: O() },
        data: { allowUrgentInQuietHours: false },
      }),
    );
  });

  it("marketing respects the weekly limit", async () => {
    const c = await customer({ consent: [["WHATSAPP", "MARKETING"]] });
    const statuses: string[] = [];
    for (let i = 0; i < 4; i++) {
      const { message } = await sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId: c.id },
          purpose: "MARKETING",
          templateKey: "general_follow_up",
          variables: { project: "Sunrise" },
          channels: ["WHATSAPP"],
          idempotencyKey: key(),
          now: MONDAY_11,
        }),
      );
      statuses.push(message.status);
      if (message.status === "QUEUED") {
        await sys(async (tx) => {
          const claimed = await claimMessage(tx, message.id, MONDAY_11);
          await markSent(tx, claimed!, { providerMessageId: `p-${i}`, at: MONDAY_11 });
        });
      }
    }
    // Default limit: 3 marketing messages per 7 days.
    expect(statuses).toEqual(["QUEUED", "QUEUED", "QUEUED", "BLOCKED"]);
  });
});

describe("before sending", () => {
  it("consent withdrawn while the message waited means it is not sent", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    await sys((tx) =>
      recordConsent(
        tx,
        O(),
        {
          contactId: c.id,
          channel: "WHATSAPP",
          purpose: "SERVICE",
          status: "WITHDRAWN",
          source: "test",
          evidence: "asked by phone",
        },
        SYSTEM_ACTOR,
      ),
    );
    const check = await sys(async (tx) => {
      const claimed = await claimMessage(tx, message.id, MONDAY_11);
      return checkBeforeSend(tx, claimed!, MONDAY_11);
    });
    expect(check).toEqual({ action: "BLOCK", reason: "WITHDRAWN" });
  });

  it("only one worker can claim a message", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    const claims = await Promise.all(
      [1, 2, 3].map(() => sys((tx) => claimMessage(tx, message.id, MONDAY_11))),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it("a scheduled message cannot be claimed before its time", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        scheduledFor: at("2026-12-07T08:30:00Z"),
        now: MONDAY_11,
      }),
    );
    expect(message.status).toBe("SCHEDULED");
    expect(await sys((tx) => claimMessage(tx, message.id, MONDAY_11))).toBeNull();
    expect(
      await sys((tx) => claimMessage(tx, message.id, at("2026-12-07T08:31:00Z"))),
    ).not.toBeNull();
  });

  it("status updates never move a message backwards, but every report is kept", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    await sys(async (tx) => {
      const m = await claimMessage(tx, message.id, MONDAY_11);
      await markSent(tx, m!, { providerMessageId: "wamid.1", at: MONDAY_11 });
      const read = await tx.message.findUniqueOrThrow({ where: { id: message.id } });
      await applyMessageStatus(tx, read, "READ", { source: "webhook" });
      const after = await tx.message.findUniqueOrThrow({ where: { id: message.id } });
      const late = await applyMessageStatus(tx, after, "DELIVERED", { source: "webhook" });
      expect(late.applied).toBe(false);
    });
    const final = await sys((tx) =>
      tx.message.findUniqueOrThrow({ where: { id: message.id }, include: { statusEvents: true } }),
    );
    expect(final.status).toBe("READ");
    expect(final.providerMessageId).toBe("wamid.1");
    expect(final.statusEvents.map((e) => [e.status, e.applied])).toEqual(
      expect.arrayContaining([
        ["QUEUED", true],
        ["SENDING", true],
        ["SENT", true],
        ["READ", true],
        ["DELIVERED", false],
      ]),
    );
    // The send is on the timeline (and counts for the weekly marketing limit).
    const activity = await sys((tx) =>
      tx.activity.findFirst({ where: { contactId: c.id, type: "MESSAGE_SENT" } }),
    );
    expect(activity).toMatchObject({ channel: "WHATSAPP", purpose: "SERVICE" });
  });

  it("'delivered' and 'read' processed at the same time end as READ (no lost update)", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    const sent = await sys(async (tx) => {
      const m = await claimMessage(tx, message.id, MONDAY_11);
      await markSent(tx, m!, { providerMessageId: `wamid.${key()}`, at: MONDAY_11 });
      return tx.message.findUniqueOrThrow({ where: { id: message.id } });
    });
    // Both start from the same (SENT) copy, in two transactions at once.
    await Promise.all(
      (["DELIVERED", "READ"] as const).map((status) =>
        sys((tx) => applyMessageStatus(tx, sent, status, { source: "webhook" })),
      ),
    );
    const final = await sys((tx) => tx.message.findUniqueOrThrow({ where: { id: message.id } }));
    expect(final.status).toBe("READ");
  });
});

describe("incoming messages", () => {
  const connection = () =>
    sys((tx) => tx.channelConnection.findFirstOrThrow({ where: { channel: "WHATSAPP" } }));

  it("an unknown number creates a contact and an enquiry; a replay is recorded once", async () => {
    const conn = await connection();
    const from = fakePhone();
    const input = {
      organizationId: O(),
      connection: conn,
      channel: "WHATSAPP" as const,
      from,
      profileName: "Meera",
      text: "Hi, is the 2BHK still available?",
      providerMessageId: `wamid.${key()}`,
      at: MONDAY_11,
    };
    const first = await sys((tx) => recordInbound(tx, input));
    const replay = await sys((tx) => recordInbound(tx, input));
    expect(first).toMatchObject({ created: true, newContact: true, keyword: null });
    expect(replay.created).toBe(false);
    expect(replay.message.id).toBe(first.message.id);
    const contact = await sys((tx) =>
      tx.contact.findUniqueOrThrow({
        where: { id: first.contactId },
        include: { enquiries: true, phones: true },
      }),
    );
    expect(contact).toMatchObject({ name: "Meera", source: "WHATSAPP" });
    expect(contact.enquiries).toHaveLength(1);
    expect(contact.phones[0]!.e164).toBe(from);
    const conversation = await sys((tx) =>
      tx.conversation.findFirstOrThrow({ where: { contactId: first.contactId } }),
    );
    expect(conversation).toMatchObject({ unreadCount: 1, status: "OPEN" });
    // Service consent from "the customer messaged first".
    const consent = await sys((tx) =>
      tx.consentRecord.findFirstOrThrow({ where: { contactId: first.contactId } }),
    );
    expect(consent).toMatchObject({ channel: "WHATSAPP", purpose: "SERVICE", status: "GRANTED" });
    // Inside the 24-hour window a free-text reply is allowed.
    const reply = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: first.contactId },
        purpose: "SERVICE",
        freeText: { text: "Yes, it is. When would you like to visit?" },
        channels: ["WHATSAPP"],
        idempotencyKey: key(),
        now: new Date(MONDAY_11.getTime() + 3_600_000),
      }),
    );
    expect(reply.message).toMatchObject({
      status: "QUEUED",
      channel: "WHATSAPP",
      costEstimateMinor: 0n,
    });
    // After 24 hours it is not.
    const late = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: first.contactId },
        purpose: "SERVICE",
        freeText: { text: "Following up" },
        channels: ["WHATSAPP"],
        idempotencyKey: key(),
        now: new Date(MONDAY_11.getTime() + 25 * 3_600_000),
      }),
    );
    expect(late.message.status).toBe("BLOCKED");
    expect(late.message.reasons).toEqual([
      expect.objectContaining({ channel: "WHATSAPP", reason: "WINDOW_CLOSED" }),
    ]);
  });

  it("STOP withdraws WhatsApp marketing at once with evidence, confirms once, and START re-subscribes", async () => {
    const conn = await connection();
    const c = await customer({
      consent: [
        ["WHATSAPP", "SERVICE"],
        ["WHATSAPP", "MARKETING"],
      ],
    });
    const phone = (
      await sys((tx) => tx.contactPhone.findFirstOrThrow({ where: { contactId: c.id } }))
    ).e164;
    const inbound = (text: string, minutes: number) =>
      sys((tx) =>
        recordInbound(tx, {
          organizationId: O(),
          connection: conn,
          channel: "WHATSAPP",
          from: phone,
          text,
          providerMessageId: `wamid.${key()}`,
          at: new Date(MONDAY_11.getTime() + minutes * 60_000),
        }),
      );
    const stop = await inbound("बंद करो", 0);
    expect(stop.keyword).toBe("OPT_OUT");
    expect(stop.confirmation?.message.status).toBe("QUEUED");
    const stopAgain = await inbound("STOP", 1);
    expect(stopAgain.confirmation?.message.status).toBe("SKIPPED");

    const latest = await sys((tx) =>
      tx.consentRecord.findFirstOrThrow({
        where: { contactId: c.id, channel: "WHATSAPP", purpose: "MARKETING" },
        orderBy: { recordedAt: "desc" },
      }),
    );
    expect(latest.status).toBe("WITHDRAWN");
    expect(latest.evidence).toContain("STOP");
    const marketing = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "MARKETING",
        templateKey: "general_follow_up",
        variables: { project: "Sunrise" },
        channels: ["WHATSAPP"],
        idempotencyKey: key(),
        now: new Date(MONDAY_11.getTime() + 5 * 60_000),
      }),
    );
    expect(marketing.message.status).toBe("BLOCKED");
    expect(marketing.message.reasons).toEqual([{ channel: "WHATSAPP", reason: "WITHDRAWN" }]);

    const start = await inbound("START", 10);
    expect(start.keyword).toBe("OPT_IN");
    const regranted = await sys((tx) =>
      tx.consentRecord.findFirstOrThrow({
        where: { contactId: c.id, channel: "WHATSAPP", purpose: "MARKETING" },
        orderBy: { recordedAt: "desc" },
      }),
    );
    expect(regranted).toMatchObject({ status: "GRANTED" });
    expect(regranted.evidence).toContain("START");
  });
});

describe("WhatsApp 24-hour window", () => {
  it("free text now, but the approved template for a message going out after the window", async () => {
    const conn = await sys((tx) =>
      tx.channelConnection.findFirstOrThrow({ where: { channel: "WHATSAPP" } }),
    );
    const inbound = await sys((tx) =>
      recordInbound(tx, {
        organizationId: O(),
        connection: conn,
        channel: "WHATSAPP",
        from: fakePhone(),
        profileName: "Window Test",
        text: "Hello",
        providerMessageId: `wamid.${key()}`,
        at: MONDAY_11,
      }),
    );
    const send = (scheduledFor: Date | null) =>
      sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId: inbound.contactId },
          purpose: "SERVICE",
          templateKey: "site_visit_reminder_1d",
          variables: { project: "Sunrise", visit_time: "2026-12-10T05:30:00.000Z" },
          channels: ["WHATSAPP"],
          idempotencyKey: key(),
          scheduledFor,
          now: MONDAY_11,
        }),
      );
    // Now (inside the window): plain WhatsApp text, no template category.
    const now = await send(null);
    expect(now.message).toMatchObject({ channel: "WHATSAPP", waCategory: null });
    // Two days later the window is closed: the approved template is used, so it can be sent.
    const later = await send(new Date(MONDAY_11.getTime() + 2 * 24 * 3_600_000));
    expect(later.message).toMatchObject({
      status: "SCHEDULED",
      channel: "WHATSAPP",
      waCategory: "UTILITY",
    });
  });
});

describe("retention", () => {
  it("deletes the text after the retention period but keeps the status record", async () => {
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const { message } = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project: "Sunrise" },
        idempotencyKey: key(),
        now: MONDAY_11,
      }),
    );
    await sys((tx) =>
      tx.message.update({
        where: { id: message.id },
        data: { createdAt: at("2026-01-01T00:00:00Z") },
      }),
    );
    const result = await sys((tx) => purgeExpiredContent(tx, O(), MONDAY_11));
    expect(result.messages).toBeGreaterThanOrEqual(1);
    const after = await sys((tx) =>
      tx.message.findUniqueOrThrow({ where: { id: message.id }, include: { statusEvents: true } }),
    );
    expect(after).toMatchObject({
      bodyText: null,
      bodyHtml: null,
      status: "QUEUED",
      channel: "WHATSAPP",
    });
    expect(after.contentDeletedAt).not.toBeNull();
    expect(after.variables).toEqual({});
    expect(after.statusEvents.length).toBeGreaterThan(0);
  });
});

describe("inbox visibility", () => {
  it("an agent sees only conversations and messages of contacts they can see", async () => {
    const agent = await createTestUser(db, "Agent");
    await addTestMember(db, O(), agent.id, "AGENT");
    const mine = await customer({ consent: [["WHATSAPP", "SERVICE"]], owner: agent.id });
    const other = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    for (const c of [mine, other]) {
      await sys((tx) =>
        sendNotification(tx, {
          organizationId: O(),
          recipient: { type: "CONTACT", contactId: c.id },
          purpose: "SERVICE",
          templateKey: "enquiry_received",
          variables: { project: "Sunrise" },
          idempotencyKey: key(),
          now: MONDAY_11,
        }),
      );
    }
    const seen = await db.withMember({ orgId: O(), userId: agent.id }, async (tx) => ({
      conversations: await tx.conversation.findMany(),
      messages: await tx.message.findMany(),
      events: await tx.messageStatusEvent.findMany({ include: { message: true } }),
    }));
    expect(seen.conversations.map((c) => c.contactId)).toEqual([mine.id]);
    expect(new Set(seen.messages.map((m) => m.contactId))).toEqual(new Set([mine.id]));
    expect(seen.events.every((e) => e.message.contactId === mine.id)).toBe(true);
    // The owner sees both.
    const ownerView = await db.withMember({ orgId: O(), userId: org.owner.id }, (tx) =>
      tx.conversation.findMany({ where: { contactId: { in: [mine.id, other.id] } } }),
    );
    expect(ownerView).toHaveLength(2);
  });
});

describe("narrow cross-company functions (used by the worker and webhooks)", () => {
  it("find connections, due messages and digest candidates without any company context", async () => {
    const connection = await sys((tx) =>
      tx.channelConnection.findFirstOrThrow({ where: { channel: "WHATSAPP" } }),
    );
    const lookup = await db.prisma.$queryRaw<Array<{ organization_id: string; channel: string }>>`
      SELECT organization_id, channel::text AS channel FROM notify_connection_lookup(${connection.id}::uuid)`;
    expect(lookup).toEqual([{ organization_id: O(), channel: "WHATSAPP" }]);

    const active = await db.prisma.$queryRaw<Array<{ connection_id: string }>>`
      SELECT connection_id FROM notify_active_connections('FAKE')`;
    expect(active.map((r) => r.connection_id)).toContain(connection.id);

    // A queued message created in the past is due now.
    const c = await customer({ consent: [["WHATSAPP", "SERVICE"]] });
    const result = await sys((tx) =>
      sendNotification(tx, {
        organizationId: O(),
        recipient: { type: "CONTACT", contactId: c.id },
        purpose: "SERVICE",
        templateKey: "enquiry_received",
        variables: { project_name: "Sunrise" },
        channels: ["WHATSAPP"],
        idempotencyKey: key(),
        priority: "URGENT",
        now: new Date(Date.now() - 60_000),
      }),
    );
    if (result.message.status === "QUEUED") {
      const due = await db.prisma.$queryRaw<Array<{ message_id: string }>>`
        SELECT message_id FROM notify_due_messages(${10_000}::int)`;
      expect(due.map((r) => r.message_id)).toContain(result.message.id);
    }

    const user = await createTestUser(db);
    await addTestMember(db, O(), user.id, "AGENT");
    await sys((tx) =>
      tx.inAppNotification.create({
        data: {
          organizationId: O(),
          userId: user.id,
          kind: "TASK_DUE",
          title: "t",
          inApp: false,
          digestPending: true,
        },
      }),
    );
    const digest = await db.prisma.$queryRaw<Array<{ user_id: string }>>`
      SELECT user_id FROM notify_digest_candidates(${10_000}::int)`;
    expect(digest.map((r) => r.user_id)).toContain(user.id);

    // The app role still sees nothing outside a company context.
    expect(await db.prisma.message.count()).toBe(0);
    expect(await db.prisma.channelConnection.count()).toBe(0);
  });
});
