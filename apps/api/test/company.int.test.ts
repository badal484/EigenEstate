import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateToken, hashToken } from "@eigen/shared/node";
import {
  api,
  Browser,
  companyWithOwner,
  enableTwoStep,
  errorCode,
  eventTypes,
  type IntApp,
  intApp,
  member,
  ownerQuery,
  person,
  signedIn,
} from "./int-helpers.ts";

let t: IntApp;
beforeAll(async () => {
  t = await intApp();
});
afterAll(async () => t?.close());

const profile = { name: "Bodhi Test Homes", type: "DEVELOPER", city: "Lucknow", state: "UP" };

describe("company wizard", () => {
  it("creates the company with the creator as OWNER, step by step", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const session = (await b.get(api("/auth/session"))).json();
    expect(session.activeOrganization).toMatchObject({
      id: orgId,
      role: "OWNER",
      onboardingStep: "LANGUAGES",
    });
    expect(session.activeOrganization.permissions).toContain("ownership.transfer");
    expect(await eventTypes({ organizationId: orgId })).toContain("organization.created");

    const langs = await b.put(api("/organization/languages"), {
      defaultLocale: "mr",
      languages: ["mr", "hi", "en"],
    });
    expect(langs.json()).toMatchObject({ defaultLocale: "mr", onboardingStep: "TEAM" });
    const bad = await b.put(api("/organization/languages"), {
      defaultLocale: "ta",
      languages: ["hi"],
    });
    expect(errorCode(bad)).toBe("VALIDATION_FAILED");
    const done = await b.post(api("/organization/onboarding"), { step: "DONE" });
    expect(done.json().onboardingStep).toBe("DONE");
    // Steps never go backwards.
    const back = await b.post(api("/organization/onboarding"), { step: "TEAM" });
    expect(back.json().onboardingStep).toBe("DONE");

    const list = await b.patch(api("/organization/checklist"), {
      key: "connect_whatsapp",
      dismissed: true,
    });
    expect(list.json().checklist).toEqual([
      { key: "add_project", status: "TODO" },
      { key: "connect_whatsapp", status: "DISMISSED" },
      { key: "setup_ai_advisor", status: "TODO" },
      { key: "setup_voice_advisor", status: "TODO" },
      { key: "upload_documents", status: "TODO" },
      { key: "choose_plan", status: "TODO" },
    ]);
  });

  it("checks GSTIN, PAN and RERA formats", async () => {
    const { browser } = await signedIn(t);
    const bad = await browser.post(api("/organizations"), {
      ...profile,
      gstin: "27AAAPZ1234C1Z9",
      pan: "ABCDE12345",
    });
    expect(errorCode(bad)).toBe("VALIDATION_FAILED");
    const good = await browser.post(api("/organizations"), {
      ...profile,
      gstin: "27aaapz1234c1z0",
      pan: "AAAPZ1234C",
      reraNumber: "UPRERAPRJ123456",
    });
    expect(good.statusCode).toBe(201);
    expect(good.json()).toMatchObject({ gstin: "27AAAPZ1234C1Z0", pan: "AAAPZ1234C" });
  });

  it("edits the profile (org.edit) and records what changed", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const res = await b.put(api("/organization"), { ...profile, city: "Kanpur" });
    expect(res.json().city).toBe("Kanpur");
    expect(await eventTypes({ organizationId: orgId })).toContain("organization.updated");
    const viewer = await member(t, orgId, "VIEWER");
    expect(errorCode(await viewer.browser.put(api("/organization"), profile))).toBe("FORBIDDEN");
    expect((await viewer.browser.get(api("/organization"))).statusCode).toBe(200);
  });

  it("uploads a logo, and gives a clear error when storage is down", async () => {
    const { ownerBrowser: b } = await companyWithOwner(t);
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    const boundary = "----eigen-test";
    const multipart = (type: string) =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo"\r\nContent-Type: ${type}\r\n\r\n`,
        ),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
    const headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
    const up = await b.request("POST", api("/organization/logo"), undefined, {
      headers,
      payload: multipart("image/png"),
    });
    expect(up.statusCode).toBe(200);
    expect(up.json().hasLogo).toBe(true);
    const logo = await b.get(api("/organization/logo"));
    expect(logo.headers["content-type"]).toBe("image/png");
    expect(logo.rawPayload.equals(png)).toBe(true);
    const svg = await b.request("POST", api("/organization/logo"), undefined, {
      headers,
      payload: multipart("image/svg+xml"),
    });
    expect(errorCode(svg)).toBe("VALIDATION_FAILED");

    const down = await intApp({ storageOk: false });
    try {
      const o = await companyWithOwner(down);
      const res = await o.ownerBrowser.request("POST", api("/organization/logo"), undefined, {
        headers,
        payload: multipart("image/png"),
      });
      expect(res.statusCode).toBe(503);
      expect(errorCode(res)).toBe("STORAGE_UNAVAILABLE");
    } finally {
      await down.close();
    }
  });
});

