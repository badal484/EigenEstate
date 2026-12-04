import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  api,
  Browser,
  companyWithOwner,
  enableTwoStep,
  errorCode,
  type IntApp,
  intApp,
  makePlatformAdmin,
  member,
  ownerQuery,
  person,
} from "./int-helpers.ts";

let t: IntApp;
beforeAll(async () => {
  t = await intApp();
});
afterAll(async () => t?.close());

/** A platform admin signed in with password + two-step code. */
async function staff() {
  const user = await person(t.db, "Staff");
  await makePlatformAdmin(user.id);
  const { code } = await enableTwoStep(t.db, user.id);
  const browser = new Browser(t.app);
  expect((await browser.login(user.email)).json().status).toBe("TWO_STEP_REQUIRED");
  expect((await browser.post(api("/auth/two-step"), { code: code() })).statusCode).toBe(200);
  return { user, browser };
}

const platformAudit = async (adminUserId: string) =>
  (
    await ownerQuery(
      "SELECT action FROM platform_audit_events WHERE admin_user_id = $1 ORDER BY created_at",
      [adminUserId],
    )
  ).rows.map((r: { action: string }) => r.action);

describe("platform area access", () => {
  it("is invisible to company members", async () => {
    const { ownerBrowser } = await companyWithOwner(t);
    const res = await ownerBrowser.get(api("/platform/companies"));
    expect(res.statusCode).toBe(404);
  });

  it("staff must set up two-step login first", async () => {
    const user = await person(t.db, "NewStaff");
    await makePlatformAdmin(user.id);
    const b = new Browser(t.app);
    await b.login(user.email);
    expect(errorCode(await b.get(api("/platform/companies")))).toBe("TWO_STEP_SETUP_REQUIRED");
    expect((await b.get(api("/auth/session"))).json().twoStepSetupRequired).toBe(true);
    // ...and cannot turn two-step off once it is on.
    await enableTwoStep(t.db, user.id);
    const c = new Browser(t.app);
    await c.login(user.email);
    expect(errorCode(await c.get(api("/platform/companies")))).toBe("TWO_STEP_REQUIRED");
  });
});

describe("platform features", () => {
  it("lists and searches companies, shows a summary, and audits every look", async () => {
    const { orgId } = await companyWithOwner(t, "Zephyr Searchable Estates");
    const s = await staff();
    const list = (await s.browser.get(api("/platform/companies?search=Zephyr"))).json();
    expect(list.items.map((i: { id: string }) => i.id)).toContain(orgId);
    expect(list.items[0]).toMatchObject({ type: "BROKERAGE", city: "Pune", memberCount: 1 });
    const detail = (await s.browser.get(api(`/platform/companies/${orgId}`))).json();
    expect(detail).toMatchObject({ id: orgId, ownerCount: 1, status: "ACTIVE" });
    expect((await s.browser.get(api("/platform/signups"))).statusCode).toBe(200);
    expect((await s.browser.get(api("/platform/failed-jobs"))).statusCode).toBe(200);
    expect(await platformAudit(s.user.id)).toEqual([
      "platform.organizations.listed",
      "platform.organization.viewed",
      "platform.signups.listed",
      "platform.failed_jobs.listed",
    ]);
  });

  it("suspends and reactivates a company; members are blocked meanwhile", async () => {
    const { ownerBrowser, orgId } = await companyWithOwner(t);
    const s = await staff();
    expect(
      errorCode(await s.browser.post(api(`/platform/companies/${orgId}/suspend`), { reason: "" })),
    ).toBe("VALIDATION_FAILED");
    const res = await s.browser.post(api(`/platform/companies/${orgId}/suspend`), {
      reason: "Unpaid invoice (test)",
    });
    expect(res.json()).toEqual({ changed: true });
    expect(errorCode(await ownerBrowser.get(api("/organization")))).toBe("ORGANIZATION_SUSPENDED");
    await s.browser.post(api(`/platform/companies/${orgId}/reactivate`));
    expect((await ownerBrowser.get(api("/organization"))).statusCode).toBe(200);
    const audit = (await ownerBrowser.get(api("/audit-events?action=organization."))).json();
    const suspended = audit.items.find(
      (i: { action: string }) => i.action === "organization.suspended",
    );
    expect(suspended).toMatchObject({ actorType: "PLATFORM_ADMIN", actorName: s.user.name });
  });
});

