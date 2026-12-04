import { pino, type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { redactString, redactValue } from "./redact.ts";

export type { Logger } from "pino";

/**
 * Structured JSON logger (pino) that hides personal data in every log line:
 * both in the logged objects and in the message text.
 */
export function createLogger(
  options: { name: string; level: string } & Pick<LoggerOptions, "base">,
  destination?: DestinationStream,
): Logger {
  const config: LoggerOptions = {
    name: options.name,
    level: options.level,
    base: options.base,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
      log: (obj) => redactValue(obj) as Record<string, unknown>,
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
