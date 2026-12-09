import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import nodemailer from "nodemailer";
import type { WorkerEnv } from "@eigen/shared";
import { resolveFromRepo } from "@eigen/shared/node";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Template id, for logs and tests (never the content). */
  template: string;
  /** Extra headers (List-Unsubscribe for marketing). */
  headers?: Record<string, string>;
  /** Shared sender only (ADR 0074): the company's name and reply address instead of ours. */
  from?: string;
  replyTo?: string;
  /** false: no Eigen Estate logo (a company's email to its customer). Default true. */
  logo?: boolean;
}

/**
 * The platform sender: account and team emails from Eigen Estate itself (customer emails use
 * the company's own email connection). Used only by the notification hub, which records
 * every message. Throws on failure; the hub or the outbox retries.
 */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** The Eigen Estate lockup, sent inside the email (cid), so it shows without loading a web image. */
export const PLATFORM_LOGO_CID = "eigen-estate-logo";
const LOGO_FILE = "brand/logos/eigen-estate-lockup-black.png";
const CARD_OPEN = /(<div style="max-width:560px[^"]*">)/;
const CARD_OPEN_WITH_OUR_NAME = /(<div style="max-width:560px[^"]*">)\n<p [^>]*>Eigen Estate<\/p>/;

/**
 * Puts the Eigen Estate logo at the top of the standard email card (emailFromText). Other HTML
 * is left as it is. Only Eigen Estate's own emails use this sender; a company's emails to its
 * customers go through that company's connection and never carry our logo.
 */
export function withPlatformLogo(html: string): string {
  if (!CARD_OPEN.test(html)) return html;
  // The logo replaces a plain "Eigen Estate" heading; a company name (team alerts) stays below it.
  return html
    .replace(CARD_OPEN_WITH_OUR_NAME, "$1")
    .replace(
      CARD_OPEN,
      `$1\n<img src="cid:${PLATFORM_LOGO_CID}" alt="Eigen Estate" width="160" height="30" style="display:block;margin:0 0 24px;border:0;height:auto">`,
    );
}

/**
 * SMTP through Nodemailer: Mailpit locally (http://localhost:8025 shows every email), or a real
 * mail server such as Gmail (smtp.gmail.com, port 465, SMTP_SECURE=true, an app password).
 */
export function createSmtpSender(
  env: Pick<
    WorkerEnv,
    "SMTP_HOST" | "SMTP_PORT" | "SMTP_SECURE" | "SMTP_USER" | "SMTP_PASS" | "MAIL_FROM"
  >,
): EmailSender {
  const local = env.SMTP_HOST === "localhost" || env.SMTP_HOST === "127.0.0.1";
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    // Mailpit has no TLS locally; a real server always uses TLS.
    ignoreTLS: local,
    requireTLS: !local && !env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? "" } : undefined,
    connectionTimeout: 10_000,
  });
  const logoPath = resolveFromRepo(LOGO_FILE);
  const hasLogo = existsSync(logoPath);
  return {
    async send(message) {
      const html =
        hasLogo && message.logo !== false ? withPlatformLogo(message.html) : message.html;
      await transport.sendMail({
        from: message.from ?? env.MAIL_FROM,
        replyTo: message.replyTo,
        to: message.to,
        subject: message.subject,
        html,
        attachments: html.includes(`cid:${PLATFORM_LOGO_CID}`)
          ? [{ filename: "eigen-estate.png", path: logoPath, cid: PLATFORM_LOGO_CID }]
          : undefined,
        text: message.text,
        headers: { ...message.headers, "X-Eigen-Template": message.template },
      });
    },
  };
}

/**
 * Writes each email as a JSON file (local runs without Mailpit, and end-to-end tests).
 * Folder is relative to the repository unless absolute.
 */
export function createFileSender(dir: string): EmailSender {
  const folder = resolveFromRepo(dir);
  return {
    async send(message) {
      await mkdir(folder, { recursive: true });
      const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID()}.json`;
      await writeFile(
        join(folder, name),
        JSON.stringify({ ...message, sentAt: new Date().toISOString() }, null, 2),
      );
    },
  };
}

export function createEmailSender(env: WorkerEnv): EmailSender {
  return env.EMAIL_TRANSPORT === "file"
    ? createFileSender(env.EMAIL_FILE_DIR)
    : createSmtpSender(env);
}

/** The shared sender's address (ADR 0074): SHARED_EMAIL_FROM, else the address in MAIL_FROM. */
export function sharedEmailAddress(
  env: Pick<WorkerEnv, "SHARED_EMAIL_FROM" | "MAIL_FROM">,
): string {
  const explicit = env.SHARED_EMAIL_FROM?.trim();
  if (explicit) return explicit;
  const match = /<([^>]+)>/.exec(env.MAIL_FROM);
  return (match?.[1] ?? env.MAIL_FROM).trim();
}
