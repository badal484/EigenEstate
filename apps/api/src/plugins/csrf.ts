import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { AppError, ErrorCode } from "@eigen/shared";
import { replyOf } from "../http/request.ts";
import type { ApiRequest } from "../http/types.ts";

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

/** Gives every reply `ensureCsrfCookie()` and refuses changes without a matching token. */
export function csrf(opts: {
  secret: string;
  secureCookie: boolean;
  /** Paths that use no cookies at all (the public website form endpoint). */
  exemptPrefixes?: string[];
}): RequestHandler {
  return (expressReq, _res, next) => {
    const req = expressReq as unknown as ApiRequest;
    const reply = replyOf(req);
    reply.ensureCsrfCookie = () => {
      const existing = req.cookies[CSRF_COOKIE];
      if (isValidCsrfToken(opts.secret, existing)) return existing!;
      const token = createCsrfToken(opts.secret);
      reply.setCookie(CSRF_COOKIE, token, {
        path: "/",
        httpOnly: false,
        secure: opts.secureCookie,
        sameSite: "lax",
      });
      return token;
    };

    if (SAFE_METHODS.has(req.method)) return next();
    if (opts.exemptPrefixes?.some((p) => req.url.startsWith(p))) return next();
    const cookie = req.cookies[CSRF_COOKIE];
    const header = req.headers[CSRF_HEADER];
    if (typeof header !== "string" || header !== cookie || !isValidCsrfToken(opts.secret, header)) {
      return next(new AppError(ErrorCode.CSRF_FAILED));
    }
    next();
  };
}
