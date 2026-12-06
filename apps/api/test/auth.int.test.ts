import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  api,
  Browser,
  enableTwoStep,
  errorCode,
  eventTypes,
  type IntApp,
  intApp,
  person,
  signedIn,
} from "./int-helpers.ts";

let t: IntApp;
beforeAll(async () => {
  t = await intApp();
});
afterAll(async () => t?.close());

const newEmail = () => `signup-${randomUUID().slice(0, 8)}@example.com`;

async function userRow(userId: string) {
  return t.db.withUser(userId, (tx) => tx.user.findUniqueOrThrow({ where: { id: userId } }));
}

describe("sign-up with Google", () => {
  it("creates a verified account tied to the Google id, with the terms recorded", async () => {
    const b = new Browser(t.app);
    const email = newEmail();
    const res = await b.login(email.toUpperCase(), { name: "Meera Shah", signup: true });
    expect(res.status).toBe("SIGNED_IN");
    expect(res.location).toBe("/");
    const cookie = res.response.cookies.find((c) => c.name === "eigen_session")!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe("Lax");
    const session = (await b.get(api("/auth/session"))).json();
    expect(session.user).toMatchObject({ email, name: "Meera Shah", emailVerified: true });
    expect(await eventTypes({ userId: session.user.id })).toContain("user.signed_up");
    const row = await userRow(session.user.id);
    expect(row.googleSubject).toMatch(/^fake-/);
    expect(row.passwordHash).toBeNull();
    expect(row.termsVersion).toMatch(/draft/);
    expect(row.termsAcceptedAt).toBeInstanceOf(Date);
  });

  it("needs the Terms and Privacy tick", async () => {
    const res = await new Browser(t.app).get(api("/auth/google/start?intent=signup"));
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/\/signup\?error=TERMS_REQUIRED$/);
  });

  it("log in with an unknown Google account does not create one", async () => {
    const email = newEmail();
    const res = await new Browser(t.app).login(email);
    expect(res.status).toBe("NO_ACCOUNT");
    expect(res.location).toMatch(/^\/signup\?/);
    expect(res.response.cookies.find((c) => c.name === "eigen_session")).toBeUndefined();
  });

  it("refuses an email Google has not verified", async () => {
    const res = await new Browser(t.app).login(newEmail(), { signup: true, emailVerified: false });
    expect(res.status).toBe("EMAIL_NOT_VERIFIED");
  });
});

