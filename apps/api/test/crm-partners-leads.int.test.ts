import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, errorCode, eventTypes, type IntApp, intApp, member } from "./int-helpers.ts";
import {
  createContact,
  createProject,
  crmCompany,
  expectStatus,
  fakePhone,
} from "./crm-helpers.ts";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
beforeAll(async () => {
  t = await intApp({ leadLimit: 1000 });
  a = await crmCompany(t);
  b = await crmCompany(t);
});
afterAll(async () => t?.close());

async function partner(firmName: string) {
  const firm = expectStatus(
    await a.owner.browser.post(api("/crm/partner-firms"), {
      name: firmName,
      status: "EMPANELLED",
      reraAgentNumber: "A51800000001",
      pan: "ABCDE1234F",
    }),
    201,
  );
  const p = await member(t, a.orgId, "CHANNEL_PARTNER");
  expectStatus(
    await a.owner.browser.patch(api(`/crm/members/${p.membershipId}/scope`), {
      channelPartnerFirmId: firm.id,
    }),
    200,
  );
  return { ...p, firm };
}

describe("channel partners", () => {
  it("registers a lead with a protection window; a second partner is turned away neutrally", async () => {
    const p1 = await partner("Test Realty Partners One");
    const p2 = await partner("Test Realty Partners Two");
    const project = await createProject(a.owner.browser);
    const phone = fakePhone();
    const reg = expectStatus(
      await p1.browser.post(api("/crm/lead-registrations"), {
        name: "Partner Buyer",
        phone,
        projectId: project.id,
        consentEvidence: "Customer agreed on call to be contacted",
      }),
      200,
    );
    expect(reg.result).toBe("REGISTERED");
    const days = (new Date(reg.registration.protectionEndsAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(59.9);
    expect(days).toBeLessThanOrEqual(60);
    const again = expectStatus(
      await p1.browser.post(api("/crm/lead-registrations"), {
        name: "Partner Buyer",
        phone,
        consentEvidence: "again",
      }),
      200,
    );
    expect(again).toEqual({
      result: "ALREADY_YOURS",
      protectionEndsAt: reg.registration.protectionEndsAt,
    });
    const rival = await p2.browser.post(api("/crm/lead-registrations"), {
      name: "Same Person",
      phone,
      consentEvidence: "agreed",
    });
    expect(rival.json()).toEqual({ result: "NOT_ACCEPTED" });
    expect(rival.body).not.toContain(p1.firm.name);
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining(["lead.registered", "lead.registration_rejected"]),
    );
    // Partner 1 sees the customer; partner 2 does not.
    const c1 = expectStatus(
      await p1.browser.get(api(`/crm/contacts/${reg.registration.contactId}`)),
      200,
    );
    expect(c1.channelPartnerFirmId).toBe(p1.firm.id);
    expect(
      (await p2.browser.get(api(`/crm/contacts/${reg.registration.contactId}`))).statusCode,
    ).toBe(404);
    expect(expectStatus(await p2.browser.get(api("/crm/lead-registrations")), 200)).toEqual([]);
    const portal = expectStatus(await p1.browser.get(api("/crm/partner-portal")), 200);
    expect(portal.firm.id).toBe(p1.firm.id);
    expect(portal.registrations[0].protectionEndsAt).toBe(reg.registration.protectionEndsAt);
    expect(portal.counts.enquiries).toBe(1);
    // Partners never see the company's own contacts.
    const own = await createContact(a.agent1.browser);
    expect((await p1.browser.get(api(`/crm/contacts/${own.id}`))).statusCode).toBe(404);
    // A customer the company already has is protected too (neutral answer).
    const known = expectStatus(
      await p1.browser.post(api("/crm/lead-registrations"), {
        name: "Known",
        phone: own.primaryPhone,
        consentEvidence: "agreed",
      }),
      200,
    );
    expect(known).toEqual({ result: "NOT_ACCEPTED" });
    // Partners cannot pick another firm or manage firms.
    expect(
      errorCode(
        await p1.browser.post(api("/crm/lead-registrations"), {
          name: "X",
          phone: fakePhone(),
          firmId: p2.firm.id,
          consentEvidence: "agreed",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      errorCode(await p1.browser.put(api(`/crm/partner-firms/${p1.firm.id}`), { name: "Renamed" })),
    ).toBe("FORBIDDEN");
    expect((await p1.browser.get(api(`/crm/partner-firms/${p2.firm.id}`))).statusCode).toBe(404);
  });

  it("a deal from a partner's lead keeps append-only attribution evidence", async () => {
    const p1 = await partner("Test Realty Partners Three");
    const reg = expectStatus(
      await p1.browser.post(api("/crm/lead-registrations"), {
        name: "Attrib Buyer",
        phone: fakePhone(),
        consentEvidence: "agreed on call",
      }),
      200,
    );
    const enquiry = expectStatus(
      await a.owner.browser.get(api(`/crm/enquiries/${reg.registration.enquiryId}`)),
      200,
    );
    const deal = expectStatus(
      await a.owner.browser.post(api("/crm/deals"), {
        title: "Partner deal",
        enquiryId: enquiry.id,
        contactIds: [enquiry.contactId],
      }),
      201,
    );
    expect(deal.channelPartnerFirmId).toBe(p1.firm.id);
    expectStatus(
      await a.owner.browser.post(api(`/crm/deals/${deal.id}/attribution`), {
        firmId: p1.firm.id,
        kind: "NOTE",
        note: "Partner attended the visit",
      }),
      201,
    );
    const ev = expectStatus(await p1.browser.get(api(`/crm/deals/${deal.id}/attribution`)), 200);
    expect(ev.map((e: { kind: string }) => e.kind)).toEqual(["REGISTRATION", "NOTE"]);
    expect(ev[0].details.registrationId).toBe(reg.registration.id);
    // Append-only: the app's database login cannot change or delete evidence.
    await expect(
      t.db.withOrg(a.orgId, (tx) =>
        tx.attributionEvidence.updateMany({
          where: { dealId: deal.id },
          data: { kind: "BOOKING" },
        }),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("firms of another company are invisible", async () => {
    const firm = expectStatus(
      await a.owner.browser.post(api("/crm/partner-firms"), { name: "Hidden Firm" }),
      201,
    );
    expect((await b.owner.browser.get(api(`/crm/partner-firms/${firm.id}`))).statusCode).toBe(404);
    expect(
      (await b.owner.browser.put(api(`/crm/partner-firms/${firm.id}`), { name: "x" })).statusCode,
    ).toBe(404);
    expect(
      expectStatus(await b.owner.browser.get(api("/crm/partner-firms")), 200).map(
        (f: { id: string }) => f.id,
      ),
    ).not.toContain(firm.id);
  });
});

describe("website lead capture", () => {
  const send = (body: Record<string, unknown>, origin?: string) =>
    t.app.inject({
      method: "POST",
      url: api("/public/leads"),
      headers: origin ? { origin } : {},
      payload: body,
    });

  it("captures a lead from an allowed domain with consent evidence and assigns it by the rules", async () => {
    const project = await createProject(a.owner.browser);
    const rule = expectStatus(
      await a.owner.browser.post(api("/crm/assignment-rules"), {
        name: "Web",
        userIds: [a.agent2.user.id],
        projectId: project.id,
      }),
      201,
    );
    const key = expectStatus(
      await a.owner.browser.post(api("/crm/lead-capture-keys"), {
        name: "Main site",
        allowedDomains: ["example.com"],
        consentText: {
          en: "I agree to be contacted about my enquiry.",
          hi: "मैं अपनी पूछताछ के बारे में संपर्क किए जाने के लिए सहमत हूँ।",
        },
        consentVersion: "v3",
        defaultProjectId: project.id,
      }),
      201,
    );
    expect(key.siteKey).toMatch(/^sk_/);
    const phone = fakePhone();
    const lead = {
      siteKey: key.siteKey,
      name: "वेब ग्राहक",
      phone: `0${phone.slice(3)}`,
      email: "web.lead@example.com",
      message: "Need a 2BHK",
      locale: "hi",
      consent: true,
    };
    expect((await send(lead, "https://www.example.com")).statusCode).toBe(200);
    const contacts = expectStatus(
      await a.agent2.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
      200,
    );
    expect(contacts.items).toHaveLength(1);
    const c = contacts.items[0];
    expect(c).toMatchObject({ source: "WEBSITE_FORM", ownerUserId: a.agent2.user.id });
    const consents = expectStatus(
      await a.agent2.browser.get(api(`/crm/contacts/${c.id}/consents`)),
      200,
    );
    expect(consents).toHaveLength(4);
    expect(consents[0].source).toContain("consent v3");
    expect(consents[0].evidence).toContain("मैं अपनी पूछताछ");
    const enquiries = expectStatus(
      await a.agent2.browser.get(api(`/crm/enquiries?contactId=${c.id}`)),
      200,
    );
    expect(enquiries.items[0]).toMatchObject({
      source: "WEBSITE_FORM",
      projectIds: [project.id],
      ownerUserId: a.agent2.user.id,
    });
    expect(await eventTypes({ organizationId: a.orgId })).toContain("lead.captured");
    // Same person again: matched, a new enquiry, no second contact.
    expect((await send(lead, "https://example.com")).statusCode).toBe(200);
    expect(
      expectStatus(
        await a.agent2.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
        200,
      ).items,
    ).toHaveLength(1);
    expect(
      expectStatus(await a.agent2.browser.get(api(`/crm/enquiries?contactId=${c.id}`)), 200).total,
    ).toBe(2);
    expectStatus(await a.owner.browser.delete(api(`/crm/assignment-rules/${rule.id}`)), 200);
  });

  it("refuses other domains, revoked keys and missing consent; ignores bots", async () => {
    const key = expectStatus(
      await a.owner.browser.post(api("/crm/lead-capture-keys"), {
        name: "Landing",
        allowedDomains: ["*.example.org"],
        consentText: { en: "I agree." },
        consentVersion: "1",
      }),
      201,
    );
    const lead = { siteKey: key.siteKey, name: "Bot Test", phone: fakePhone(), consent: true };
    expect(errorCode(await send(lead, "https://evil.example.net"))).toBe("SITE_KEY_INVALID");
    expect(errorCode(await send(lead))).toBe("SITE_KEY_INVALID");
    expect(errorCode(await send({ ...lead, consent: false }, "https://promo.example.org"))).toBe(
      "VALIDATION_FAILED",
    );
    expect(errorCode(await send({ ...lead, phone: "12" }, "https://promo.example.org"))).toBe(
      "VALIDATION_FAILED",
    );
    const botPhone = fakePhone();
    expect(
      (
        await send(
          { ...lead, phone: botPhone, website: "http://spam.example" },
          "https://promo.example.org",
        )
      ).statusCode,
    ).toBe(200);
    expect(
      expectStatus(
        await a.owner.browser.get(api(`/crm/contacts?q=${encodeURIComponent(botPhone)}`)),
        200,
      ).total,
    ).toBe(0);
    expectStatus(await a.owner.browser.post(api(`/crm/lead-capture-keys/${key.id}/revoke`)), 200);
    expect(errorCode(await send(lead, "https://promo.example.org"))).toBe("SITE_KEY_INVALID");
    expect(
      errorCode(
        await a.manager.browser.post(api("/crm/lead-capture-keys"), {
          name: "x",
          allowedDomains: ["example.com"],
          consentText: { en: "x" },
          consentVersion: "1",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      (await b.owner.browser.post(api(`/crm/lead-capture-keys/${key.id}/revoke`))).statusCode,
    ).toBe(404);
  });

  it("answers browser pre-flight checks from any site (no cookies) and gives a translated snippet", async () => {
    const pre = await t.app.inject({
      method: "OPTIONS",
      url: api("/public/leads"),
      headers: {
        origin: "https://www.example.com",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers["access-control-allow-origin"]).toBe("https://www.example.com");
    expect(pre.headers["access-control-allow-credentials"]).toBeUndefined();
    // The signed-in API still refuses unknown sites.
    const pre2 = await t.app.inject({
      method: "OPTIONS",
      url: api("/crm/contacts"),
      headers: { origin: "https://www.example.com", "access-control-request-method": "POST" },
    });
    expect(pre2.headers["access-control-allow-origin"]).toBeUndefined();
    const key = expectStatus(
      await a.owner.browser.post(api("/crm/lead-capture-keys"), {
        name: "Snippet",
        allowedDomains: ["example.com"],
        consentText: { en: "I agree.", hi: "मैं सहमत हूँ।" },
        consentVersion: "1",
      }),
      201,
    );
    const hi = expectStatus(
      await a.owner.browser.get(api(`/crm/lead-capture-keys/${key.id}/snippet?locale=hi`)),
      200,
    );
    expect(hi.html).toContain("मोबाइल नंबर");
    expect(hi.html).toContain("मैं सहमत हूँ।");
    expect(hi.html).toContain(key.siteKey);
    expect(hi.html).toContain('name="website"');
    const en = expectStatus(
      await a.owner.browser.get(api(`/crm/lead-capture-keys/${key.id}/snippet?locale=en`)),
      200,
    );
    expect(en.html).toContain("Mobile number");
  });

  it("limits submissions per IP address", async () => {
    const t2 = await intApp({ leadLimit: 2 });
    try {
      const go = () =>
        t2.app.inject({
          method: "POST",
          url: api("/public/leads"),
          headers: { origin: "https://example.com" },
          payload: {
            siteKey: "sk_unknown_key_for_test",
            name: "X",
            phone: fakePhone(),
            consent: true,
          },
        });
      expect((await go()).statusCode).toBe(403);
      expect((await go()).statusCode).toBe(403);
      expect(errorCode(await go())).toBe("RATE_LIMITED");
    } finally {
      await t2.close();
    }
  });
});
