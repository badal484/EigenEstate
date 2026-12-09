import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processImportJob } from "@eigen/db";
import { api, errorCode, type IntApp, intApp } from "./int-helpers.ts";
import { createContact, crmCompany, expectStatus, fakePhone, upload } from "./crm-helpers.ts";

// "Leads we add are consented" (ADR 0072). Own companies: turning it on must not leak elsewhere.
let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
});
afterAll(async () => t?.close());

// Monday 2026-12-07, 11:30 India time: inside calling hours.
const MONDAY_NOON = encodeURIComponent("2026-12-07T06:00:00Z");
const URL = "/crm/settings/consent-on-add";

async function canCall(company: typeof a, id: string, purpose = "SERVICE") {
  return expectStatus(
    await company.owner.browser.get(
      api(`/crm/contacts/${id}/can-contact?channel=CALL&purpose=${purpose}&at=${MONDAY_NOON}`),
    ),
    200,
  );
}

describe("leads we add are consented", () => {
  it("is off by default: a new contact has no consent", async () => {
    expect(expectStatus(await a.owner.browser.get(api(URL)), 200)).toEqual({
      enabled: false,
      confirmedByUserId: null,
      confirmedAt: null,
    });
    const c = await createContact(a.owner.browser);
    expect((await canCall(a, c.id)).reason).toBe("NO_CONSENT");
  });

  it("only the owner turns it on, and only with the confirmation", async () => {
    expect(errorCode(await a.manager.browser.put(api(URL), { enabled: true, confirm: true }))).toBe(
      "FORBIDDEN",
    );
    expect(errorCode(await a.viewer.browser.put(api(URL), { enabled: true, confirm: true }))).toBe(
      "FORBIDDEN",
    );
    expect(errorCode(await a.owner.browser.put(api(URL), { enabled: true }))).toBe(
      "VALIDATION_FAILED",
    );
  });

  it("when on, new contacts are allowed with proof; old contacts, withdrawal and other companies are untouched", async () => {
    const before = await createContact(a.owner.browser);
    const on = expectStatus(
      await a.owner.browser.put(api(URL), { enabled: true, confirm: true }),
      200,
    );
    expect(on).toMatchObject({ enabled: true, confirmedByUserId: a.owner.user.id });
    expect(expectStatus(await a.agent1.browser.get(api(URL)), 200).enabled).toBe(true);

    const c = await createContact(a.owner.browser);
    expect(await canCall(a, c.id)).toMatchObject({ allowed: true, reason: "OK" });
    const consents = expectStatus(
      await a.owner.browser.get(api(`/crm/contacts/${c.id}/consents`)),
      200,
    ) as Array<{
      channel: string;
      purpose: string;
      status: string;
      source: string;
      evidence: string;
    }>;
    expect(consents).toHaveLength(8);
    expect(new Set(consents.map((x) => `${x.channel}/${x.purpose}`)).size).toBe(8);
    for (const x of consents) {
      expect(x.status).toBe("GRANTED");
      expect(x.source).toMatch(/Company confirmed/);
      expect(x.evidence).toContain(a.owner.user.id);
    }

    // A contact added before it was turned on is not changed.
    expect((await canCall(a, before.id)).reason).toBe("NO_CONSENT");

    // "Don't call me" still wins at once.
    expectStatus(
      await a.owner.browser.post(api(`/crm/contacts/${c.id}/consents`), {
        channel: "CALL",
        purpose: "SERVICE",
        status: "WITHDRAWN",
        source: "call",
        evidence: "said don't call me",
      }),
      201,
    );
    expect((await canCall(a, c.id)).reason).toBe("WITHDRAWN");

    // Company isolation: the other company's setting is still off.
    expect(expectStatus(await b.owner.browser.get(api(URL)), 200).enabled).toBe(false);
    const theirs = await createContact(b.owner.browser);
    expect((await canCall(b, theirs.id)).reason).toBe("NO_CONSENT");
  });

  it("an upload's explicit 'no' is kept; an empty consent cell follows the setting", async () => {
    const yes = fakePhone();
    const no = fakePhone();
    const csv = ["Name,Mobile,Consent", `Empty Cell,${yes},`, `Said No,${no},no`].join("\n");
    const preview = expectStatus(
      await upload(a.manager.browser, api("/crm/imports?kind=CONTACTS"), {
        name: "people.csv",
        type: "text/csv",
        content: csv,
      }),
      201,
    );
    const job = expectStatus(
      await a.manager.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
        mapping: preview.suggestedMapping,
        consentEvidence: "Expo sign-up sheet",
      }),
      200,
    );
    if (job.status === "QUEUED") await processImportJob(t.db, a.orgId, job.id);
    const find = async (phone: string) =>
      expectStatus(
        await a.owner.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
        200,
      ).items[0] as { id: string };
    expect((await canCall(a, (await find(yes)).id)).allowed).toBe(true);
    expect((await canCall(a, (await find(no)).id)).reason).toBe("NO_CONSENT");
  });

  it("turned off: new contacts need consent again", async () => {
    expect(expectStatus(await a.owner.browser.put(api(URL), { enabled: false }), 200)).toEqual({
      enabled: false,
      confirmedByUserId: null,
      confirmedAt: null,
    });
    const c = await createContact(a.owner.browser);
    expect((await canCall(a, c.id)).reason).toBe("NO_CONSENT");
  });
});