describe("log in with Google", () => {
  it("links an existing account at the first sign-in, then recognises the Google id", async () => {
    const user = await person(t.db, "Existing");
    const first = await new Browser(t.app).login(user.email);
    expect(first.status).toBe("SIGNED_IN");
    const row = await userRow(user.id);
    expect(row.googleSubject).toBeTruthy();
    expect(await eventTypes({ userId: user.id })).toContain("auth.google_linked");
    expect((await new Browser(t.app).login(user.email)).status).toBe("SIGNED_IN");
    const linked = (await eventTypes({ userId: user.id })).filter(
      (e) => e === "auth.google_linked",
    );
    expect(linked).toHaveLength(1);
  });

  it("a different Google account with the same email cannot take over", async () => {
    const user = await person(t.db, "Owned");
    expect((await new Browser(t.app).login(user.email)).status).toBe("SIGNED_IN");
    const intruder = await new Browser(t.app).login(user.email, { subject: "another-google-id" });
    expect(intruder.status).toBe("GOOGLE_ACCOUNT_MISMATCH");
    expect(intruder.response.cookies.find((c) => c.name === "eigen_session")).toBeUndefined();
    expect(await eventTypes({ userId: user.id })).toContain("auth.login_failed");
  });

  it("refuses a disabled account", async () => {
    const user = await person(t.db, "Disabled");
    await t.db.withUser(user.id, (tx) =>
      tx.user.update({ where: { id: user.id }, data: { status: "DISABLED" } }),
    );
    expect((await new Browser(t.app).login(user.email)).status).toBe("ACCOUNT_DISABLED");
  });

  it("refuses a wrong or missing state (another site cannot finish a sign-in)", async () => {
    const b = new Browser(t.app);
    const start = await b.get(api("/auth/google/start"));
    const nonce = new URL(String(start.headers.location)).searchParams.get("nonce")!;
    const { code } = (
      await b.post(api("/auth/google/fake-code"), {
        email: newEmail(),
        name: "X",
        nonce,
      })
    ).json();
    const forged = await b.get(
      api(`/auth/google/callback?${new URLSearchParams({ code, state: "forged-state-value" })}`),
    );
    expect(String(forged.headers.location)).toMatch(/error=SIGN_IN_EXPIRED/);
    const noCookie = await new Browser(t.app).get(
      api(`/auth/google/callback?${new URLSearchParams({ code, state: "x" })}`),
    );
    expect(String(noCookie.headers.location)).toMatch(/error=SIGN_IN_EXPIRED/);
  });

  it("refuses a code signed for another sign-in (nonce) or tampered with", async () => {
    const b = new Browser(t.app);
    const start = await b.get(api("/auth/google/start"));
    const state = new URL(String(start.headers.location)).searchParams.get("state")!;
    const { code } = (
      await b.post(api("/auth/google/fake-code"), {
        email: newEmail(),
        name: "X",
        nonce: "a-nonce-from-some-other-sign-in",
      })
    ).json();
    const res = await b.get(api(`/auth/google/callback?${new URLSearchParams({ code, state })}`));
    expect(String(res.headers.location)).toMatch(/error=GOOGLE_FAILED/);
    const b2 = new Browser(t.app);
    const start2 = await b2.get(api("/auth/google/start"));
    const state2 = new URL(String(start2.headers.location)).searchParams.get("state")!;
    const tampered = await b2.get(
      api(`/auth/google/callback?${new URLSearchParams({ code: `${code}x`, state: state2 })}`),
    );
    expect(String(tampered.headers.location)).toMatch(/error=GOOGLE_FAILED/);
  });

  it("only sends people back to pages of the web app", async () => {
    const user = await person(t.db, "Next");
    const ok = await new Browser(t.app).login(user.email, { next: "/team?tab=invites" });
    expect(ok.location).toBe("/team?tab=invites");
    for (const next of ["//evil.example.com", "https://evil.example.com", "/\\evil.example.com"]) {
      const res = await new Browser(t.app).login(user.email, { next });
      expect(res.location).toBe("/");
    }
  });

  it("rotates the session secret on every sign-in and logout ends it", async () => {
    const user = await person(t.db);
    const b = new Browser(t.app);
    await b.login(user.email);
    const first = b.sessionCookie;
    await b.login(user.email);
    expect(b.sessionCookie).not.toBe(first);
    const kept = b.sessionCookie!;
    expect((await b.post(api("/auth/logout"))).statusCode).toBe(200);
    const after = new Browser(t.app);
    after.cookies = { eigen_session: kept };
    const res = await after.get(api("/auth/session"));
    expect(res.statusCode).toBe(401);
    expect(errorCode(res)).toBe("SESSION_EXPIRED");
  });

  it("ends a session after the idle time", async () => {
    const { user, browser } = await signedIn(t);
    await t.db.withUser(user.id, (tx) =>
      tx.session.updateMany({ data: { lastSeenAt: new Date(Date.now() - 13 * 3_600_000) } }),
    );
    expect(errorCode(await browser.get(api("/auth/session")))).toBe("SESSION_EXPIRED");
  });

  it("flags a sign-in from a new browser", async () => {
    const user = await person(t.db, "Device");
    await new Browser(t.app, "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0").login(user.email);
    await new Browser(t.app, "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0").login(user.email);
    await new Browser(t.app, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1").login(
      user.email,
    );
    const rows = await t.db.withUser(user.id, (tx) =>
      tx.outboxEvent.findMany({
        where: { type: "auth.login_succeeded" },
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(rows.map((r) => (r.payload as { newDevice: boolean }).newDevice)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("is rate limited", async () => {
    const limited = await intApp({ limit: 2 });
    try {
      const user = await person(limited.db);
      const codes = [];
      for (let i = 0; i < 3; i++) {
        const res = await new Browser(limited.app).login(user.email);
        codes.push(res.status === "START_FAILED" ? res.response.statusCode : res.status);
      }
      expect(codes).toEqual(["SIGNED_IN", "SIGNED_IN", 429]);
    } finally {
      await limited.close();
    }
  });

  it("the old password routes are gone", async () => {
    const b = new Browser(t.app);
    for (const path of [
      "/auth/signup",
      "/auth/login",
      "/auth/forgot-password",
      "/auth/reset-password",
      "/auth/verify-email",
      "/account/password",
      "/invitations/accept-new",
    ]) {
      expect((await b.post(api(path), {})).statusCode, path).toBe(404);
    }
  });

  it("company routes need a signed-in person", async () => {
    const res = await new Browser(t.app).get(api("/organization"));
    expect(res.statusCode).toBe(401);
    expect(errorCode(res)).toBe("UNAUTHENTICATED");
  });
});

describe("two-step login", () => {
  it("setup → enable → login needs a code; codes and recovery codes work once", async () => {
    const { user, browser } = await signedIn(t, "Totp");
    const setup = await browser.post(api("/account/two-step/setup"));
    expect(setup.statusCode).toBe(200);
    const { secret, qrSvg, otpauthUri } = setup.json();
    expect(qrSvg).toContain("<svg");
    expect(otpauthUri).toContain(`secret=${secret}`);
    const { totpAt } = await import("../src/lib/security/totp.ts");
    const before = browser.sessionCookie;
    expect(errorCode(await browser.post(api("/account/two-step/enable"), { code: "000000" }))).toBe(
      "TWO_STEP_INVALID",
    );
    const enabled = await browser.post(api("/account/two-step/enable"), {
      code: totpAt(secret, Date.now()),
    });
    expect(enabled.statusCode).toBe(200);
    const codes: string[] = enabled.json().recoveryCodes;
    expect(codes).toHaveLength(10);
    expect(browser.sessionCookie).not.toBe(before);
    const stored = await t.db.withUser(user.id, (tx) => tx.recoveryCode.findMany());
    expect(stored.map((c) => c.codeHash)).not.toContain(codes[0]);

    const b = new Browser(t.app);
    expect((await b.login(user.email)).status).toBe("TWO_STEP_REQUIRED");
    expect(errorCode(await b.get(api("/account/sessions")))).toBe("TWO_STEP_REQUIRED");
    expect((await b.get(api("/auth/session"))).json().twoStepPending).toBe(true);
    // The code used to enable cannot be replayed.
    expect(
      errorCode(await b.post(api("/auth/two-step"), { code: totpAt(secret, Date.now()) })),
    ).toBe("TWO_STEP_INVALID");
    const pending = b.sessionCookie;
    const ok = await b.post(api("/auth/two-step"), { code: totpAt(secret, Date.now() + 30_000) });
    expect(ok.json().status).toBe("SIGNED_IN");
    expect(b.sessionCookie).not.toBe(pending);
    expect((await b.get(api("/account/sessions"))).statusCode).toBe(200);

    const c = new Browser(t.app);
    await c.login(user.email);
    expect((await c.post(api("/auth/two-step"), { code: codes[0] })).statusCode).toBe(200);
    const d = new Browser(t.app);
    await d.login(user.email);
    expect(errorCode(await d.post(api("/auth/two-step"), { code: codes[0] }))).toBe(
      "TWO_STEP_INVALID",
    );
    const types = await eventTypes({ userId: user.id });
    expect(types).toContain("mfa.enabled");
  });

  it("can be turned off with a current code", async () => {
    const { user, browser } = await signedIn(t);
    const totp = await enableTwoStep(t.db, user.id);
    const wrong = await browser.post(api("/account/two-step/disable"), { code: "000000" });
    expect(errorCode(wrong)).toBe("TWO_STEP_INVALID");
    const ok = await browser.post(api("/account/two-step/disable"), { code: totp.code() });
    expect(ok.statusCode).toBe(200);
    expect(await eventTypes({ userId: user.id })).toContain("mfa.disabled");
  });
});

describe("my sessions", () => {
  it("lists sessions and logs out one or all others", async () => {
    const user = await person(t.db);
    const a = new Browser(t.app);
    const b = new Browser(
      t.app,
      "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36",
    );
    const c = new Browser(t.app, "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0");
    for (const x of [a, b, c]) await x.login(user.email);
    const list = (await a.get(api("/account/sessions"))).json();
    expect(list).toHaveLength(3);
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const bId = list.find((s: { device: string }) => s.device === "Chrome on Android").id;
    expect((await a.delete(api(`/account/sessions/${bId}`))).statusCode).toBe(200);
    expect(errorCode(await b.get(api("/auth/session")))).toBe("SESSION_EXPIRED");
    expect((await c.get(api("/auth/session"))).statusCode).toBe(200);
    expect((await a.post(api("/account/sessions/revoke-others"))).statusCode).toBe(200);
    expect(errorCode(await c.get(api("/auth/session")))).toBe("SESSION_EXPIRED");
    expect((await a.get(api("/auth/session"))).statusCode).toBe(200);
  });

  it("cannot log out someone else's session", async () => {
    const one = await signedIn(t);
    const two = await signedIn(t);
    const [other] = (await two.browser.get(api("/account/sessions"))).json();
    expect((await one.browser.delete(api(`/account/sessions/${other.id}`))).statusCode).toBe(404);
  });
});