describe("security settings", () => {
  it("keeps session limits within the platform limits", async () => {
    const { ownerBrowser: b } = await companyWithOwner(t);
    const above = await b.put(api("/organization/security"), {
      requireTwoStepForAdmins: false,
      sessionIdleHours: 48,
      sessionMaxDays: 7,
    });
    expect(errorCode(above)).toBe("VALIDATION_FAILED");
    const ok = await b.put(api("/organization/security"), {
      requireTwoStepForAdmins: false,
      sessionIdleHours: 4,
      sessionMaxDays: 7,
    });
    expect(ok.json()).toMatchObject({ sessionIdleHours: 4, sessionMaxDays: 7 });
  });

  it("requiring two-step makes admins without it set it up first", async () => {
    const { owner, ownerBrowser: b, orgId } = await companyWithOwner(t);
    const req = { requireTwoStepForAdmins: true, sessionIdleHours: null, sessionMaxDays: null };
    expect(errorCode(await b.put(api("/organization/security"), req))).toBe(
      "TWO_STEP_SETUP_REQUIRED",
    );
    await enableTwoStep(t.db, owner.id);
    expect((await b.put(api("/organization/security"), req)).statusCode).toBe(200);
    // Members below ADMIN are not affected.
    const agent = await member(t, orgId, "AGENT");
    expect((await agent.browser.get(api("/organization"))).statusCode).toBe(200);
    // An ADMIN without two-step can switch in, but company pages ask for setup first.
    const { user, browser } = await signedIn(t, "Admin2");
    const { addTestMember } = await import("@eigen/db/testing");
    await addTestMember(t.db, orgId, user.id, "ADMIN");
    await browser.post(api("/account/active-organization"), { organizationId: orgId });
    expect(errorCode(await browser.get(api("/organization")))).toBe("TWO_STEP_SETUP_REQUIRED");
    expect((await browser.get(api("/auth/session"))).json().twoStepSetupRequired).toBe(true);
  });

  it("a shorter company idle time ends sessions sooner", async () => {
    const { owner, ownerBrowser: b } = await companyWithOwner(t);
    await b.put(api("/organization/security"), {
      requireTwoStepForAdmins: false,
      sessionIdleHours: 1,
      sessionMaxDays: null,
    });
    await t.db.withUser(owner.id, (tx) =>
      tx.session.updateMany({ data: { lastSeenAt: new Date(Date.now() - 2 * 3_600_000) } }),
    );
    expect(errorCode(await b.get(api("/organization")))).toBe("SESSION_EXPIRED");
  });
});

