import { z } from "zod";
import type { ConnectableChannel, ConnectionProvider } from "./channels.ts";

/**
 * What each provider connection needs. Fields marked secret are encrypted with the company's
 * data key, never sent back to the browser (only the last 4 characters) and never logged.
 */
export interface ConnectionField {
  name: string;
  secret: boolean;
  required: boolean;
  kind: "text" | "number" | "email" | "boolean";
}

const f = (name: string, opts: Partial<Omit<ConnectionField, "name">> = {}): ConnectionField => ({
  name,
  secret: opts.secret ?? false,
  required: opts.required ?? true,
  kind: opts.kind ?? "text",
});

export const CONNECTION_FIELDS: Record<
  ConnectableChannel,
  Partial<Record<ConnectionProvider, ConnectionField[]>>
> = {
  WHATSAPP: {
    META: [
      f("phoneNumberId"),
      f("wabaId"),
      f("displayPhone"),
      f("messagesPerSecond", { kind: "number", required: false }),
      f("accessToken", { secret: true }),
      f("appSecret", { secret: true }),
      f("verifyToken", { secret: true }),
    ],
    FAKE: [f("displayPhone"), f("simulateFailure", { required: false })],
  },
  SMS: {
    PLIVO: [
      f("authId"),
      f("dltEntityId"),
      f("defaultHeader"),
      f("messagesPerSecond", { kind: "number", required: false }),
      f("authToken", { secret: true }),
    ],
    FAKE: [
      f("dltEntityId", { required: false }),
      f("defaultHeader", { required: false }),
      f("simulateFailure", { required: false }),
    ],
  },
  EMAIL: {
    SMTP: [
      f("host"),
      f("port", { kind: "number" }),
      f("secure", { kind: "boolean", required: false }),
      f("username", { required: false }),
      f("fromEmail", { kind: "email" }),
      f("fromName"),
      f("replyTo", { kind: "email", required: false }),
      f("password", { secret: true, required: false }),
    ],
    SES: [
      f("region"),
      f("fromEmail", { kind: "email" }),
      f("fromName"),
      f("replyTo", { kind: "email", required: false }),
      f("accessKeyId", { secret: true }),
      f("secretAccessKey", { secret: true }),
    ],
    // Eigen Estate's shared sender (ADR 0074): no keys; the company's name and reply address.
    EIGEN: [
      f("fromName"),
      f("replyTo", { kind: "email" }),
      f("dailyLimit", { kind: "number", required: false }),
    ],
    FAKE: [
      f("fromEmail", { kind: "email" }),
      f("fromName"),
      f("simulateFailure", { required: false }),
    ],
  },
};

/**
 * Shared email sender (ADR 0074): emails per company per India day unless the connection sets
 * its own `dailyLimit` (never above the maximum), so one company cannot use up the shared
 * sending allowance.
 */
export const SHARED_EMAIL_DAILY_LIMIT = 50;
export const SHARED_EMAIL_DAILY_LIMIT_MAX = 500;

/** The emails per India day a shared-sender connection may send. */
export function sharedEmailDailyLimit(settings: Record<string, unknown>): number {
  const n = Number(settings.dailyLimit);
  if (!Number.isFinite(n) || n <= 0) return SHARED_EMAIL_DAILY_LIMIT;
  return Math.min(Math.floor(n), SHARED_EMAIL_DAILY_LIMIT_MAX);
}

export const SIMULATED_FAILURES = ["none", "retryable", "permanent"] as const;
export type SimulatedFailure = (typeof SIMULATED_FAILURES)[number];

/** Splits submitted values into plain settings and secrets, checking types and required fields. */
export function splitConnectionValues(
  channel: ConnectableChannel,
  provider: ConnectionProvider,
  values: Record<string, unknown>,
  options: { requireSecrets: boolean },
):
  | {
      ok: true;
      settings: Record<string, string | number | boolean>;
      secrets: Record<string, string>;
    }
  | { ok: false; problems: Array<{ path: string; message: string }> } {
  const fields = CONNECTION_FIELDS[channel][provider];
  if (!fields) return { ok: false, problems: [{ path: "provider", message: "NOT_SUPPORTED" }] };
  const settings: Record<string, string | number | boolean> = {};
  const secrets: Record<string, string> = {};
  const problems: Array<{ path: string; message: string }> = [];
  for (const field of fields) {
    const raw = values[field.name];
    const empty = raw === undefined || raw === null || String(raw).trim() === "";
    if (empty) {
      if (field.required && (!field.secret || options.requireSecrets)) {
        problems.push({ path: field.name, message: "REQUIRED" });
      }
      continue;
    }
    if (field.kind === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 65_535) {
        problems.push({ path: field.name, message: "INVALID" });
        continue;
      }
      settings[field.name] = n;
      continue;
    }
    if (field.kind === "boolean") {
      settings[field.name] = raw === true || raw === "true";
      continue;
    }
    const text = String(raw).trim().slice(0, 500);
    if (field.kind === "email" && !z.email().safeParse(text).success) {
      problems.push({ path: field.name, message: "INVALID" });
      continue;
    }
    if (
      field.name === "simulateFailure" &&
      !(SIMULATED_FAILURES as readonly string[]).includes(text)
    ) {
      problems.push({ path: field.name, message: "INVALID" });
      continue;
    }
    if (field.secret) secrets[field.name] = text;
    else settings[field.name] = text;
  }
  for (const key of Object.keys(values)) {
    if (!fields.some((fl) => fl.name === key))
      problems.push({ path: key, message: "UNKNOWN_FIELD" });
  }
  return problems.length ? { ok: false, problems } : { ok: true, settings, secrets };
}
