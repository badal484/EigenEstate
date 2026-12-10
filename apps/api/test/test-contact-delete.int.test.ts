/**
 * Local testing only: "Delete contact (testing)" (ENABLE_TEST_CONTACT_DELETE). Off by default;
 * owners only; deletes the person with all their history in their own company only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, crmCompany, expectStatus } from "./crm-helpers.ts";
import { api, type IntApp, intApp } from "./int-helpers.ts";

const admin = process.env.ADMIN_DATABASE_URL;
const testDb = process.env.TEST_DATABASE_URL;

describe.skipIf(!admin || !testDb)("delete a contact for testing", () => {
  let on: IntApp;
  let off: IntApp;
  beforeAll(async () => {
    on = await intApp({
      env: {
        ENABLE_TEST_CONTACT_DELETE: "true",
        ADMIN_DATABASE_URL: admin!,
        DATABASE_URL: testDb!,
      },
    });
    off = await intApp();
  });
  afterAll(async () => {
    await on?.close();
    await off?.close();
  });

  it("is off by default: the button is hidden and the route answers 404", async () => {
    const a = await crmCompany(off);
    const c = await createContact(a.owner.browser);
    const flag = expectStatus(await a.owner.browser.get(api("/crm/testing/contact-delete")), 200);
    expect(flag).toEqual({ enabled: false });
    expectStatus(await a.owner.browser.delete(api(`/crm/contacts/${c.id}/testing`)), 404);
  });

  it("an owner deletes the person and their history; agents cannot; other companies are untouched", async () => {
    const a = await crmCompany(on);
    const b = await crmCompany(on);
    const c = await createContact(a.owner.browser, { notes: "test lead" });
    const other = await createContact(b.owner.browser);
    expect(
      expectStatus(await a.owner.browser.get(api("/crm/testing/contact-delete")), 200),
    ).toEqual({ enabled: true });
    expect(
      expectStatus(await a.agent1.browser.get(api("/crm/testing/contact-delete")), 200),
    ).toEqual({ enabled: false });
    expectStatus(await a.agent1.browser.delete(api(`/crm/contacts/${c.id}/testing`)), 403);
    // Another company's contact is not found for this owner.
    expectStatus(await a.owner.browser.delete(api(`/crm/contacts/${other.id}/testing`)), 404);

    const res = expectStatus(
      await a.owner.browser.delete(api(`/crm/contacts/${c.id}/testing`)),
      200,
    ) as { rows: Record<string, number> };
    expect(res.rows.contacts).toBe(1);
    expectStatus(await a.owner.browser.get(api(`/crm/contacts/${c.id}`)), 404);
    expectStatus(await b.owner.browser.get(api(`/crm/contacts/${other.id}`)), 200);
    // The same number can be added again as a brand-new lead.
    const again = await createContact(a.owner.browser, { phones: [{ phone: c.primaryPhone }] });
    expect(again.id).not.toBe(c.id);
  });
});
