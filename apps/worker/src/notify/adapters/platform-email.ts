import { randomUUID } from "node:crypto";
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
}

/**
 * The platform sender: account and team emails from Eigen Estate itself (customer emails use
 * the company's own email connection). Used only by the notification hub, which records
 * every message. Throws on failure; the hub or the outbox retries.
 */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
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
  return {
    async send(message) {
      await transport.sendMail({
        from: env.MAIL_FROM,
        to: message.to,
        subject: message.subject,
        html: message.html,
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
