import { randomUUID } from "node:crypto";
import fp from "fastify-plugin";
import { type Locale, resolveLocale } from "@eigen/shared";

declare module "fastify" {
  interface FastifyRequest {
    /** Language for messages in this response. */
    locale: Locale;
  }
}

const SAFE_INCOMING_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Accept a caller's X-Request-Id only if it looks safe; otherwise make a new one. */
export function genRequestId(req: { headers: Record<string, string | string[] | undefined> }) {
  const incoming = req.headers["x-request-id"];
  return typeof incoming === "string" && SAFE_INCOMING_ID.test(incoming) ? incoming : randomUUID();
}

/** Adds X-Request-Id to every response and picks the response language. */
export const requestContextPlugin = fp(async (app) => {
  app.decorateRequest("locale", "en");
  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-request-id", req.id);
    // Later (Prompt 2) the signed-in user's locale goes first.
    req.locale = resolveLocale({ acceptLanguage: req.headers["accept-language"] });
    reply.header("content-language", req.locale);
  });
});
