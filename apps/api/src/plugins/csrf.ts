import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fp from "fastify-plugin";
import type { FastifyReply } from "fastify";
import { AppError, ErrorCode } from "@eigen/shared";

/**
 * CSRF protection: "signed double-submit cookie".
 * The API sets a readable cookie `eigen_csrf` (random value + HMAC signature). The web app
 * copies it into the `x-csrf-token` header on every change (POST/PUT/PATCH/DELETE).
 * Another site can make the browser send the cookie, but cannot read it to set the header.
 * The session cookie is also SameSite=Lax as a second layer.
 */
export const CSRF_COOKIE = "eigen_csrf";
export const CSRF_HEADER = "x-csrf-token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function createCsrfToken(secret: string): string {
  const value = randomBytes(18).toString("base64url");
  const sig = createHmac("sha256", secret).update(`csrf:${value}`).digest("base64url");
  return `${value}.${sig}`;
}

export function isValidCsrfToken(secret: string, token: string | undefined): boolean {
  if (!token) return false;
  const [value, sig] = token.split(".");
  if (!value || !sig) return false;
  const expected = createHmac("sha256", secret).update(`csrf:${value}`).digest();
  const given = Buffer.from(sig, "base64url");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

declare module "fastify" {
  interface FastifyReply {
    /** Makes sure the browser has a CSRF cookie; returns its value. */
    ensureCsrfCookie(): string;
  }
}

export const csrfPlugin = fp<{
  secret: string;
  secureCookie: boolean;
  /** Paths that use no cookies at all (the public website form endpoint). */
  exemptPrefixes?: string[];
}>(async (app, opts) => {
  app.decorateReply("ensureCsrfCookie", function (this: FastifyReply) {
    const existing = this.request.cookies[CSRF_COOKIE];
    if (isValidCsrfToken(opts.secret, existing)) return existing!;
    const token = createCsrfToken(opts.secret);
    this.setCookie(CSRF_COOKIE, token, {
      path: "/",
      httpOnly: false,
      secure: opts.secureCookie,
      sameSite: "lax",
    });
    return token;
  });

  app.addHook("onRequest", async (req) => {
    if (SAFE_METHODS.has(req.method)) return;
    if (opts.exemptPrefixes?.some((p) => req.url.startsWith(p))) return;
    const cookie = req.cookies[CSRF_COOKIE];
    const header = req.headers[CSRF_HEADER];
    if (typeof header !== "string" || header !== cookie || !isValidCsrfToken(opts.secret, header)) {
      throw new AppError(ErrorCode.CSRF_FAILED);
    }
  });
});
