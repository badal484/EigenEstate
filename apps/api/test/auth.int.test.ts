import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateToken, hashToken } from "@eigen/shared/node";
import {
  api,
  Browser,
  enableTwoStep,
  errorCode,
  eventTypes,
  type IntApp,
  intApp,
  PASSWORD,
  person,
  signedIn,
} from "./int-helpers.ts";

let t: IntApp;
beforeAll(async () => {
  t = await intApp({ env: { LOGIN_MAX_FAILURES: "3" } });
});
afterAll(async () => t?.close());

const newEmail = () => `signup-${randomUUID().slice(0, 8)}@example.com`;

/** Creates a one-time link for a person, as the worker does when it sends the email. */
async function linkToken(
  userId: string,
  purpose: "VERIFY_EMAIL" | "RESET_PASSWORD",
  expiresInMs = 3_600_000,
) {
  const token = generateToken();
  await t.db.withContext({ actor: "system", userId }, (tx) =>
    tx.authToken.create({
      data: {
        userId,
        purpose,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + expiresInMs),
      },
    }),
  );
  return token;
}

describe("sign-up", () => {
  it("creates an unverified account, signs in and announces user.signed_up", async () => {
    const b = new Browser(t.app);
    const email = newEmail();
    const res = await b.post(api("/auth/signup"), {
      name: "Meera Shah",
      email: email.toUpperCase(),
      password: PASSWORD,
      locale: "hi",
      acceptTerms: true,
    });
    expect(res.statusCode).toBe(201);
    expect(b.sessionCookie).toBeTruthy();
    const cookie = res.cookies.find((c) => c.name === "eigen_session")!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe("Lax");
    const session = (await b.get(api("/auth/session"))).json();
    expect(session.user).toMatchObject({ email, locale: "hi", emailVerified: false });
    expect(await eventTypes({ userId: session.user.id })).toContain("user.signed_up");
    const [row] = (await t.db.withUser(session.user.id, (tx) => tx.user.findMany())).filter(
      (u) => u.id === session.user.id,
    );
    expect(row!.termsVersion).toMatch(/draft/);
    expect(row!.termsAcceptedAt).toBeInstanceOf(Date);
    expect(row!.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it("refuses weak passwords with the reasons", async () => {
    const res = await new Browser(t.app).post(api("/auth/signup"), {
      name: "Ravi Kumar",
      email: newEmail(),
      password: "password123",
      locale: "en",
      acceptTerms: true,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("PASSWORD_REJECTED");
    expect(res.json().error.details.problems).toContain("TOO_COMMON");
  });

  it("requires accepting the terms", async () => {
    const res = await new Browser(t.app).post(api("/auth/signup"), {
      name: "Ravi",
      email: newEmail(),
      password: PASSWORD,
      locale: "en",
      acceptTerms: false,
    });
    expect(errorCode(res)).toBe("VALIDATION_FAILED");
  });

  it("says when the email is taken", async () => {
    const existing = await person(t.db);
    const res = await new Browser(t.app).post(api("/auth/signup"), {
      name: "Again",
      email: existing.email,
      password: PASSWORD,
      locale: "en",
      acceptTerms: true,
    });
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe("EMAIL_IN_USE");
  });

  it("an unverified person cannot create a company", async () => {
    const user = await person(t.db, "Unverified", { verified: false });
    const b = new Browser(t.app);
    await b.login(user.email);
    const res = await b.post(api("/organizations"), {
      name: "Too Soon",
      type: "OTHER",
      city: "Pune",
      state: "MH",
    });
    expect(errorCode(res)).toBe("EMAIL_NOT_VERIFIED");
  });
});

describe("email verification", () => {
  it("works once; used, expired and unknown links are refused", async () => {
    const user = await person(t.db, "Verify", { verified: false });
    const token = await linkToken(user.id, "VERIFY_EMAIL");
    const b = new Browser(t.app);
    expect((await b.post(api("/auth/verify-email"), { token })).statusCode).toBe(200);
    expect(errorCode(await b.post(api("/auth/verify-email"), { token }))).toBe("TOKEN_INVALID");
    const expired = await linkToken(user.id, "VERIFY_EMAIL", -1000);
    expect(errorCode(await b.post(api("/auth/verify-email"), { token: expired }))).toBe(
      "TOKEN_INVALID",
    );
    expect(errorCode(await b.post(api("/auth/verify-email"), { token: generateToken() }))).toBe(
      "TOKEN_INVALID",
    );
    await b.login(user.email);
    expect((await b.get(api("/auth/session"))).json().user.emailVerified).toBe(true);
    expect(await eventTypes({ userId: user.id })).toContain("user.email_verified");
  });

  it("a reset link cannot verify an email", async () => {
    const user = await person(t.db, "Purpose", { verified: false });
    const token = await linkToken(user.id, "RESET_PASSWORD");
    expect(errorCode(await new Browser(t.app).post(api("/auth/verify-email"), { token }))).toBe(
      "TOKEN_INVALID",
    );
  });

  it("resend asks the worker for a new email", async () => {
    const user = await person(t.db, "Resend", { verified: false });
    const b = new Browser(t.app);
    await b.login(user.email);
    expect((await b.post(api("/auth/resend-verification"))).statusCode).toBe(202);
    expect(await eventTypes({ userId: user.id })).toContain("user.verification_requested");
  });
});

describe("login", () => {
  it("gives the same error for an unknown email and a wrong password", async () => {
    const user = await person(t.db);
    const unknown = await new Browser(t.app).login(newEmail());
    const wrong = await new Browser(t.app).login(user.email, "Wrong-Password-123");
    expect(unknown.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(unknown.json().error.code).toBe(wrong.json().error.code);
    expect(unknown.json().error.message).toBe(wrong.json().error.message);
  });

  it("pauses the account after too many failures, even for the right password", async () => {
    const user = await person(t.db, "Lock");
    for (let i = 0; i < 3; i++) await new Browser(t.app).login(user.email, "Wrong-Password-123");
    const right = await new Browser(t.app).login(user.email);
    expect(errorCode(right)).toBe("INVALID_CREDENTIALS");
    const types = await eventTypes({ userId: user.id });
    expect(types).toContain("auth.locked");
    expect(types.filter((x) => x === "auth.login_failed").length).toBe(4);
  });

  it("rotates the session secret on every login and logout ends it", async () => {
    const user = await person(t.db);
    const b = new Browser(t.app);
    await b.login(user.email);
    const first = b.sessionCookie;
    await b.login(user.email);
    expect(b.sessionCookie).not.toBe(first);
    const old = new Browser(t.app);
    old.cookies = { eigen_session: first! };
    // The first session still exists (a separate login), so it still works on its own.
    expect((await old.get(api("/auth/session"))).statusCode).toBe(200);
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

  it("flags a login from a new browser", async () => {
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

  it("is rate limited per email", async () => {
    const limited = await intApp({ limit: 2 });
    try {
      const user = await person(limited.db);
      const codes = [];
      for (let i = 0; i < 3; i++)
        codes.push((await new Browser(limited.app).login(user.email)).statusCode);
      expect(codes).toEqual([200, 200, 429]);
    } finally {
      await limited.close();
    }
  });

  it("company routes need a signed-in person", async () => {
    const res = await new Browser(t.app).get(api("/organization"));
    expect(res.statusCode).toBe(401);
    expect(errorCode(res)).toBe("UNAUTHENTICATED");
  });
});

describe("password reset", () => {
  it("forgot-password answers the same for unknown and known emails", async () => {
    const user = await person(t.db);
    const known = await new Browser(t.app).post(api("/auth/forgot-password"), {
      email: user.email,
    });
    const unknown = await new Browser(t.app).post(api("/auth/forgot-password"), {
      email: newEmail(),
    });
    expect(known.statusCode).toBe(202);
    expect(unknown.statusCode).toBe(202);
    expect(known.body).toBe(unknown.body);
    expect(await eventTypes({ userId: user.id })).toContain("user.password_reset_requested");
  });

  it("sets a new password, logs out every session, and works only once", async () => {
    const { user, browser } = await signedIn(t, "Reset");
    const token = await linkToken(user.id, "RESET_PASSWORD");
    const newPassword = "Monsoon-Terrace-4821";
    const res = await new Browser(t.app).post(api("/auth/reset-password"), {
      token,
      password: newPassword,
    });
    expect(res.statusCode).toBe(200);
    expect(errorCode(await browser.get(api("/auth/session")))).toBe("SESSION_EXPIRED");
    expect((await new Browser(t.app).login(user.email, newPassword)).statusCode).toBe(200);
    expect(errorCode(await new Browser(t.app).login(user.email, PASSWORD))).toBe(
      "INVALID_CREDENTIALS",
    );
    const again = await new Browser(t.app).post(api("/auth/reset-password"), {
      token,
      password: "Another-Fresh-Phrase-77",
    });
    expect(errorCode(again)).toBe("TOKEN_INVALID");
    const types = await eventTypes({ userId: user.id });
    expect(types).toContain("user.password_reset");
    expect(types).toContain("session.revoked");
  });

  it("refuses an expired link", async () => {
    const user = await person(t.db);
    const token = await linkToken(user.id, "RESET_PASSWORD", -1);
    const res = await new Browser(t.app).post(api("/auth/reset-password"), {
      token,
      password: "Monsoon-Terrace-4821",
    });
    expect(errorCode(res)).toBe("TOKEN_INVALID");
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
    expect((await b.login(user.email)).json().status).toBe("TWO_STEP_REQUIRED");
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

  it("can be turned off with the password, unless required", async () => {
    const { user, browser } = await signedIn(t);
    await enableTwoStep(t.db, user.id);
    const wrong = await browser.post(api("/account/two-step/disable"), {
      password: "Wrong-Password-123",
    });
    expect(errorCode(wrong)).toBe("INVALID_CREDENTIALS");
    const ok = await browser.post(api("/account/two-step/disable"), { password: PASSWORD });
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

  it("changing the password logs out other sessions and keeps this one", async () => {
    const user = await person(t.db);
    const a = new Browser(t.app);
    const b = new Browser(t.app);
    await a.login(user.email);
    await b.login(user.email);
    const res = await a.post(api("/account/password"), {
      currentPassword: PASSWORD,
      newPassword: "Coconut-Harbour-9071",
    });
    expect(res.statusCode).toBe(200);
    expect((await a.get(api("/auth/session"))).statusCode).toBe(200);
    expect(errorCode(await b.get(api("/auth/session")))).toBe("SESSION_EXPIRED");
  });
});
