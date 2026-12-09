/**
 * Eigen Estate's shared email sender (ADR 0074): a company without its own email sends its
 * SERVICE emails to customers through our sender, under its own name, with replies to the
 * company; never marketing; a daily allowance per company. Connecting its own email replaces it
 * (apps/api/test/notify.int.test.ts).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createContact,
  type Db,
  ensureSharedEmailConnection,
  installStarterTemplates,
  recordConsent,
  sendNotification,
  SYSTEM_ACTOR,
} from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone } from "@eigen/db/testing";
import type { EmailMessage, EmailSender } from "../src/email/sender.ts";
import { createAdapterFactory } from "../src/notify/adapters/index.ts";
import { sharedFromHeader } from "../src/notify/adapters/email.ts";
import { deliverMessage, indiaDay } from "../src/notify/deliver.ts";
import { testNotifyDeps } from "./helpers.ts";

let db: Db;
const MONDAY_11 = new Date("2026-12-07T05:30:00Z");
const sharedSent: EmailMessage[] = [];
const sharedSender: EmailSender = { send: async (m) => void sharedSent.push(m) };
const platform: EmailSender = { send: async () => undefined };

function depsFor() {
  return testNotifyDeps(db, platform, {
    adapters: createAdapterFactory({
      db,
      fileDir: ".data/test-messages",
      graphUrl: "http://localhost:1",
      plivoUrl: "http://localhost:1",
      sharedEmail: { sender: sharedSender, fromAddress: "notifications@example.com" },
    }),
    now: () => MONDAY_11,
  });
}

async function newCompany(label: string) {
  const { organization, owner } = await createTestOrganization(db, label);
  await db.withOrg(organization.id, (tx) =>
    installStarterTemplates(tx, organization.id, { approveForLocalUse: true }),
  );
  return { orgId: organization.id, orgName: organization.name, ownerEmail: owner.email };
}

async function customer(orgId: string, purposes: Array<"SERVICE" | "MARKETING">) {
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
    for (const purpose of purposes) {
      await recordConsent(
        tx,
        orgId,
        {
          contactId: c.id,
          channel: "EMAIL",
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

const emailTo = (orgId: string, contactId: string, purpose: "SERVICE" | "MARKETING") =>
  db.withOrg(orgId, (tx) =>
    sendNotification(tx, {
      organizationId: orgId,
      recipient: { type: "CONTACT", contactId },
      purpose,
      templateKey: purpose === "SERVICE" ? "enquiry_received" : "general_follow_up",
      variables: { project: "Sunrise" },
      channels: ["EMAIL"],
      idempotencyKey: randomUUID(),
      now: MONDAY_11,
    }),
  );

beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => db?.disconnect());

describe("shared email sender (ADR 0074)", () => {
  it("is added once to a company without email, with its name and the owner as reply-to", async () => {
    const { orgId, orgName, ownerEmail } = await newCompany("Shared Add");
    const first = await db.withOrg(orgId, (tx) => ensureSharedEmailConnection(tx, orgId));
    expect(first).toMatchObject({ provider: "EIGEN", channel: "EMAIL", status: "ACTIVE" });
    expect(first!.settings).toEqual({ fromName: orgName, replyTo: ownerEmail });
    // Running twice adds nothing; a company that removed it does not get it back.
    expect(await db.withOrg(orgId, (tx) => ensureSharedEmailConnection(tx, orgId))).toBeNull();
    await db.withOrg(orgId, (tx) =>
      tx.channelConnection.update({ where: { id: first!.id }, data: { status: "DISCONNECTED" } }),
    );
    expect(await db.withOrg(orgId, (tx) => ensureSharedEmailConnection(tx, orgId))).toBeNull();
  });

  it("is not added when the company already has an email connection", async () => {
    const { orgId } = await newCompany("Shared Own");
    await db.withOrg(orgId, (tx) =>
      tx.channelConnection.create({
        data: { organizationId: orgId, channel: "EMAIL", provider: "FAKE", name: "Own" },
      }),
    );
    expect(await db.withOrg(orgId, (tx) => ensureSharedEmailConnection(tx, orgId))).toBeNull();
  });

  it("sends a service email under the company's name, replies to the company, no logo", async () => {
    const { orgId, orgName, ownerEmail } = await newCompany("Shared Send");
    await db.withOrg(orgId, (tx) => ensureSharedEmailConnection(tx, orgId));
    const c = await customer(orgId, ["SERVICE"]);
    const { message } = await emailTo(orgId, c.id, "SERVICE");
    expect(message.status).toBe("QUEUED");
    expect(message.provider).toBe("EIGEN");
    expect(await deliverMessage(depsFor(), orgId, message.id)).toBe("sent");
    const sent = sharedSent.find((m) => m.headers?.["X-Eigen-Message"] === message.id)!;
    expect(sent.from).toBe(`"${orgName} via Eigen Estate" <notifications@example.com>`);
    expect(sent.replyTo).toBe(ownerEmail);
    expect(sent.logo).toBe(false);
  });

  it("is never used for marketing", async () => {
    const { orgId } = await newCompany("Shared Marketing");
    await db.withOrg(orgId, (tx) => ensureSharedEmailConnection(tx, orgId));
    const c = await customer(orgId, ["SERVICE", "MARKETING"]);
    const { message } = await emailTo(orgId, c.id, "MARKETING");
    expect(message.status).toBe("BLOCKED");
    expect(message.reasons).toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: "SHARED_SENDER_SERVICE_ONLY" })]),
    );
  });

  it("holds emails over the daily allowance until 10:00 India time the next day", async () => {
    const { orgId } = await newCompany("Shared Limit");
    const conn = await db.withOrg(orgId, (tx) => ensureSharedEmailConnection(tx, orgId));
    await db.withOrg(orgId, (tx) =>
      tx.channelConnection.update({
        where: { id: conn!.id },
        data: { settings: { ...(conn!.settings as object), dailyLimit: 1 } },
      }),
    );
    const c1 = await customer(orgId, ["SERVICE"]);
    const c2 = await customer(orgId, ["SERVICE"]);
    const first = await emailTo(orgId, c1.id, "SERVICE");
    const second = await emailTo(orgId, c2.id, "SERVICE");
    expect(await deliverMessage(depsFor(), orgId, first.message.id)).toBe("sent");
    expect(await deliverMessage(depsFor(), orgId, second.message.id)).toBe("rescheduled");
    const held = await db.withOrg(orgId, (tx) =>
      tx.message.findUniqueOrThrow({ where: { id: second.message.id } }),
    );
    expect(held.status).toBe("SCHEDULED");
    expect(held.scheduledFor).toEqual(new Date("2026-12-08T04:30:00Z"));
  });
});

describe("helpers", () => {
  it("India day: start at 00:00 IST, next at 10:00 IST the following day", () => {
    const { start, next } = indiaDay(new Date("2026-12-07T20:00:00Z")); // 01:30 IST on the 8th
    expect(start).toEqual(new Date("2026-12-07T18:30:00Z"));
    expect(next).toEqual(new Date("2026-12-09T04:30:00Z"));
  });

  it("the From name cannot break the header", () => {
    expect(sharedFromHeader('Asha "Realty"\r\nBcc: x', "n@example.com")).toBe(
      '"Asha RealtyBcc: x via Eigen Estate" <n@example.com>',
    );
    expect(sharedFromHeader("", "n@example.com")).toBe('"Eigen Estate" <n@example.com>');
  });
});