describe("team permissions", () => {
  it("lists members; managers invite only roles at or below their own", async () => {
    const { orgId } = await companyWithOwner(t);
    const manager = await member(t, orgId, "MANAGER");
    const members = (await manager.browser.get(api("/team/members"))).json();
    expect(members).toHaveLength(2);
    const email = `inv-${randomUUID().slice(0, 8)}@example.com`;
    expect(
      errorCode(await manager.browser.post(api("/team/invitations"), { email, role: "ADMIN" })),
    ).toBe("ROLE_NOT_ALLOWED");
    expect(
      (await manager.browser.post(api("/team/invitations"), { email, role: "AGENT" })).statusCode,
    ).toBe(201);
    const agent = await member(t, orgId, "AGENT");
    expect(
      errorCode(
        await agent.browser.post(api("/team/invitations"), {
          email: `x-${email}`,
          role: "VIEWER",
        }),
      ),
    ).toBe("FORBIDDEN");
    const cp = await member(t, orgId, "CHANNEL_PARTNER");
    expect(errorCode(await cp.browser.get(api("/team/members")))).toBe("FORBIDDEN");
  });

  it("changes roles, deactivates, reactivates and removes members", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const agent = await member(t, orgId, "AGENT");
    const admin = await member(t, orgId, "ADMIN");
    const path = api(`/team/members/${agent.membershipId}`);
    expect((await b.patch(path, { role: "MANAGER" })).statusCode).toBe(200);
    expect(errorCode(await admin.browser.patch(path, { role: "OWNER" }))).toBe("ROLE_NOT_ALLOWED");
    expect((await b.post(`${path}/deactivate`)).statusCode).toBe(200);
    expect(errorCode(await agent.browser.get(api("/organization")))).toBe("FORBIDDEN");
    expect((await b.post(`${path}/reactivate`)).statusCode).toBe(200);
    expect((await agent.browser.get(api("/organization"))).statusCode).toBe(200);
    expect((await admin.browser.delete(path)).statusCode).toBe(200);
    expect(errorCode(await agent.browser.get(api("/organization")))).toBe("NO_ACTIVE_ORGANIZATION");
    const types = await eventTypes({ organizationId: orgId });
    for (const type of [
      "member.role_changed",
      "member.deactivated",
      "member.reactivated",
      "member.removed",
    ]) {
      expect(types).toContain(type);
    }
  });

  it("nobody can change their own role, and admins cannot touch owners", async () => {
    const { owner, ownerBrowser: b, orgId } = await companyWithOwner(t);
    const members = (await b.get(api("/team/members"))).json();
    const mine = members.find((m: { userId: string }) => m.userId === owner.id).membershipId;
    expect(errorCode(await b.patch(api(`/team/members/${mine}`), { role: "ADMIN" }))).toBe(
      "FORBIDDEN",
    );
    const admin = await member(t, orgId, "ADMIN");
    expect(errorCode(await admin.browser.delete(api(`/team/members/${mine}`)))).toBe(
      "ROLE_NOT_ALLOWED",
    );
  });

  it("another company's members and invitations are not found", async () => {
    const a = await companyWithOwner(t);
    const b = await companyWithOwner(t);
    const bMembers = (await b.ownerBrowser.get(api("/team/members"))).json();
    const res = await a.ownerBrowser.patch(api(`/team/members/${bMembers[0].membershipId}`), {
      role: "VIEWER",
    });
    expect(res.statusCode).toBe(404);
    const inv = await b.ownerBrowser.post(api("/team/invitations"), {
      email: `cross-${randomUUID().slice(0, 8)}@example.com`,
      role: "AGENT",
    });
    expect(
      (await a.ownerBrowser.delete(api(`/team/invitations/${inv.json().id}`))).statusCode,
    ).toBe(404);
    expect(
      (await a.ownerBrowser.post(api(`/team/invitations/${inv.json().id}/resend`))).statusCode,
    ).toBe(404);
  });

  it("transfers ownership after a recent Google sign-in (or a two-step code)", async () => {
    const { owner, ownerBrowser: b, orgId } = await companyWithOwner(t);
    const admin = await member(t, orgId, "ADMIN");
    // A sign-in older than a few minutes must be repeated first.
    const ownerSessions = () =>
      t.db.withUser(owner.id, (tx) =>
        tx.session.updateMany({
          where: { revokedAt: null },
          data: { createdAt: new Date(Date.now() - 11 * 60_000) },
        }),
      );
    await ownerSessions();
    const stale = await b.post(api("/team/ownership-transfer"), {
      toMembershipId: admin.membershipId,
    });
    expect(errorCode(stale)).toBe("RECENT_SIGN_IN_REQUIRED");
    await b.login(owner.email);
    await b.post(api("/account/active-organization"), { organizationId: orgId });
    const before = b.sessionCookie;
    const ok = await b.post(api("/team/ownership-transfer"), {
      toMembershipId: admin.membershipId,
    });
    expect(ok.statusCode).toBe(200);
    expect(b.sessionCookie).not.toBe(before);
    const members = (await b.get(api("/team/members"))).json();
    const roleOf = (id: string) => members.find((m: { userId: string }) => m.userId === id).role;
    expect(roleOf(admin.user.id)).toBe("OWNER");
    expect(roleOf(owner.id)).toBe("ADMIN");
    expect(await eventTypes({ organizationId: orgId })).toContain("ownership.transferred");
    // A former owner (now ADMIN) cannot transfer again.
    expect(
      errorCode(
        await b.post(api("/team/ownership-transfer"), { toMembershipId: admin.membershipId }),
      ),
    ).toBe("FORBIDDEN");
  });
});

