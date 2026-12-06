import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createCsrfToken, isValidCsrfToken } from "../src/plugins/csrf.ts";
import { testApp } from "./helpers.ts";

const SECRET = "local-dev-only-session-secret-for-tests";

describe("CSRF tokens", () => {
  it("are signed with the session secret", () => {
    const t = createCsrfToken(SECRET);
    expect(isValidCsrfToken(SECRET, t)).toBe(true);
    expect(isValidCsrfToken("another-secret-another-secret-xx", t)).toBe(false);
    expect(isValidCsrfToken(SECRET, `${t.split(".")[0]}.forged`)).toBe(false);
    expect(isValidCsrfToken(SECRET, undefined)).toBe(false);
  });
});

describe("CSRF check", () => {
  let app: FastifyInstance;
  afterEach(async () => app?.close());

  it("sets a readable cookie and refuses changes without the matching header", async () => {
    ({ app } = await testApp());
    app.post("/api/v1/test-change", async () => ({ ok: true }));
    const get = await app.inject({ url: "/api/v1/auth/csrf" });
    const cookie = get.cookies.find((c) => c.name === "eigen_csrf");
    expect(cookie?.httpOnly).toBeFalsy();
    expect(cookie?.sameSite).toBe("Lax");
    const token = get.json().csrfToken as string;

    const none = await app.inject({ method: "POST", url: "/api/v1/test-change" });
    expect(none.statusCode).toBe(403);
    expect(none.json().error.code).toBe("CSRF_FAILED");

    const headerOnly = await app.inject({
      method: "POST",
      url: "/api/v1/test-change",
      headers: { "x-csrf-token": token },
    });
    expect(headerOnly.statusCode).toBe(403);

    const forged = createCsrfToken("attacker-secret-attacker-secret-xx");
    const wrongSig = await app.inject({
      method: "POST",
      url: "/api/v1/test-change",
      cookies: { eigen_csrf: forged },
      headers: { "x-csrf-token": forged },
    });
    expect(wrongSig.statusCode).toBe(403);

    const good = await app.inject({
      method: "POST",
      url: "/api/v1/test-change",
      cookies: { eigen_csrf: token },
      headers: { "x-csrf-token": token },
    });
    expect(good.statusCode).toBe(200);
  });

  it("reports Google as the sign-in method (FAKE outside production)", async () => {
    ({ app } = await testApp());
    const res = await app.inject({ url: "/api/v1/auth/providers" });
    expect(res.json()).toEqual({ google: true, fake: true, demo: false });
  });
});

describe("one source of CSRF cookies", () => {
  let app: FastifyInstance;
  afterEach(async () => app?.close());

  it("GET /auth/session never sets one (only /auth/csrf does), so parallel requests agree", async () => {
    ({ app } = await testApp());
    const res = await app.inject({ url: "/api/v1/auth/session" });
    expect(res.cookies.find((c) => c.name === "eigen_csrf")).toBeUndefined();
  });
});
