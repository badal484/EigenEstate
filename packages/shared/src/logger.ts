import {
  pino,
  stdSerializers,
  type DestinationStream,
  type Logger,
  type LoggerOptions,
} from "pino";
import { redactString, redactValue } from "./redact.ts";
import { currentTraceId } from "./telemetry.ts";

export type { Logger } from "pino";

/** Keys with their own serializer; their output is redacted there. */
const SERIALIZED_KEYS = new Set(["req", "res", "err", "error"]);

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

/** Request URL with personal data hidden (query values are decoded first, so %2B91... is caught). */
export function redactUrl(url: string | undefined): string | undefined {
  return url === undefined ? undefined : redactString(safeDecode(url));
}

const serializers: LoggerOptions["serializers"] = {
  req: (req: { method?: string; url?: string; routeOptions?: { url?: string } }) => ({
    method: req.method,
    url: redactUrl(req.url),
    route: req.routeOptions?.url,
  }),
  res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
  err: (err: unknown) => redactValue(err instanceof Error ? stdSerializers.err(err) : err),
  error: (err: unknown) => redactValue(err instanceof Error ? stdSerializers.err(err) : err),
};

/**
 * Structured JSON logger (pino) that hides personal data in every log line:
 * logged objects, request URLs, errors and the message text.
 */
export function createLogger(
  options: { name: string; level: string } & Pick<LoggerOptions, "base">,
  destination?: DestinationStream,
): Logger {
  const config: LoggerOptions = {
    name: options.name,
    level: options.level,
    base: options.base,
    mixin() {
      const traceId = currentTraceId();
      return traceId ? { traceId } : {};
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers,
    formatters: {
      level: (label) => ({ level: label }),
      // Runs before serializers: redact everything except keys that have a serializer.
      log: (obj) => {
        const plain: Record<string, unknown> = {};
        const serialized: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj))
          (SERIALIZED_KEYS.has(k) ? serialized : plain)[k] = v;
        return { ...(redactValue(plain) as Record<string, unknown>), ...serialized };
      },
      bindings: (bindings) => redactValue(bindings) as Record<string, unknown>,
    },
    hooks: {
      logMethod(args, method) {
        const safe = args.map((a) => (typeof a === "string" ? redactString(a) : a));
        return method.apply(this, safe as Parameters<typeof method>);
      },
    },
  };
  return destination ? pino(config, destination) : pino(config);
}
