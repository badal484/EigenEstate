import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { redactString, redactValue } from "./redact.ts";

export interface TraceContext {
  traceId: string;
  spanId: string;
  requestId?: string;
}

const traceStorage = new AsyncLocalStorage<TraceContext>();

export const generateTraceId = () => randomBytes(16).toString("hex");
export const generateSpanId = () => randomBytes(8).toString("hex");

export function parseTraceparent(
  header: string | undefined,
): { traceId: string; parentSpanId: string } | null {
  if (!header) return null;
  const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i.exec(header.trim());
  if (!m) return null;
  return { traceId: m[1]!.toLowerCase(), parentSpanId: m[2]!.toLowerCase() };
}

export function formatTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId}-${spanId}-01`;
}

export function currentTraceContext(): TraceContext | undefined {
  return traceStorage.getStore();
}

export function currentTraceId(): string | undefined {
  return traceStorage.getStore()?.traceId;
}

export function withTraceContext<T>(ctx: TraceContext, fn: () => T): T {
  return traceStorage.run(ctx, fn);
}

// ---------- OpenTelemetry OTLP/HTTP JSON span exporter ----------

export interface SpanRecord {
  name: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Record<string, string | number | boolean>;
  statusCode: 1 | 2; // 1 = OK, 2 = ERROR
}

let otlpEndpoint: string | undefined;
let serviceName = "eigen-estate";

export function configureTelemetry(opts: { otlpEndpoint?: string; serviceName?: string }) {
  otlpEndpoint = opts.otlpEndpoint?.trim() || undefined;
  if (opts.serviceName) serviceName = opts.serviceName;
}

export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>,
): Promise<T> {
  const parent = traceStorage.getStore();
  const traceId = parent?.traceId ?? generateTraceId();
  const spanId = generateSpanId();
  const startNs = BigInt(Date.now()) * 1_000_000n;
  let statusCode: 1 | 2 = 1;
  try {
    return await traceStorage.run({ traceId, spanId, requestId: parent?.requestId }, fn);
  } catch (err) {
    statusCode = 2;
    throw err;
  } finally {
    if (otlpEndpoint) {
      const endNs = BigInt(Date.now()) * 1_000_000n;
      const span: SpanRecord = {
        name,
        traceId,
        spanId,
        ...(parent?.spanId ? { parentSpanId: parent.spanId } : {}),
        startTimeUnixNano: startNs.toString(),
        endTimeUnixNano: endNs.toString(),
        attributes: {
          ...(parent?.requestId ? { "eigen.request_id": parent.requestId } : {}),
          ...attributes,
        },
        statusCode,
      };
      void exportOtlpSpan(otlpEndpoint, serviceName, span).catch(() => {});
    }
  }
}

async function exportOtlpSpan(endpoint: string, svc: string, span: SpanRecord) {
  const url = endpoint.endsWith("/v1/traces")
    ? endpoint
    : `${endpoint.replace(/\/$/, "")}/v1/traces`;
  await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      resourceSpans: [
        {
          resource: { attributes: [{ key: "service.name", value: { stringValue: svc } }] },
          scopeSpans: [
            {
              scope: { name: "eigen-otel" },
              spans: [
                {
                  traceId: span.traceId,
                  spanId: span.spanId,
                  parentSpanId: span.parentSpanId,
                  name: span.name,
                  kind: 1,
                  startTimeUnixNano: span.startTimeUnixNano,
                  endTimeUnixNano: span.endTimeUnixNano,
                  attributes: Object.entries(span.attributes).map(([key, v]) => ({
                    key,
                    value:
                      typeof v === "number"
                        ? { doubleValue: v }
                        : typeof v === "boolean"
                          ? { boolValue: v }
                          : { stringValue: v },
                  })),
                  status: { code: span.statusCode },
                },
              ],
            },
          ],
        },
      ],
    }),
  });
}

// ---------- Prometheus-style Metrics ----------

class MetricsRegistry {
  private counters = new Map<string, number>();
  private gauges = new Map<string, number>();

  private key(name: string, labels: Record<string, string> = {}) {
    const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
    if (!entries.length) return name;
    return `${name}{${entries.map(([k, v]) => `${k}="${v.replace(/"/g, '\\"')}"`).join(",")}}`;
  }

  inc(name: string, labels: Record<string, string> = {}, by = 1) {
    const k = this.key(name, labels);
    this.counters.set(k, (this.counters.get(k) ?? 0) + by);
  }

  set(name: string, value: number, labels: Record<string, string> = {}) {
    this.gauges.set(this.key(name, labels), value);
  }

  getCounter(name: string, labels: Record<string, string> = {}): number {
    return this.counters.get(this.key(name, labels)) ?? 0;
  }

  renderPrometheus(): string {
    const lines: string[] = [];
    for (const [k, v] of this.counters) lines.push(`${k} ${v}`);
    for (const [k, v] of this.gauges) lines.push(`${k} ${v}`);
    return `${lines.join("\n")}\n`;
  }
}

export const metrics = new MetricsRegistry();

// ---------- Sentry-compatible Error Tracking (PII scrubbed) ----------

let sentryConfig: { dsn?: string; release?: string; environment?: string } = {};

export function configureSentry(opts: { dsn?: string; release?: string; environment?: string }) {
  sentryConfig = {
    dsn: opts.dsn?.trim() || undefined,
    release: opts.release,
    environment: opts.environment,
  };
}

export function buildSentryEvent(err: unknown, context: Record<string, unknown> = {}) {
  const message = redactString(err instanceof Error ? err.message : String(err));
  const stack = err instanceof Error && err.stack ? redactString(err.stack) : undefined;
  const trace = currentTraceContext();
  return {
    event_id: generateTraceId(),
    timestamp: new Date().toISOString(),
    platform: "node",
    level: "error",
    release: sentryConfig.release ?? "dev",
    environment: sentryConfig.environment ?? "development",
    tags: {
      ...(trace?.traceId ? { trace_id: trace.traceId } : {}),
      ...(trace?.requestId ? { request_id: trace.requestId } : {}),
    },
    exception: {
      values: [
        {
          type: err instanceof Error ? err.name : "Error",
          value: message,
          ...(stack
            ? { stacktrace: { frames: [{ filename: "app", function: stack.slice(0, 1500) }] } }
            : {}),
        },
      ],
    },
    extra: redactValue(context),
  };
}

export async function captureException(err: unknown, context: Record<string, unknown> = {}) {
  const event = buildSentryEvent(err, context);
  if (!sentryConfig.dsn) return event;
  try {
    const u = new URL(sentryConfig.dsn);
    const projectId = u.pathname.replace(/^\//, "");
    const publicKey = u.username;
    const storeUrl = `${u.protocol}//${u.host}/api/${projectId}/store/`;
    await fetch(storeUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=eigen/1.0`,
      },
      body: JSON.stringify(event),
    });
  } catch {
    // Never let error reporting throw inside an error handler
  }
  return event;
}
