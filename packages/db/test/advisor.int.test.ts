/**
 * The AI advisor's database scope (ADR 0026): inside one conversation it sees only that
 * customer's own records and the company's catalogue, it cannot read the team's internal
 * tables, it cannot change the catalogue or settings, and it never sees another company.
 */
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/client.ts";
import { createTestDb, createTestOrganization, seedCrmFixture } from "../src/testing.ts";
import { ownerRoleClient } from "./helpers.ts";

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

/**
 * Company tables without an advisor_guard policy. Each one is protected another way:
 * the customer's own records are filtered by the advisor scope (contacts, enquiries, deals
 * and their children follow contact or deal visibility), and the advisor-only tables have
 * their own session policies. A new table must either get a guard or be added here on purpose.
 */
const ADVISOR_SCOPED_TABLES = [
  // Billing (ADR 0054): the advisor reads its company's plan and usage and may only add a
  // message DEBIT to the wallet (restrictive advisor_scope policies); webhooks are owner-only.
  "billing_accounts",
  "billing_webhook_events",
  "usage_records",
  "wallet_entries",
  // Support (Prompt 10): the advisor reads its verified buyer's own service requests and their
  // non-internal messages, may report snags, reads but never changes the desk settings; help
  // feedback is insert-by-own-user and staff-read only (the advisor has no user).
  "help_feedback",
  "service_desk_settings",
  "service_request_messages",
  "service_requests",
  "snags",
  "bookings",
  "consent_records",
  "contact_emails",
  "contact_phones",
  "contacts",
  "conversations",
  "customer_verifications",
  "deal_contacts",
  "deals",
  "enquiries",
  "enquiry_interests",
  "enquiry_requirement_versions",
  "message_status_events",
  "messages",
  "platform_audit_events",
  "site_visits",
].sort();

describe("advisor guard coverage", () => {
  it("every company table is guarded from the advisor or deliberately scoped", async () => {
    const { rows } = await owner.query<{ table: string }>(`
      SELECT c.relname AS table
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id'
       WHERE n.nspname = 'public' AND c.relkind = 'r'
         AND NOT EXISTS (SELECT 1 FROM pg_policy p
                          WHERE p.polrelid = c.oid AND p.polname LIKE 'advisor_guard%')
       ORDER BY 1`);
    expect(rows.map((r) => r.table)).toEqual(ADVISOR_SCOPED_TABLES);
  });
});

describe("advisor scope", () => {
  async function setup() {
    const a = await createTestOrganization(db, "Advisor A");
    const b = await createTestOrganization(db, "Advisor B");
    const fa = await seedCrmFixture(db, a.organization.id, a.owner.id);
    const fb = await seedCrmFixture(db, b.organization.id, b.owner.id);
    // A second customer in company A that the conversation must not see.
    const { other, session } = await db.withOrg(a.organization.id, async (tx) => ({
      other: {
        contact: await tx.contact.create({
          data: { organizationId: a.organization.id, name: "Other Buyer", ownerUserId: a.owner.id },
        }),
      },
      session: await tx.advisorSession.create({
        data: { organizationId: a.organization.id, channel: "WHATSAPP", contactId: fa.contact.id },
      }),
    }));
    const advisor = <T>(fn: Parameters<Db["withAdvisor"]>[1]) =>
      db.withAdvisor(
        { orgId: a.organization.id, contactId: fa.contact.id, sessionId: session.id },
        fn as never,
      ) as Promise<T>;
    return { a, b, fa, fb, other, session, advisor };
  }

  it("sees only its own customer's contact, enquiries and deals", async () => {
    const { fa, other, advisor } = await setup();
    const seen = await advisor<{ contacts: string[]; enquiries: string[]; deals: string[] }>(
      async (tx) => ({
        contacts: (await tx.contact.findMany()).map((c) => c.id),
        enquiries: (await tx.enquiry.findMany()).map((e) => e.id),
        deals: (await tx.deal.findMany()).map((d) => d.id),
      }),
    );
    expect(seen.contacts).toEqual([fa.contact.id]);
    expect(seen.enquiries).toEqual([fa.enquiry.id]);
    expect(seen.deals).toEqual([fa.deal.id]);
    expect(seen.contacts).not.toContain(other.contact.id);
  });

  it("reads the catalogue but cannot change it", async () => {
    const { fa, advisor } = await setup();
    const projects = await advisor<string[]>(async (tx) =>
      (await tx.project.findMany()).map((p) => p.id),
    );
    expect(projects).toContain(fa.project.id);
    await expect(
      advisor(async (tx) =>
        tx.$executeRawUnsafe(`UPDATE units SET status = 'SOLD' WHERE id = '${fa.unit.id}'`),
      ),
    ).resolves.toBe(0);
    await expect(
      advisor(async (tx) =>
        tx.project.createMany({
          data: [{ organizationId: fa.project.organizationId, name: "Injected", city: "Pune" }],
        }),
      ),
    ).rejects.toThrow();
  });

  it("cannot read the team's internal tables", async () => {
    const { advisor } = await setup();
    for (const table of [
      "memberships",
      "conversation_notes",
      "crm_tasks",
      "record_shares",
      "users",
      "audit_events",
      "activities",
      "advisor_turns",
      "lead_capture_keys",
    ]) {
      const rows = await advisor<Array<{ n: bigint }>>(async (tx) =>
        tx.$queryRawUnsafe(`SELECT count(*) AS n FROM ${table}`),
      );
      expect(Number(rows[0]!.n), table).toBe(0);
    }
  });

  it("sees only files and knowledge marked shareable", async () => {
    const { a, advisor } = await setup();
    await db.withOrg(a.organization.id, async (tx) => {
      await tx.crmFile.updateMany({ data: { shareable: false } });
      await tx.knowledgeSource.updateMany({ data: { status: "INDEXED" } });
      const first = await tx.crmFile.findFirstOrThrow();
      await tx.crmFile.update({ where: { id: first.id }, data: { shareable: true } });
      const k = await tx.knowledgeSource.findFirstOrThrow();
      await tx.knowledgeSource.update({ where: { id: k.id }, data: { shareable: false } });
      await tx.knowledgeSource.create({
        data: {
          organizationId: a.organization.id,
          kind: "FAQ",
          title: "Lifts",
          status: "INDEXED",
          question: "How many lifts?",
          answer: "Two lifts per tower.",
        },
      });
    });
    const seen = await advisor<{ files: number; knowledge: number; total: number }>(async (tx) => ({
      files: await tx.crmFile.count(),
      knowledge: await tx.knowledgeSource.count({ where: { shareable: false } }),
      total: await tx.knowledgeSource.count(),
    }));
    expect(seen.files).toBe(1);
    expect(seen.knowledge).toBe(0);
    expect(seen.total).toBeGreaterThan(0);
  });

  it("never sees another company, and needs a session to see anything", async () => {
    const { a, fb, session, advisor } = await setup();
    const leaked = await advisor<number>(async (tx) =>
      tx.contact.count({ where: { id: fb.contact.id } }),
    );
    expect(leaked).toBe(0);
    // A contact from company B with company A's session: nothing.
    const crossed = await db.withAdvisor(
      { orgId: a.organization.id, contactId: fb.contact.id, sessionId: session.id },
      (tx) => tx.contact.count(),
    );
    expect(crossed).toBe(0);
    await expect(
      db.withContext({ actor: "advisor", orgId: a.organization.id }, (tx) => tx.contact.count()),
    ).rejects.toThrow();
  });
});
