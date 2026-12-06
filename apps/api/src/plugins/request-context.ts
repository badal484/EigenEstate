import { randomUUID } from "node:crypto";
import fp from "fastify-plugin";
import { type Locale, resolveLocale } from "@eigen/shared";
import {
  formatTraceparent,
  generateSpanId,
  generateTraceId,
  metrics,
  parseTraceparent,
  withTraceContext,
} from "@eigen/shared/node";

declare module "fastify" {
  interface FastifyRequest {
    /** Language for messages in this response. */
    locale: Locale;
    /** OpenTelemetry trace ID linked to X-Request-Id. */
    traceId: string;
    startMs: number;
  }
}

const SAFE_INCOMING_ID = /^[A-Za-z0-9._-]{8,64}$/;
const HEX_32 = /^[0-9a-f]{32}$/i;

/** Accept a caller's X-Request-Id only if it looks safe; otherwise make a new one. */
export function genRequestId(req: { headers: Record<string, string | string[] | undefined> }) {
  const incoming = req.headers["x-request-id"];
  return typeof incoming === "string" && SAFE_INCOMING_ID.test(incoming) ? incoming : randomUUID();
}

/** Adds X-Request-Id, OpenTelemetry traceparent/X-Trace-Id, and records route metrics. */
export const requestContextPlugin = fp(async (app) => {
  app.decorateRequest("locale", "en");
  app.decorateRequest("traceId", "");
  app.decorateRequest("startMs", 0);

  app.addHook("onRequest", (req, reply, done) => {
    const tp = parseTraceparent(
      typeof req.headers["traceparent"] === "string" ? req.headers["traceparent"] : undefined,
    );
    const xTrace = req.headers["x-trace-id"];
    const traceId =
      tp?.traceId ??
      (typeof xTrace === "string" && HEX_32.test(xTrace)
        ? xTrace.toLowerCase()
        : generateTraceId());
    const spanId = generateSpanId();

    req.traceId = traceId;
    req.startMs = Date.now();
    req.locale = resolveLocale({ acceptLanguage: req.headers["accept-language"] });

    reply.header("x-request-id", req.id);
    reply.header("x-trace-id", traceId);
    reply.header("traceparent", formatTraceparent(traceId, spanId));
    reply.header("content-language", req.locale);

    withTraceContext({ traceId, spanId, requestId: String(req.id) }, () => done());
  });

  app.addHook("onResponse", (req, reply, done) => {
    const route = req.routeOptions?.url ?? req.url.split("?")[0] ?? "unknown";
    const status = String(reply.statusCode);
    metrics.inc("http_requests_total", { method: req.method, route, status });
    if (reply.statusCode >= 500) {
      metrics.inc("http_errors_total", { method: req.method, route });
    }
    const ms = Math.max(0, Date.now() - (req.startMs || Date.now()));
    metrics.set("http_request_last_duration_ms", ms, { method: req.method, route });
    done();
  });
});