describe("support access (proof: no grant, no company data)", () => {
  it("without a grant, staff cannot read company data in any way", async () => {
    const { orgId } = await companyWithOwner(t);
    const s = await staff();
    const view = await s.browser.get(api(`/platform/companies/${orgId}/support-view`));
    expect(view.statusCode).toBe(403);
    expect(view.body).not.toContain("@example.com");
    // Staff are not members: company routes have no company to work in.
    expect(errorCode(await s.browser.get(api("/team/members")))).toBe("NO_ACTIVE_ORGANIZATION");
    expect(
      (await s.browser.post(api("/account/active-organization"), { organizationId: orgId }))
        .statusCode,
    ).toBe(404);
    // Even directly in the database, the support context returns nothing without a grant.
    const rows = await t.db.withSupport({ orgId, adminUserId: s.user.id }, (tx) =>
      Promise.all([tx.organization.count(), tx.membership.count(), tx.auditEvent.count()]),
    );
    expect(rows).toEqual([0, 0, 0]);
    expect(await platformAudit(s.user.id)).toContain("platform.support_view.denied");
  });

  it("with a grant, staff get a read-only view that the company sees in its audit log", async () => {
    const { owner, ownerBrowser, orgId } = await companyWithOwner(t);
    await member(t, orgId, "AGENT");
    const s = await staff();
    const grant = (await ownerBrowser.post(api("/support-access"), { hours: 2 })).json();
    const view = await s.browser.get(api(`/platform/companies/${orgId}/support-view`));
    expect(view.statusCode).toBe(200);
    expect(view.json().members.map((m: { email: string }) => m.email)).toContain(owner.email);
    expect(view.json().members).toHaveLength(2);

    const audit = (await ownerBrowser.get(api("/audit-events?action=support_access.used"))).json();
    expect(audit.items[0]).toMatchObject({ actorType: "PLATFORM_ADMIN", actorName: s.user.name });
    expect(await platformAudit(s.user.id)).toContain("platform.support_view.opened");

    await ownerBrowser.delete(api(`/support-access/${grant.id}`));
    expect((await s.browser.get(api(`/platform/companies/${orgId}/support-view`))).statusCode).toBe(
      403,
    );
  });

  it("an expired grant gives no access", async () => {
    const { ownerBrowser, orgId } = await companyWithOwner(t);
    const s = await staff();
    const grant = (await ownerBrowser.post(api("/support-access"), { hours: 1 })).json();
    await t.db.withOrg(orgId, (tx) =>
      tx.supportAccessGrant.update({
        where: { id: grant.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      }),
    );
    expect((await s.browser.get(api(`/platform/companies/${orgId}/support-view`))).statusCode).toBe(
      403,
    );
  });

  it("a grant for one company does not open another", async () => {
    const a = await companyWithOwner(t);
    const b = await companyWithOwner(t);
    const s = await staff();
    await a.ownerBrowser.post(api("/support-access"), { hours: 1 });
    expect(
      (await s.browser.get(api(`/platform/companies/${a.orgId}/support-view`))).statusCode,
    ).toBe(200);
    expect(
      (await s.browser.get(api(`/platform/companies/${b.orgId}/support-view`))).statusCode,
    ).toBe(403);
  });

  it("a person who is not staff gets nothing from the support context even with a grant", async () => {
    const { ownerBrowser, orgId } = await companyWithOwner(t);
    await ownerBrowser.post(api("/support-access"), { hours: 1 });
    const outsider = await person(t.db);
    const rows = await t.db.withSupport({ orgId, adminUserId: outsider.id }, (tx) =>
      tx.membership.count(),
    );
    expect(rows).toBe(0);
  });
});
