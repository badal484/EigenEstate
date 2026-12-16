import type { ServerResponse } from "node:http";
import type { RequestHandler } from "express";

/**
 * CORS for one request. `allowOrigin` decides for the request's Origin header (absent for
 * same-origin requests and tools such as curl): false means no CORS headers at all.
 */
export interface CorsOptions {
  allowOrigin: (origin: string | undefined) => boolean;
  credentials: boolean;
  /** Methods a preflight may ask for. */
  methods: string;
  exposedHeaders?: string;
}

/** Adds a field to the Vary header once (keeps "*" as it is). */
function addVary(res: ServerResponse, field: string) {
  const current = res.getHeader("vary");
  if (current === undefined || current === "") {
    res.setHeader("vary", field);
    return;
  }
  const value = Array.isArray(current) ? current.join(", ") : String(current);
  if (value === "*") return;
  const fields = value.split(",").map((f) => f.trim().toLowerCase());
  if (fields.includes("*") || fields.includes(field.toLowerCase())) return;
  res.setHeader("vary", `${value}, ${field}`);
}

/**
 * The same answers @fastify/cors gave (the API used it until ADR 0092): the allowed Origin is
 * reflected, preflights (OPTIONS with Origin and Access-Control-Request-Method) are answered
 * 204 here, before CSRF and sign-in checks, and a preflight missing either header gets 400.
 * An origin that is not allowed gets no CORS headers, and its preflight finds no route (404).
 */
export function cors(choose: (url: string) => CorsOptions): RequestHandler {
  return (req, res, next) => {
    const options = choose(req.url);
    addVary(res, "Origin");
    const origin = req.headers.origin;
    if (!options.allowOrigin(origin)) return next();

    // Only an origin `allowOrigin` accepted is echoed: the CORS_ORIGINS list for the signed-in
    // API; any origin, without credentials, for the public widget routes (their site keys check
    // the domain).
    // nosemgrep: javascript.express.security.cors-misconfiguration.cors-misconfiguration
    if (origin) res.setHeader("access-control-allow-origin", origin);
    if (options.credentials) res.setHeader("access-control-allow-credentials", "true");
    if (options.exposedHeaders) {
      res.setHeader("access-control-expose-headers", options.exposedHeaders);
    }

    if (req.method !== "OPTIONS") return next();
    if (!origin || !req.headers["access-control-request-method"]) {
      res.statusCode = 400;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end("Invalid Preflight Request");
      return;
    }
    res.setHeader("access-control-allow-methods", options.methods);
    addVary(res, "Access-Control-Request-Headers");
    const asked = req.headers["access-control-request-headers"];
    if (asked !== undefined) res.setHeader("access-control-allow-headers", asked);
    res.statusCode = 204;
    res.setHeader("content-length", "0");
    res.end();
  };
}
