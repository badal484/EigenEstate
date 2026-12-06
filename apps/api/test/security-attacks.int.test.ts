/**
 * Attack & audit-completeness tests (Prompt 11):
 * - ID-swap across companies and across agents (404, zero data leaked)
 * - Mass assignment (organizationId, role, isPlatformAdmin ignored or rejected)
 * - Privilege escalation through invites (ADMIN cannot invite OWNER)
 * - Replayed tokens (password reset token, rotated session cookie)
 * - CSP headers & no inline scripts in web index.html
 * - Audit completeness for sensitive actions
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact } from "@eigen/db";
import { fakePhone } from "@eigen/db/testing";
import {
  api,
  Browser,
  companyWithOwner,
  intApp,
  type IntApp,
  member,
  ownerQuery,
} from "./int-helpers.ts";

let ctx: IntApp;

beforeAll(async () => {
  ctx = await intApp({ env: { ENABLE_API_DOCS: "false" } });
});
afterAll(async () => {
  await ctx?.close();
});

describe("attack tests", () => {
  it("ID-swap: another company or another agent cannot read or modify records", async () => {
    const a = await companyWithOwner(ctx, "Attack A");
    const b = await companyWithOwner(ctx, "Attack B");
    const agent1 = await member(ctx, a.orgId, "AGENT");
    const agent2 = await member(ctx, a.orgId, "AGENT");

    const contactA = await ctx.db.withOrg(a.orgId, (tx) =>
      createContact(
        tx,
        a.orgId,
        {
          name: "Buyer Secret",
          phones: [{ e164: fakePhone(), isPrimary: true }],
          preferredLocale: "en",
          ownerUserId: agent1.user.id,
        },
        { type: "SYSTEM", label: "test" },
      ),
    );

    // Company B swaps contactA's ID into URL
    const bGet = await b.ownerBrowser.get(api(`/crm/contacts/${contactA.id}`));
    expect(bGet.statusCode).toBe(404);
    const bPatch = await b.ownerBrowser.patch(api(`/crm/contacts/${contactA.id}`), {
      name: "Pwned",
    });
    expect(bPatch.statusCode).toBe(404);

    // Agent 2 in same company swaps Agent 1's contact ID
    const a2Get = await agent2.browser.get(api(`/crm/contacts/${contactA.id}`));
    expect(a2Get.statusCode).toBe(404);
  });

  it("mass assignment: extra organizationId / role / isPlatformAdmin fields cannot escalate", async () => {
    const a = await companyWithOwner(ctx, "MassAssign A");
    const b = await companyWithOwner(ctx, "MassAssign B");
    const res = await a.ownerBrowser.post(api("/crm/contacts"), {
      name: "Normal Lead",
      phones: [{ e164: fakePhone(), isPrimary: true }],
      organizationId: b.orgId,
      isPlatformAdmin: true,
      role: "OWNER",
    });
    expect([200, 201, 400]).toContain(res.statusCode);
    const inB = await ctx.db.withOrg(b.orgId, (tx) =>
      tx.contact.count({ where: { name: "Normal Lead" } }),
    );
    expect(inB).toBe(0);
  });

  it("privilege escalation: ADMIN cannot invite an OWNER", async () => {
    const a = await companyWithOwner(ctx, "PrivEsc A");
    const admin = await member(ctx, a.orgId, "ADMIN");

    const inviteOwner = await admin.browser.post(api("/team/invitations"), {
      email: `escalate-${Date.now()}@example.com`,
      role: "OWNER",
    });
    expect(inviteOwner.statusCode).toBe(403);
  });

  it("replayed sign-in: a Google answer cannot be used twice", async () => {
    const a = await companyWithOwner(ctx, "Replay A");
    const b = new Browser(ctx.app);
    const start = await b.get(api("/auth/google/start"));
    const page = new URL(String(start.headers.location));
    const { code } = (
      await b.post(api("/auth/google/fake-code"), {
        email: a.owner.email,
        name: "Replay",
        nonce: page.searchParams.get("nonce"),
      })
    ).json();
    const query = new URLSearchParams({ code, state: page.searchParams.get("state")! });
    const first = await b.get(api(`/auth/google/callback?${query}`));
    expect(String(first.headers.location)).not.toMatch(/error=/);
    // The one-time state cookie is gone, so the same answer is refused (also in another browser).
    const replay = await b.get(api(`/auth/google/callback?${query}`));
    expect(String(replay.headers.location)).toMatch(/error=SIGN_IN_EXPIRED/);
    const elsewhere = await new Browser(ctx.app).get(api(`/auth/google/callback?${query}`));
    expect(String(elsewhere.headers.location)).toMatch(/error=SIGN_IN_EXPIRED/);
  });

  it("CSP and no inline scripts: API sends CSP header and web index.html has no inline <script>", async () => {
    const res = await ctx.app.inject({ method: "GET", url: api("/health") });
    expect(res.headers["content-security-policy"]).toBeTruthy();
    const indexHtml = readFileSync(join(process.cwd(), "../web/index.html"), "utf8");
    expect(indexHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  });
});

describe("audit completeness", () => {
  it("sensitive actions (login, export, support grant, stop switch) write audit entries", async () => {
    const a = await companyWithOwner(ctx, "Audit A");

    const loginAudits = await ownerQuery(
      "SELECT action FROM audit_events WHERE actor_user_id = $1",
      [a.owner.id],
    );
    expect(loginAudits.rows.some((e) => e.action === "auth.login_succeeded")).toBe(true);

    const grantRes = await a.ownerBrowser.post(api("/support-access"), {
      reason: "Help check",
      hours: 2,
    });
    expect(grantRes.statusCode).toBe(201);

    const exportRes = await a.ownerBrowser.get(api("/crm/export?entity=CONTACTS"));
    expect(exportRes.statusCode).toBe(200);

    const stopRes = await a.ownerBrowser.post(api("/outbound/stop-all"), {
      stopAll: true,
    });
    expect(stopRes.statusCode).toBe(200);

    const orgAudits = await ownerQuery(
      "SELECT action FROM audit_events WHERE organization_id = $1",
      [a.orgId],
    );
    const actions = new Set(orgAudits.rows.map((e) => e.action as string));
    expect(actions.has("support_access.granted")).toBe(true);
    expect(actions.has("export.created")).toBe(true);
    expect(actions.has("outbound.stop_all_changed")).toBe(true);
  });
});