describe("invitations", () => {
  /** Gives the invitation a link, as the worker does when it sends the email. */
  async function inviteLink(orgId: string, invitationId: string) {
    const token = generateToken();
    await t.db.withOrg(orgId, (tx) =>
      tx.invitation.update({ where: { id: invitationId }, data: { tokenHash: hashToken(token) } }),
    );
    return token;
  }

  it("pending list, resend and revoke", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const email = `pend-${randomUUID().slice(0, 8)}@example.com`;
    const created = (await b.post(api("/team/invitations"), { email, role: "AGENT" })).json();
    expect(errorCode(await b.post(api("/team/invitations"), { email, role: "AGENT" }))).toBe(
      "CONFLICT",
    );
    expect(
      (await b.get(api("/team/invitations"))).json().map((i: { email: string }) => i.email),
    ).toEqual([email]);
    expect((await b.post(api(`/team/invitations/${created.id}/resend`))).statusCode).toBe(200);
    expect((await b.delete(api(`/team/invitations/${created.id}`))).statusCode).toBe(200);
    expect((await b.get(api("/team/invitations"))).json()).toEqual([]);
    const types = await eventTypes({ organizationId: orgId });
    expect(types).toEqual(
      expect.arrayContaining(["member.invited", "member.invite_resent", "member.invite_revoked"]),
    );
  });

  it("an existing person accepts with the matching email; others are refused", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const invitee = await person(t.db, "Invitee", { verified: false });
    const inv = (
      await b.post(api("/team/invitations"), { email: invitee.email, role: "AGENT" })
    ).json();
    const token = await inviteLink(orgId, inv.id);

    const preview = await new Browser(t.app).post(api("/invitations/preview"), { token });
    expect(preview.json()).toMatchObject({
      email: invitee.email,
      role: "AGENT",
      status: "PENDING",
      accountExists: true,
    });

    const stranger = await signedIn(t, "Stranger");
    expect(errorCode(await stranger.browser.post(api("/invitations/accept"), { token }))).toBe(
      "INVITE_EMAIL_MISMATCH",
    );
    const ib = new Browser(t.app);
    await ib.login(invitee.email);
    const res = await ib.post(api("/invitations/accept"), { token });
    expect(res.statusCode).toBe(200);
    const session = (await ib.get(api("/auth/session"))).json();
    expect(session.activeOrganization).toMatchObject({ id: orgId, role: "AGENT" });
    expect(session.user.emailVerified).toBe(true);
    expect(errorCode(await ib.post(api("/invitations/accept"), { token }))).toBe("TOKEN_INVALID");
    expect(await eventTypes({ organizationId: orgId })).toContain("member.joined");
  });

  it("a new person signs up with Google from the invite, then accepts", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const email = `newbie-${randomUUID().slice(0, 8)}@example.com`;
    const inv = (await b.post(api("/team/invitations"), { email, role: "VIEWER" })).json();
    const token = await inviteLink(orgId, inv.id);
    const nb = new Browser(t.app);
    const signup = await nb.login(email, { name: "Nisha Rao", signup: true, next: "/invite" });
    expect(signup).toMatchObject({ status: "SIGNED_IN", location: "/invite" });
    const res = await nb.post(api("/invitations/accept"), { token });
    expect(res.statusCode).toBe(200);
    const session = (await nb.get(api("/auth/session"))).json();
    expect(session.user).toMatchObject({ email, emailVerified: true });
    expect(session.activeOrganization.role).toBe("VIEWER");
  });

  it("expired and revoked invitations do not work", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const invitee = await person(t.db);
    const inv = (
      await b.post(api("/team/invitations"), { email: invitee.email, role: "AGENT" })
    ).json();
    const token = await inviteLink(orgId, inv.id);
    await t.db.withOrg(orgId, (tx) =>
      tx.invitation.update({
        where: { id: inv.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      }),
    );
    const ib = new Browser(t.app);
    await ib.login(invitee.email);
    expect(errorCode(await ib.post(api("/invitations/accept"), { token }))).toBe("TOKEN_INVALID");
    expect((await ib.post(api("/invitations/preview"), { token })).json().status).toBe("EXPIRED");
  });

  it("inviting an existing member is refused", async () => {
    const { owner, ownerBrowser: b } = await companyWithOwner(t);
    expect(
      errorCode(await b.post(api("/team/invitations"), { email: owner.email, role: "AGENT" })),
    ).toBe("ALREADY_MEMBER");
  });
});

