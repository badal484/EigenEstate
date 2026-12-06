/**
 * Support and service desk safety (Prompt 10), the never-skipped part: company isolation of
 * every support table, staff who see tickets but never company data without a grant, record
 * scope on service requests (an agent sees only their own), the AI advisor sees only its own
 * buyer's requests, internal notes hidden from members, alerts de-duplicated, and a buyer
 * update that canContact blocks never reaches a provider.
 */
import { todayIn } from "@eigen/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db, TenantTx } from "../src/client.ts";
import { createContact } from "../src/crm/contacts.ts";
import { installStarterTemplates } from "../src/notify/index.ts";
import { SYSTEM_ACTOR } from "../src/outbox.ts";
import {
  addSnag,
  addTicketMessage,
  boardTotals,
  createServiceRequest,
  createTicket,
  reconcileAlerts,
  runDiagnostic,
  sendBuyerUpdate,
} from "../src/support/index.ts";
import {
  addTestMember,
  createTestDb,
  createTestOrganization,
  createTestUser,
  fakePhone,
} from "../src/testing.ts";
import { ownerRoleClient } from "./helpers.ts";

let db: Db;
let owner: pg.Client;
type Org = Awaited<ReturnType<typeof createTestOrganization>>;
let a: Org;
let b: Org;
let staff: Awaited<ReturnType<typeof createTestUser>>;
let agent: Awaited<ReturnType<typeof createTestUser>>;
const A = () => a.organization.id;
const B = () => b.organization.id;
const sys = <T>(orgId: string, fn: (tx: TenantTx) => Promise<T>) => db.withOrg(orgId, fn);

async function buyer(orgId: string, ownerUserId: string | null = null) {
  return sys(orgId, (tx) =>
    createContact(
      tx,
      orgId,
      {
        name: "Test Buyer",
        phones: [{ e164: fakePhone(), isPrimary: true }],
        preferredLocale: "en",
        ownerUserId,
      },
      SYSTEM_ACTOR,
    ),
  );
}

async function fixture(orgId: string, ownerUserId: string, contactOwner: string | null = null) {
  const contact = await buyer(orgId, contactOwner);
  return sys(orgId, async (tx) => {
    const ticket = await createTicket(tx, {
      orgId,
      subject: "Help",
      body: "Something is wrong",
      category: "OTHER",
      priority: "NORMAL",
      source: "FORM",
      requesterUserId: ownerUserId,
      actor: SYSTEM_ACTOR,
    });
    await addTicketMessage(tx, {
      ticketId: ticket.id,
      author: "STAFF",
      authorUserId: null,
      body: "internal: looks like their webhook",
      internal: true,
      actor: SYSTEM_ACTOR,
    });
    const request = await createServiceRequest(tx, {
      orgId,
      contactId: contact.id,
      category: "SNAG_DEFECT",
      subject: "Leaking tap",
      source: "STAFF",
      actor: SYSTEM_ACTOR,
    });
    const snag = await addSnag(tx, {
      orgId,
      requestId: request.id,
      room: "KITCHEN",
      category: "PLUMBING",
      description: "Tap leaks",
      actor: SYSTEM_ACTOR,
    });
    await reconcileAlerts(tx, orgId, [{ kind: "WALLET_LOW", facts: { balance: "100" } }]);
    return { contact, ticket, request, snag };
  });
}

let fa: Awaited<ReturnType<typeof fixture>>;
let fb: Awaited<ReturnType<typeof fixture>>;

beforeAll(async () => {
  db = createTestDb();
  owner = await ownerRoleClient();
  a = await createTestOrganization(db, "Support A");
  b = await createTestOrganization(db, "Support B");
  staff = await createTestUser(db, "Staff");
  agent = await createTestUser(db, "Agent");
  await owner.query(
    "INSERT INTO platform_admins (user_id, created_by, role) VALUES ($1, 'test', 'SUPPORT_AGENT')",
    [staff.id],
  );
  await addTestMember(db, A(), agent.id, "AGENT");
  fa = await fixture(A(), a.owner.id);
  fb = await fixture(B(), b.owner.id);
});
afterAll(async () => {
  await owner?.end();
  await db?.disconnect();
});

