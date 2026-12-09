import nodemailer from "nodemailer";
import type { EmailSender } from "./platform-email.ts";
import { type ChannelAdapter, ProviderError } from "./types.ts";

/**
 * A company's own SMTP server (Mailpit locally: http://localhost:8025). Marketing emails carry
 * List-Unsubscribe and List-Unsubscribe-Post (one-click, RFC 8058).
 */
export function createSmtpAdapter(
  settings: Record<string, unknown>,
  secrets: Record<string, string>,
): ChannelAdapter {
  const host = String(settings.host ?? "");
  const local = host === "localhost" || host === "127.0.0.1";
  const transport = nodemailer.createTransport({
    host,
    port: Number(settings.port ?? 587),
    secure: settings.secure === true,
    ignoreTLS: local,
    auth: settings.username
      ? { user: String(settings.username), pass: secrets.password ?? "" }
      : undefined,
    connectionTimeout: 10_000,
  });
  const from = `"${String(settings.fromName ?? "").replace(/"/g, "")}" <${String(settings.fromEmail ?? "")}>`;
  return {
    provider: "SMTP",
    async send(message) {
      try {
        const info = await transport.sendMail({
          from,
          replyTo: settings.replyTo ? String(settings.replyTo) : undefined,
          to: message.to,
          subject: message.subject ?? "",
          html: message.html ?? undefined,
          text: message.text,
          headers: {
            "X-Eigen-Message": message.messageId,
            ...(message.unsubscribe
              ? {
                  "List-Unsubscribe": `<${message.unsubscribe.postUrl}>`,
                  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                }
              : {}),
          },
        });
        return { providerMessageId: String(info.messageId ?? message.messageId) };
      } catch (error) {
        const code = (error as { responseCode?: number }).responseCode ?? 0;
        // 5xx SMTP replies are permanent (bad address, refused); others are worth retrying.
        throw new ProviderError(
          code >= 500 ? "SMTP_REJECTED" : "SMTP_UNAVAILABLE",
          error instanceof Error ? error.message : "SMTP error",
          !(code >= 500),
        );
      }
    },
  };
}

/**
 * Amazon SES (Mumbai region). The interface is ready; the SES SDK is added when a company
 * first connects SES (see docs/setup/email.md). Until then sending reports "not available".
 */
export function createSesAdapter(): ChannelAdapter {
  return {
    provider: "SES",
    async send() {
      throw new ProviderError(
        "SES_NOT_AVAILABLE",
        "SES sending is not available yet; use SMTP",
        false,
      );
    },
  };
}

/** "Name" <address>: quotes and line breaks removed from the name. */
export function sharedFromHeader(fromName: string, address: string): string {
  const name = fromName
    .replace(/["\r\n<>]/g, "")
    .trim()
    .slice(0, 80);
  return name ? `"${name} via Eigen Estate" <${address}>` : `"Eigen Estate" <${address}>`;
}

/**
 * Eigen Estate's shared email sender (ADR 0074): the company's service emails go out through our
 * own mail service from our address, under the company's name, with replies to the company. No
 * Eigen Estate logo. Never marketing (the hub does not choose it for marketing; refused here too).
 */
export function createSharedEmailAdapter(
  settings: Record<string, unknown>,
  shared: { sender: EmailSender; fromAddress: string } | undefined,
): ChannelAdapter {
  return {
    provider: "EIGEN",
    async send(message) {
      if (!shared?.fromAddress) {
        throw new ProviderError("SHARED_SENDER_NOT_SET_UP", "shared sender not set up", false);
      }
      if (message.purpose === "MARKETING") {
        throw new ProviderError("SHARED_SENDER_SERVICE_ONLY", "marketing needs own email", false);
      }
      try {
        await shared.sender.send({
          from: sharedFromHeader(String(settings.fromName ?? ""), shared.fromAddress),
          replyTo: settings.replyTo ? String(settings.replyTo) : undefined,
          to: message.to,
          subject: message.subject ?? "",
          html: message.html ?? "",
          text: message.text,
          template: "company",
          logo: false,
          headers: { "X-Eigen-Message": message.messageId },
        });
      } catch (error) {
        const code = (error as { responseCode?: number }).responseCode ?? 0;
        throw new ProviderError(
          code >= 500 ? "SMTP_REJECTED" : "SMTP_UNAVAILABLE",
          error instanceof Error ? error.message : "SMTP error",
          !(code >= 500),
        );
      }
      return { providerMessageId: message.messageId };
    },
  };
}