describe("company switcher and suspension", () => {
  it("switches companies and blocks a suspended company with a clear error", async () => {
    const one = await companyWithOwner(t, "First Co");
    const b = one.ownerBrowser;
    const second = await b.post(api("/organizations"), { ...profile, name: "Second Co" });
    const secondId = second.json().id;
    expect((await b.get(api("/auth/session"))).json().activeOrganization.id).toBe(secondId);
    const before = b.sessionCookie;
    await b.post(api("/account/active-organization"), { organizationId: one.orgId });
    expect(b.sessionCookie).not.toBe(before);
    expect((await b.get(api("/organization"))).json().id).toBe(one.orgId);

    const other = await companyWithOwner(t);
    expect(
      (await b.post(api("/account/active-organization"), { organizationId: other.orgId }))
        .statusCode,
    ).toBe(404);

    await ownerQuery("UPDATE organizations SET status = 'SUSPENDED' WHERE id = $1", [one.orgId]);
    const res = await b.get(api("/organization"));
    expect(res.statusCode).toBe(403);
    expect(errorCode(res)).toBe("ORGANIZATION_SUSPENDED");
    expect((await b.get(api("/auth/session"))).json().activeOrganization.status).toBe("SUSPENDED");
    await b.post(api("/account/active-organization"), { organizationId: secondId });
    expect(
      errorCode(await b.post(api("/account/active-organization"), { organizationId: one.orgId })),
    ).toBe("ORGANIZATION_SUSPENDED");
  });
});

describe("audit log", () => {
  it("shows company actions with filters; personal security entries stay private", async () => {
    const { owner, ownerBrowser: b, orgId } = await companyWithOwner(t);
    await b.post(api("/team/invitations"), {
      email: `aud-${randomUUID().slice(0, 8)}@example.com`,
      role: "AGENT",
    });
    const all = (await b.get(api("/audit-events"))).json();
    const actions = all.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(["organization.created", "member.invited"]));
    expect(actions).not.toContain("auth.login_succeeded");
    expect(all.items[0].actorName).toBe(owner.name);
    const filtered = (await b.get(api("/audit-events?action=member."))).json();
    expect(filtered.items.every((i: { action: string }) => i.action.startsWith("member."))).toBe(
      true,
    );
    const byPerson = (await b.get(api(`/audit-events?actorUserId=${owner.id}&pageSize=1`))).json();
    expect(byPerson.items).toHaveLength(1);
    expect(byPerson.total).toBeGreaterThanOrEqual(2);
    const future = (await b.get(api("/audit-events?from=2099-01-01"))).json();
    expect(future.items).toEqual([]);
    const manager = await member(t, orgId, "MANAGER");
    expect(errorCode(await manager.browser.get(api("/audit-events")))).toBe("FORBIDDEN");
  });
});

describe("data and privacy", () => {
  it("admins request exports; only owners request deletion; one open request per type", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    const admin = await member(t, orgId, "ADMIN");
    expect(
      (await admin.browser.post(api("/privacy-requests"), { type: "EXPORT" })).statusCode,
    ).toBe(201);
    expect(errorCode(await b.post(api("/privacy-requests"), { type: "EXPORT" }))).toBe("CONFLICT");
    expect(
      errorCode(await admin.browser.post(api("/privacy-requests"), { type: "DELETION" })),
    ).toBe("FORBIDDEN");
    expect((await b.post(api("/privacy-requests"), { type: "DELETION" })).statusCode).toBe(201);
    const list = (await b.get(api("/privacy-requests"))).json();
    expect(list.map((r: { type: string; status: string }) => [r.type, r.status])).toEqual([
      ["DELETION", "REQUESTED"],
      ["EXPORT", "REQUESTED"],
    ]);
    expect(await eventTypes({ organizationId: orgId })).toContain("privacy.request_created");
  });
});

describe("support access", () => {
  it("owners grant (max 72 h) and revoke; the session shows the banner time", async () => {
    const { ownerBrowser: b, orgId } = await companyWithOwner(t);
    expect(errorCode(await b.post(api("/support-access"), { hours: 73 }))).toBe(
      "VALIDATION_FAILED",
    );
    const grant = (
      await b.post(api("/support-access"), { hours: 24, reason: "Login issue" })
    ).json();
    expect(grant.active).toBe(true);
    const until = (await b.get(api("/auth/session"))).json().activeOrganization.supportAccessUntil;
    expect(until).toBe(grant.expiresAt);
    const agent = await member(t, orgId, "AGENT");
    expect(
      (await agent.browser.get(api("/auth/session"))).json().activeOrganization.supportAccessUntil,
    ).toBe(grant.expiresAt);
    expect(errorCode(await agent.browser.post(api("/support-access"), { hours: 1 }))).toBe(
      "FORBIDDEN",
    );
    expect((await b.delete(api(`/support-access/${grant.id}`))).statusCode).toBe(200);
    expect(
      (await b.get(api("/auth/session"))).json().activeOrganization.supportAccessUntil,
    ).toBeNull();
    const types = await eventTypes({ organizationId: orgId });
    expect(types).toEqual(
      expect.arrayContaining(["support_access.granted", "support_access.revoked"]),
    );
  });
});
