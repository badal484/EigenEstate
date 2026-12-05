/**
 * Voice advisor tables (Prompt 6): calls follow record visibility, the number series must fit
 * the purpose, cross-company lookups return ids only, and a call ends exactly once.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/client.ts";
import {
  addTestMember,
  createTestDb,
  createTestOrganization,
  createTestUser,
  fakePhone,
  seedCrmFixture,
} from "../src/testing.ts";
import { appendCallTurn, contactForCaller, endCall, getVoiceSettings } from "../src/voice/index.ts";

let db: Db;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db?.disconnect();
});

describe("calls follow record visibility", () => {
  it("an agent sees calls with their own contacts only; company B sees none", async () => {
    const a = await createTestOrganization(db, "Voice A");
    const b = await createTestOrganization(db, "Voice B");
    const fa = await seedCrmFixture(db, a.organization.id, a.owner.id);
    await seedCrmFixture(db, b.organization.id, b.owner.id);
    const agent = await createTestUser(db, "Agent");
    await addTestMember(db, a.organization.id, agent.id, "AGENT");
    const mine = await db.withOrg(a.organization.id, async (tx) => {
      const contact = await tx.contact.create({
        data: { organizationId: a.organization.id, name: "Agent's buyer", ownerUserId: agent.id },
      });
      return tx.call.create({
        data: {
          organizationId: a.organization.id,
          direction: "OUTBOUND",
          contactId: contact.id,
          roomName: `call-${randomUUID()}`,
        },
      });
    });
    const seen = await db.withMember({ orgId: a.organization.id, userId: agent.id }, (tx) =>
      tx.call.findMany({ select: { id: true } }),
    );
    expect(seen.map((c) => c.id)).toEqual([mine.id]);
    const owner = await db.withMember({ orgId: a.organization.id, userId: a.owner.id }, (tx) =>
      tx.call.findMany({ select: { id: true } }),
    );
    expect(owner.map((c) => c.id).sort()).toEqual([mine.id, fa.call.id].sort());
    // Company B: nothing from A, by list or by id; updates change nothing.
    await db.withMember({ orgId: b.organization.id, userId: b.owner.id }, async (tx) => {
      expect(await tx.call.findUnique({ where: { id: mine.id } })).toBeNull();
      expect(await tx.callTurn.count({ where: { callId: fa.call.id } })).toBe(0);
      expect(await tx.phoneNumber.count({ where: { id: fa.number.id } })).toBe(0);
      const u = await tx.call.updateMany({ where: { id: mine.id }, data: { summary: "x" } });
      expect(u.count).toBe(0);
    });
  });
});

describe("phone numbers", () => {
  it("the database refuses a series that does not fit the purpose", async () => {
    const a = await createTestOrganization(db, "Series");
    await expect(
      db.withOrg(a.organization.id, (tx) =>
        tx.phoneNumber.create({
          data: {
            organizationId: a.organization.id,
            e164: fakePhone(),
            purpose: "OUTBOUND_PROMOTIONAL",
            series: "MOBILE",
            provider: "FAKE",
          },
        }),
      ),
    ).rejects.toThrow(/phone_numbers_series_check/);
  });

  it("an incoming number is found across companies, ids only", async () => {
    const a = await createTestOrganization(db, "Lookup");
    const fa = await seedCrmFixture(db, a.organization.id, a.owner.id);
    const rows = await db.prisma.$queryRaw<{ organization_id: string; phone_number_id: string }[]>`
      SELECT organization_id, phone_number_id FROM voice_number_lookup(${fa.number.e164})`;
    expect(rows).toEqual([{ organization_id: a.organization.id, phone_number_id: fa.number.id }]);
    const none = await db.prisma.$queryRaw<unknown[]>`
      SELECT * FROM voice_number_lookup(${"+919999999999"})`;
    expect(none).toEqual([]);
    const byRoom = await db.prisma.$queryRaw<{ call_id: string }[]>`
      SELECT call_id FROM voice_call_lookup(NULL, ${(await db.withOrg(a.organization.id, (tx) => tx.call.findUniqueOrThrow({ where: { id: fa.call.id } }))).roomName})`;
    expect(byRoom[0]?.call_id).toBe(fa.call.id);
  });
});

describe("call helpers", () => {
  it("a new caller becomes a contact with source CALL and an enquiry; a known one is matched", async () => {
    const a = await createTestOrganization(db, "Caller");
    const phone = fakePhone();
    const actor = { type: "SYSTEM" as const, label: "test" };
    const first = await db.withOrg(a.organization.id, (tx) =>
      contactForCaller(tx, a.organization.id, phone, actor),
    );
    expect(first.created).toBe(true);
    const contact = await db.withOrg(a.organization.id, (tx) =>
      tx.contact.findUniqueOrThrow({ where: { id: first.contactId } }),
    );
    expect(contact.source).toBe("CALL");
    const again = await db.withOrg(a.organization.id, (tx) =>
      contactForCaller(tx, a.organization.id, phone, actor),
    );
    expect(again).toEqual({
      contactId: first.contactId,
      enquiryId: first.enquiryId,
      created: false,
    });
  });

  it("transcript lines are numbered and a call ends once (one call.ended event)", async () => {
    const a = await createTestOrganization(db, "End");
    const orgId = a.organization.id;
    await db.withOrg(orgId, async (tx) => {
      const settings = await getVoiceSettings(tx, orgId);
      expect(settings.maxCallMinutes).toBe(15);
      expect(settings.recordingRetentionDays).toBe(90);
      const call = await tx.call.create({
        data: {
          organizationId: orgId,
          direction: "BROWSER",
          roomName: `call-${randomUUID()}`,
          sealedVault: "sealed",
          status: "IN_PROGRESS",
        },
      });
      expect(await appendCallTurn(tx, call, { speaker: "AGENT", text: "Hello" })).toBe(1);
      expect(await appendCallTurn(tx, call, { speaker: "CALLER", text: "Hi" })).toBe(2);
      const ended = await endCall(tx, call.id, "COMPLETED");
      expect(ended?.status).toBe("COMPLETED");
      expect(ended?.sealedVault).toBeNull();
      expect(await endCall(tx, call.id, "FAILED")).toBeNull();
      const events = await tx.outboxEvent.findMany({ where: { type: "call.ended" } });
      expect(
        events.filter((e) => (e.payload as { callId: string }).callId === call.id),
      ).toHaveLength(1);
    });
  });
});
