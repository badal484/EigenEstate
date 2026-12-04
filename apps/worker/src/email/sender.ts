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
}

/**
 * Sends one email. Small on purpose so the provider can be swapped (SMTP today;
 * the notification hub in Prompt 4 takes over). Throws on failure; the outbox retries.
 */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** SMTP (Mailpit locally: http://localhost:8025 shows every email). */
export function createSmtpSender(
  env: Pick<WorkerEnv, "SMTP_HOST" | "SMTP_PORT" | "MAIL_FROM">,
): EmailSender {
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: false,
    // Mailpit has no TLS locally. A real provider (later) will use TLS.
    ignoreTLS: env.SMTP_HOST === "localhost" || env.SMTP_HOST === "127.0.0.1",
    connectionTimeout: 5_000,
  });
  return {
    async send(message) {
      await transport.sendMail({
        from: env.MAIL_FROM,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers: { "X-Eigen-Template": message.template },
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