describe("company isolation", () => {
  it("company B cannot read, change or delete company A's support rows", async () => {
    const asB = <T>(fn: (tx: TenantTx) => Promise<T>) =>
      db.withMember({ orgId: B(), userId: b.owner.id }, fn);
    const seen = await asB(async (tx) => ({
      tickets: await tx.supportTicket.count({ where: { id: fa.ticket.id } }),
      requests: await tx.serviceRequest.count({ where: { id: fa.request.id } }),
      snags: await tx.snag.count({ where: { id: fa.snag.id } }),
      alerts: await tx.proactiveAlert.count({ where: { organizationId: A() } }),
      messages: await tx.supportTicketMessage.count({ where: { ticketId: fa.ticket.id } }),
      settings: await tx.serviceDeskSettings.count({ where: { organizationId: A() } }),
    }));
    expect(seen).toEqual({
      tickets: 0,
      requests: 0,
      snags: 0,
      alerts: 0,
      messages: 0,
      settings: 0,
    });
    const changed = await asB((tx) =>
      tx.serviceRequest.updateMany({ where: { id: fa.request.id }, data: { subject: "hacked" } }),
    );
    expect(changed.count).toBe(0);
    // The app role may not delete snags at all (least privilege); either way nothing goes.
    const deleted = await asB((tx) => tx.snag.deleteMany({ where: { id: fa.snag.id } })).catch(
      () => ({ count: 0 }),
    );
    expect(deleted.count).toBe(0);
    const tickets = await asB((tx) =>
      tx.supportTicket.deleteMany({ where: { id: fa.ticket.id } }),
    ).catch(() => ({ count: 0 }));
    expect(tickets.count).toBe(0);
    expect(await sys(A(), (tx) => tx.snag.count({ where: { id: fa.snag.id } }))).toBe(1);
  });

  it("refuses to write a row into another company", async () => {
    await expect(
      db.withMember({ orgId: B(), userId: b.owner.id }, (tx) =>
        tx.supportTicket.create({
          data: { organizationId: A(), subject: "x", source: "FORM" },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("staff", () => {
  it("see tickets of every company but never company data without a grant", async () => {
    const seen = await db.withUser(staff.id, async (tx) => ({
      tickets: await tx.supportTicket.count({
        where: { id: { in: [fa.ticket.id, fb.ticket.id] } },
      }),
      contacts: await tx.contact.count({ where: { id: { in: [fa.contact.id, fb.contact.id] } } }),
      requests: await tx.serviceRequest.count({ where: { id: fa.request.id } }),
    }));
    expect(seen).toEqual({ tickets: 2, contacts: 0, requests: 0 });
  });

  it("the support view without an active grant shows nothing", async () => {
    const n = await db
      .withSupport({ orgId: A(), adminUserId: staff.id }, (tx) => tx.contact.count())
      .catch(() => 0);
    expect(n).toBe(0);
  });

  it("an outsider (not staff) sees no tickets", async () => {
    const outsider = await createTestUser(db, "Outsider");
    expect(await db.withUser(outsider.id, (tx) => tx.supportTicket.count())).toBe(0);
  });
});

describe("company members", () => {
  it("never see support's internal notes", async () => {
    const bodies = await db.withMember({ orgId: A(), userId: a.owner.id }, (tx) =>
      tx.supportTicketMessage.findMany({ where: { ticketId: fa.ticket.id } }),
    );
    expect(bodies.some((m) => m.internal)).toBe(false);
    expect(bodies.length).toBeGreaterThan(0);
  });

  it("an agent sees only service requests of buyers they may see (record scope)", async () => {
    const mine = await buyer(A(), agent.id);
    const own = await sys(A(), (tx) =>
      createServiceRequest(tx, {
        orgId: A(),
        contactId: mine.id,
        category: "PAYMENT_QUERY",
        subject: "Receipt",
        source: "STAFF",
        actor: SYSTEM_ACTOR,
      }),
    );
    const ids = await db.withMember({ orgId: A(), userId: agent.id }, async (tx) =>
      (await tx.serviceRequest.findMany()).map((r) => r.id),
    );
    expect(ids).toContain(own.id);
    expect(ids).not.toContain(fa.request.id);
  });
});

describe("the AI advisor", () => {
  it("sees only its own verified buyer's service requests", async () => {
    const session = await sys(A(), (tx) =>
      tx.advisorSession.create({
        data: { organizationId: A(), channel: "WHATSAPP", contactId: fa.contact.id },
      }),
    );
    const other = await buyer(A());
    await sys(A(), (tx) =>
      createServiceRequest(tx, {
        orgId: A(),
        contactId: other.id,
        category: "GENERAL",
        subject: "Other buyer",
        source: "STAFF",
        actor: SYSTEM_ACTOR,
      }),
    );
    const seen = await db.withAdvisor(
      { orgId: A(), contactId: fa.contact.id, sessionId: session.id },
      async (tx) => (await tx.serviceRequest.findMany()).map((r) => r.contactId),
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([fa.contact.id]));
  });
});

describe("proactive alerts", () => {
  it("are de-duplicated: the same problem keeps one open alert", async () => {
    await sys(A(), (tx) =>
      reconcileAlerts(tx, A(), [{ kind: "WALLET_LOW", facts: { balance: "90" } }]),
    );
    const open = await sys(A(), (tx) =>
      tx.proactiveAlert.findMany({ where: { kind: "WALLET_LOW", status: "OPEN" } }),
    );
    expect(open).toHaveLength(1);
    expect(open[0]!.occurrences).toBeGreaterThanOrEqual(2);
  });

  it("close by themselves once the problem is gone", async () => {
    await sys(A(), (tx) => reconcileAlerts(tx, A(), []));
    expect(
      await sys(A(), (tx) =>
        tx.proactiveAlert.count({ where: { kind: "WALLET_LOW", status: "OPEN" } }),
      ),
    ).toBe(0);
  });
});

describe("buyer updates", () => {
  it("a blocked buyer update never reaches a provider (canContact through the hub)", async () => {
    await sys(A(), (tx) => installStarterTemplates(tx, A()));
    const phone = await sys(
      A(),
      async (tx) =>
        (await tx.contactPhone.findFirstOrThrow({ where: { contactId: fa.contact.id } })).e164,
    );
    await sys(A(), (tx) =>
      tx.suppression.create({
        data: { organizationId: A(), kind: "PHONE", value: phone, reason: "test" },
      }),
    );
    const sent = await sys(A(), (tx) =>
      sendBuyerUpdate(tx, {
        orgId: A(),
        requestId: fa.request.id,
        template: "service_request_update",
        vars: { message: "We will fix it tomorrow." },
        idempotencyKey: `test:${fa.request.id}:blocked`,
      }),
    );
    expect(sent).not.toBeNull();
    const m = sent!.message;
    if (m.channel !== "EMAIL") {
      expect(["BLOCKED", "SKIPPED", "FAILED"]).toContain(m.status);
      expect(m.providerMessageId ?? null).toBeNull();
    }
  });
});

describe("diagnostics and dashboards", () => {
  it("diagnostic tools are read-only, permission-checked and scoped", async () => {
    const denied = await db.withMember({ orgId: A(), userId: agent.id }, async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return runDiagnostic(tx, {
        orgId: A(),
        role: "AGENT",
        tool: "billing_status",
        args: {},
      });
    });
    expect(denied.allowed).toBe(false);

    const allowed = await db.withMember({ orgId: A(), userId: agent.id }, async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return runDiagnostic(tx, {
        orgId: A(),
        role: "AGENT",
        tool: "why_was_message_not_sent",
        args: { id: fa.contact.id },
      });
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.found).toBe(false);
  });

  it("dashboards respect record scope (owner sees all, agent sees own)", async () => {
    const today = todayIn();
    const ownerTotals = await db.withMember({ orgId: A(), userId: a.owner.id }, (tx) =>
      boardTotals(tx, { board: "sales", from: today, to: today, today }),
    );
    const agentTotals = await db.withMember({ orgId: A(), userId: agent.id }, (tx) =>
      boardTotals(tx, { board: "sales", from: today, to: today, today }),
    );
    expect(ownerTotals.totals.leads_new ?? 0n).toBeGreaterThan(agentTotals.totals.leads_new ?? 0n);
  });
});
