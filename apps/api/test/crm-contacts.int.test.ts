import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, errorCode, eventTypes, type IntApp, intApp } from "./int-helpers.ts";
import { createContact, createDeal, crmCompany, expectStatus, fakePhone } from "./crm-helpers.ts";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
});
afterAll(async () => t?.close());

const local = (e164: string) => `0${e164.slice(3, 8)} ${e164.slice(8)}`; // "090000 12345"

describe("contacts", () => {
  it("stores phones in E.164 and finds them by any format", async () => {
    const phone = fakePhone();
    const c = await createContact(a.owner.browser, {
      name: "राधा Test",
      phones: [{ phone: local(phone) }],
      emails: [{ email: "Radha.Test@Example.com" }],
      types: ["BUYER"],
      preferredLocale: "hi",
    });
    expect(c.primaryPhone).toBe(phone);
    for (const q of [phone, local(phone), phone.slice(-6), "radha.test@example", "राधा"]) {
      const res = expectStatus(
        await a.owner.browser.get(api(`/crm/contacts?q=${encodeURIComponent(q)}`)),
        200,
      );
      expect(res.items.map((x: { id: string }) => x.id)).toContain(c.id);
    }
  });

  it("refuses a second contact with the same phone and points to the existing one", async () => {
    const phone = fakePhone();
    const first = await createContact(a.agent1.browser, { phones: [{ phone }] });
    const dupOwnView = await a.agent1.browser.post(api("/crm/contacts"), {
      name: "Again",
      phones: [{ phone: local(phone) }],
    });
    expect(errorCode(dupOwnView)).toBe("DUPLICATE_CONTACT");
    expect(dupOwnView.json().error.details).toMatchObject({ contactId: first.id, visible: true });
    // Agent 2 cannot see agent 1's contact: told it exists, but not whose it is.
    const dupHidden = await a.agent2.browser.post(api("/crm/contacts"), {
      name: "Again",
      phones: [{ phone }],
    });
    expect(errorCode(dupHidden)).toBe("DUPLICATE_CONTACT");
    expect(dupHidden.json().error.details).toMatchObject({ visible: false, name: null });
    const check = expectStatus(
      await a.agent2.browser.get(
        api(`/crm/contacts/duplicate-check?phone=${encodeURIComponent(local(phone))}`),
      ),
      200,
    );
    expect(check.duplicate.visible).toBe(false);
    // The same number in another company is a different person record.
    await createContact(b.owner.browser, { phones: [{ phone }] });
  });

  it("blocks Aadhaar-like numbers in any free text", async () => {
    const r = await a.owner.browser.post(api("/crm/contacts"), {
      name: "Test",
      phones: [{ phone: fakePhone() }],
      notes: "Aadhaar 2345 6789 0124 given",
    });
    // 234567890124 passes the Verhoeff check only if valid; use a known valid one:
    const valid = await a.owner.browser.post(api("/crm/contacts"), {
      name: "Test",
      phones: [{ phone: fakePhone() }],
      notes: "id 4991 1866 5246",
    });
    expect([errorCode(r), errorCode(valid)]).toContain("AADHAAR_NOT_ALLOWED");
    expect(valid.statusCode).toBe(422);
    const c = await createContact(a.owner.browser);
    const patch = await a.owner.browser.patch(api(`/crm/contacts/${c.id}`), {
      tags: ["499118665246"],
    });
    expect(errorCode(patch)).toBe("AADHAAR_NOT_ALLOWED");
    const note = await a.owner.browser.post(api("/crm/activities"), {
      type: "NOTE",
      contactId: c.id,
      body: "his number 4991-1866-5246",
    });
    expect(errorCode(note)).toBe("AADHAAR_NOT_ALLOWED");
  });

  it("merges: everything moves to the kept contact; the other stays as 'merged into'", async () => {
    const keep = await createContact(a.owner.browser, { tags: ["vip"] });
    const other = await createContact(a.owner.browser, {
      tags: ["nri"],
      emails: [{ email: "merge.me@example.com" }],
    });
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${other.id}/consents`), {
        channel: "WHATSAPP",
        purpose: "SERVICE",
        status: "GRANTED",
        source: "call",
        evidence: "said yes on call",
      }),
      201,
    );
    const enquiry = expectStatus(
      await a.owner.browser.post(api("/crm/enquiries"), {
        contactId: other.id,
        purpose: "BUY_SELF_USE",
        ownerUserId: a.owner.user.id,
      }),
      201,
    );
    const deal = await createDeal(a.owner.browser, other.id);
    expect(
      errorCode(
        await a.agent1.browser.post(api(`/crm/contacts/${keep.id}/merge`), {
          mergeContactId: other.id,
        }),
      ),
    ).toBe("FORBIDDEN");
    const merged = expectStatus(
      await a.manager.browser.post(api(`/crm/contacts/${keep.id}/merge`), {
        mergeContactId: other.id,
      }),
      200,
    );
    expect(merged.tags.sort()).toEqual(["nri", "vip"]);
    expect(merged.phones).toHaveLength(2);
    expect(merged.emails.map((e: { email: string }) => e.email)).toContain("merge.me@example.com");
    expect(
      expectStatus(await a.owner.browser.get(api(`/crm/enquiries/${enquiry.id}`)), 200).contactId,
    ).toBe(keep.id);
    expect(
      expectStatus(await a.owner.browser.get(api(`/crm/deals/${deal.id}`)), 200).contacts[0].id,
    ).toBe(keep.id);
    const consents = expectStatus(
      await a.owner.browser.get(api(`/crm/contacts/${keep.id}/consents`)),
      200,
    );
    expect(consents[0].evidence).toContain(`copied from merged contact ${other.id}`);
    const gone = expectStatus(await a.owner.browser.get(api(`/crm/contacts/${other.id}`)), 200);
    expect(gone.mergedIntoId).toBe(keep.id);
    // Old consent records are untouched (append-only).
    const old = await t.db.withOrg(a.orgId, (tx) =>
      tx.consentRecord.count({ where: { contactId: other.id } }),
    );
    expect(old).toBe(1);
    expect(
      errorCode(await a.owner.browser.patch(api(`/crm/contacts/${other.id}`), { city: "Pune" })),
    ).toBe("CONTACT_MERGED");
    expect(
      errorCode(
        await a.owner.browser.post(api(`/crm/contacts/${keep.id}/merge`), {
          mergeContactId: other.id,
        }),
      ),
    ).toBe("CONTACT_MERGED");
    expect(await eventTypes({ organizationId: a.orgId })).toContain("contact.merged");
    const list = expectStatus(
      await a.owner.browser.get(api(`/crm/contacts?q=${encodeURIComponent(other.name)}`)),
      200,
    );
    expect(list.items.map((x: { id: string }) => x.id)).not.toContain(other.id);
  });

  it("assignment needs a reason and crm.assign, and is on the timeline", async () => {
    const c = await createContact(a.owner.browser);
    expect(
      errorCode(
        await a.agent1.browser.post(api(`/crm/contacts/${c.id}/assign`), {
          ownerUserId: a.agent1.user.id,
          reason: "mine",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      errorCode(
        await a.owner.browser.post(api(`/crm/contacts/${c.id}/assign`), {
          ownerUserId: a.agent1.user.id,
        }),
      ),
    ).toBe("VALIDATION_FAILED");
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${c.id}/assign`), {
        ownerUserId: a.agent1.user.id,
        reason: "Speaks Marathi",
      }),
      200,
    );
    const timeline = expectStatus(
      await a.agent1.browser.get(api(`/crm/contacts/${c.id}/timeline`)),
      200,
    );
    expect(timeline[0]).toMatchObject({ type: "ASSIGNMENT", body: "Speaks Marathi" });
    // Cannot assign to someone from another company.
    expect(
      (
        await a.owner.browser.post(api(`/crm/contacts/${c.id}/assign`), {
          ownerUserId: b.owner.user.id,
          reason: "x x x",
        })
      ).statusCode,
    ).toBe(404);
  });

  it("another company gets 404 on every contact route", async () => {
    const c = await createContact(a.owner.browser);
    for (const url of [
      `/crm/contacts/${c.id}`,
      `/crm/contacts/${c.id}/timeline`,
      `/crm/contacts/${c.id}/consents`,
      `/crm/contacts/${c.id}/can-contact?channel=CALL&purpose=SERVICE`,
    ]) {
      expect((await b.owner.browser.get(api(url))).statusCode).toBe(404);
    }
    expect(
      (await b.owner.browser.patch(api(`/crm/contacts/${c.id}`), { city: "X" })).statusCode,
    ).toBe(404);
    expect(
      (
        await b.owner.browser.post(api(`/crm/contacts/${c.id}/consents`), {
          channel: "CALL",
          purpose: "SERVICE",
          status: "GRANTED",
          source: "xx",
          evidence: "xxx",
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await b.owner.browser.post(api(`/crm/contacts/${c.id}/merge`), { mergeContactId: c.id }))
        .statusCode,
    ).toBeGreaterThanOrEqual(400);
  });
});

describe("consent and canContact", () => {
  // 2026-12-07 is a Monday. 09:00 IST = 03:30Z, 21:00 IST = 15:30Z.
  const at = (iso: string) => encodeURIComponent(iso);
  const can = async (id: string, channel: string, purpose: string, when: string) =>
    expectStatus(
      await a.owner.browser.get(
        api(`/crm/contacts/${id}/can-contact?channel=${channel}&purpose=${purpose}&at=${at(when)}`),
      ),
      200,
    );

  it("needs consent, respects 09:00-21:00 IST exactly, and withdrawal wins", async () => {
    const c = await createContact(a.owner.browser);
    expect((await can(c.id, "CALL", "SERVICE", "2026-12-07T06:00:00Z")).reason).toBe("NO_CONSENT");
    expectStatus(
      await a.agent1.browser.post(api(`/crm/contacts/${c.id}/consents`), {
        channel: "CALL",
        purpose: "SERVICE",
        status: "GRANTED",
        source: "call",
        evidence: "said yes",
      }),
      404,
    ); // not the agent's contact
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${c.id}/consents`), {
        channel: "CALL",
        purpose: "SERVICE",
        status: "GRANTED",
        source: "site visit form v1",
        evidence: "signed form",
      }),
      201,
    );
    expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T03:29:59Z")).toMatchObject({
      allowed: false,
      reason: "QUIET_HOURS",
    });
    expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T03:30:00Z")).toMatchObject({
      allowed: true,
      reason: "OK",
    });
    expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T15:29:59Z")).toMatchObject({
      allowed: true,
      reason: "OK",
    });
    expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T15:30:00Z")).toMatchObject({
      allowed: false,
      reason: "QUIET_HOURS",
    });
    // Local-testing switch (ignored in production): calls ring at any hour, nothing else changes.
    process.env.DEV_CALLS_ANY_HOUR = "true";
    try {
      expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T17:30:00Z")).toMatchObject({
        allowed: true,
      });
    } finally {
      delete process.env.DEV_CALLS_ANY_HOUR;
    }
    expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T17:30:00Z")).toMatchObject({
      allowed: false,
      reason: "QUIET_HOURS",
    });
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${c.id}/consents`), {
        channel: "CALL",
        purpose: "SERVICE",
        status: "WITHDRAWN",
        source: "call",
        evidence: "asked us to stop",
      }),
      201,
    );
    expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T06:00:00Z")).toMatchObject({
      allowed: false,
      reason: "WITHDRAWN",
    });
    process.env.DEV_CALLS_ANY_HOUR = "true";
    try {
      // The switch never overrides a withdrawal.
      expect(await can(c.id, "CALL", "SERVICE", "2026-12-07T17:30:00Z")).toMatchObject({
        allowed: false,
        reason: "WITHDRAWN",
      });
    } finally {
      delete process.env.DEV_CALLS_ANY_HOUR;
    }
    const history = expectStatus(
      await a.owner.browser.get(api(`/crm/contacts/${c.id}/consents`)),
      200,
    );
    expect(history.map((h: { status: string }) => h.status)).toEqual(["WITHDRAWN", "GRANTED"]);
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining(["consent.granted", "consent.withdrawn"]),
    );
  });

  it("company rules can only be stricter; avoided days and the weekly marketing limit apply", async () => {
    const c = await createContact(a.owner.browser);
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${c.id}/consents`), {
        channel: "WHATSAPP",
        purpose: "MARKETING",
        status: "GRANTED",
        source: "website",
        evidence: "ticked box",
      }),
      201,
    );
    const settings = expectStatus(await a.owner.browser.get(api("/crm/settings")), 200);
    expectStatus(
      await a.owner.browser.put(api("/crm/settings"), {
        ...settings,
        quietEndsMinute: 600,
        avoidDays: [0],
        maxMarketingPerWeek: 2,
      }),
      200,
    );
    try {
      expect((await can(c.id, "WHATSAPP", "MARKETING", "2026-12-07T04:00:00Z")).reason).toBe(
        "QUIET_HOURS",
      ); // 09:30 IST < 10:00
      expect((await can(c.id, "WHATSAPP", "MARKETING", "2026-12-07T05:00:00Z")).reason).toBe("OK");
      expect((await can(c.id, "WHATSAPP", "MARKETING", "2026-12-06T06:00:00Z")).reason).toBe(
        "AVOID_DAY",
      ); // Sunday
      await t.db.withOrg(a.orgId, (tx) =>
        tx.activity.createMany({
          data: [1, 2].map((d) => ({
            organizationId: a.orgId,
            type: "MESSAGE_SENT" as const,
            contactId: c.id,
            channel: "WHATSAPP" as const,
            purpose: "MARKETING" as const,
            occurredAt: new Date(`2026-12-0${d + 3}T06:00:00Z`),
          })),
        }),
      );
      expect((await can(c.id, "WHATSAPP", "MARKETING", "2026-12-07T06:00:00Z")).reason).toBe(
        "WEEKLY_LIMIT",
      );
      // Wider than the law is refused: the stricter rule always wins.
      expect(
        errorCode(
          await a.owner.browser.put(api("/crm/settings"), {
            ...settings,
            quietEndsMinute: 900,
            quietStartsMinute: 600,
          }),
        ),
      ).toBe("VALIDATION_FAILED");
      expect(errorCode(await a.manager.browser.put(api("/crm/settings"), settings))).toBe(
        "FORBIDDEN",
      );
    } finally {
      expectStatus(await a.owner.browser.put(api("/crm/settings"), settings), 200);
    }
  });

  it("marketing calls and SMS need a DND check (no registry configured = blocked)", async () => {
    const c = await createContact(a.owner.browser);
    for (const channel of ["CALL", "SMS", "WHATSAPP"]) {
      expectStatus(
        await a.owner.browser.post(api(`/crm/contacts/${c.id}/consents`), {
          channel,
          purpose: "MARKETING",
          status: "GRANTED",
          source: "form",
          evidence: "ticked",
        }),
        201,
      );
    }
    expect((await can(c.id, "CALL", "MARKETING", "2026-12-07T06:00:00Z")).reason).toBe(
      "DND_CHECK_NEEDED",
    );
    expect((await can(c.id, "SMS", "MARKETING", "2026-12-07T06:00:00Z")).reason).toBe(
      "DND_CHECK_NEEDED",
    );
    expect((await can(c.id, "WHATSAPP", "MARKETING", "2026-12-07T06:00:00Z")).reason).toBe("OK");
  });

  it("opt-out of everything and the suppression list block every channel", async () => {
    const c = await createContact(a.owner.browser, {
      emails: [{ email: "supp.test@example.com" }],
    });
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${c.id}/consents`), {
        channel: "EMAIL",
        purpose: "SERVICE",
        status: "GRANTED",
        source: "form",
        evidence: "ticked",
      }),
      201,
    );
    expect((await can(c.id, "EMAIL", "SERVICE", "2026-12-07T06:00:00Z")).reason).toBe("OK");
    const s = expectStatus(
      await a.owner.browser.post(api("/crm/suppressions"), {
        kind: "EMAIL",
        value: "Supp.Test@example.com",
        reason: "bounced",
      }),
      201,
    );
    expect(s.value).toBe("supp.test@example.com");
    expect((await can(c.id, "EMAIL", "SERVICE", "2026-12-07T06:00:00Z")).reason).toBe("SUPPRESSED");
    expectStatus(await a.owner.browser.post(api(`/crm/suppressions/${s.id}/lift`)), 200);
    expect((await can(c.id, "EMAIL", "SERVICE", "2026-12-07T06:00:00Z")).reason).toBe("OK");
    expect(
      errorCode(
        await a.agent1.browser.post(api("/crm/suppressions"), {
          kind: "EMAIL",
          value: "x@example.com",
          reason: "xx",
        }),
      ),
    ).toBe("FORBIDDEN");
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${c.id}/opt-out`), {
        evidence: "Customer email: please stop",
      }),
      200,
    );
    expect((await can(c.id, "EMAIL", "SERVICE", "2026-12-07T06:00:00Z")).reason).toBe("OPTED_OUT");
    const history = expectStatus(
      await a.owner.browser.get(api(`/crm/contacts/${c.id}/consents`)),
      200,
    );
    expect(history.filter((h: { status: string }) => h.status === "WITHDRAWN")).toHaveLength(8);
    expect(await eventTypes({ organizationId: a.orgId })).toContain("contact.opted_out");
  });
});

describe("record visibility (enforced by the database)", () => {
  it("an agent cannot read, update, search or export another agent's contact", async () => {
    const mine = await createContact(a.agent1.browser, { name: "Agent One Buyer" });
    const theirs = await createContact(a.agent2.browser, { name: "Agent Two Buyer" });
    const ag = a.agent1.browser;
    expect((await ag.get(api(`/crm/contacts/${mine.id}`))).statusCode).toBe(200);
    expect((await ag.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(404);
    expect((await ag.patch(api(`/crm/contacts/${theirs.id}`), { city: "Hacked" })).statusCode).toBe(
      404,
    );
    expect((await ag.get(api(`/crm/contacts/${theirs.id}/timeline`))).statusCode).toBe(404);
    const list = expectStatus(await ag.get(api("/crm/contacts?limit=200")), 200);
    expect(list.items.map((x: { id: string }) => x.id)).toContain(mine.id);
    expect(list.items.map((x: { id: string }) => x.id)).not.toContain(theirs.id);
    const search = expectStatus(
      await ag.get(api(`/crm/search?q=${encodeURIComponent(theirs.primaryPhone)}`)),
      200,
    );
    expect(search.contacts).toEqual([]);
    // Agents have no export permission; a manager's export would include both.
    expect(errorCode(await ag.get(api("/crm/export?entity=CONTACTS")))).toBe("FORBIDDEN");
    // The owner and the viewer see everything.
    expect((await a.owner.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(200);
    expect((await a.viewer.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(200);
    expect(
      (await a.viewer.browser.patch(api(`/crm/contacts/${theirs.id}`), { city: "x" })).statusCode,
    ).toBe(403);
    // Even with a forged owner, the database refuses a contact the agent could not see.
    expect(
      errorCode(
        await ag.post(api("/crm/contacts"), {
          name: "Sneaky",
          phones: [{ phone: fakePhone() }],
          ownerUserId: a.agent2.user.id,
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  it("sharing and scope changes apply immediately", async () => {
    const theirs = await createContact(a.agent2.browser);
    expect((await a.agent1.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(404);
    expectStatus(
      await a.manager.browser.post(api(`/crm/contacts/${theirs.id}/share`), {
        userId: a.agent1.user.id,
      }),
      200,
    );
    expect((await a.agent1.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(200);
    // A manager limited to their teams sees only their team's records, at once.
    const mgr = a.manager;
    expectStatus(
      await a.owner.browser.patch(api(`/crm/members/${mgr.membershipId}/scope`), {
        managerScope: "TEAMS",
      }),
      200,
    );
    expect((await mgr.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(404);
    const team = expectStatus(
      await a.owner.browser.post(api("/crm/teams"), {
        name: `West ${Date.now()}`,
        memberUserIds: [mgr.user.id, a.agent2.user.id],
      }),
      201,
    );
    expect((await mgr.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(200);
    expectStatus(
      await a.owner.browser.put(api(`/crm/teams/${team.id}`), {
        name: team.name,
        memberUserIds: [mgr.user.id],
      }),
      200,
    );
    expect((await mgr.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(404);
    expectStatus(
      await a.owner.browser.patch(api(`/crm/members/${mgr.membershipId}/scope`), {
        managerScope: "COMPANY",
      }),
      200,
    );
    expect((await mgr.browser.get(api(`/crm/contacts/${theirs.id}`))).statusCode).toBe(200);
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining([
        "member.scope_changed",
        "team.created",
        "team.updated",
        "contact.shared",
      ]),
    );
    // Promoting agent 1 to manager shows everything right away.
    const other = await createContact(a.agent2.browser);
    expect((await a.agent1.browser.get(api(`/crm/contacts/${other.id}`))).statusCode).toBe(404);
    const members = expectStatus(await a.owner.browser.get(api("/team/members")), 200);
    const m1 = members.find((x: { userId: string }) => x.userId === a.agent1.user.id);
    expectStatus(
      await a.owner.browser.patch(api(`/team/members/${m1.membershipId}`), { role: "MANAGER" }),
      200,
    );
    expect((await a.agent1.browser.get(api(`/crm/contacts/${other.id}`))).statusCode).toBe(200);
    expectStatus(
      await a.owner.browser.patch(api(`/team/members/${m1.membershipId}`), { role: "AGENT" }),
      200,
    );
    expect((await a.agent1.browser.get(api(`/crm/contacts/${other.id}`))).statusCode).toBe(404);
  });
});
