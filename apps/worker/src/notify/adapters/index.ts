import type { ChannelConnection } from "@prisma/client";
import type { Db } from "@eigen/db";
import { createSesAdapter, createSharedEmailAdapter, createSmtpAdapter } from "./email.ts";
import type { EmailSender } from "./platform-email.ts";
import { createFakeAdapter } from "./fake.ts";
import { createPlivoAdapter } from "./plivo.ts";
import { type ChannelAdapter, ProviderError, type WhatsappAdmin } from "./types.ts";
import { createWhatsappCloudAdapter } from "./whatsapp-cloud.ts";

export * from "./types.ts";
export { mapMetaTemplateStatus } from "./whatsapp-cloud.ts";
export { mapPlivoStatus } from "./plivo.ts";

export interface AdapterConfig {
  db: Db;
  fileDir: string;
  graphUrl: string;
  plivoUrl: string;
  /** Eigen Estate's shared email sender (ADR 0074); absent = not set up. */
  sharedEmail?: { sender: EmailSender; fromAddress: string };
}

/** Voice calls arrive with the AI voice agent (Prompt 6). */
export const voicePlaceholderAdapter: ChannelAdapter = {
  provider: "VOICE",
  async send() {
    throw new ProviderError("VOICE_NOT_AVAILABLE", "voice messages are not available yet", false);
  },
};

/**
 * The adapter for a company connection. Secrets are already decrypted by the caller and live
 * only in memory for this send.
 */
export type AdapterFactory = (
  connection: Pick<ChannelConnection, "organizationId" | "channel" | "provider" | "settings">,
  secrets: Record<string, string>,
) => ChannelAdapter & Partial<WhatsappAdmin>;

export function createAdapterFactory(config: AdapterConfig): AdapterFactory {
  return (connection, secrets) => {
    const settings = (connection.settings ?? {}) as Record<string, unknown>;
    if (connection.channel === "VOICE") return voicePlaceholderAdapter;
    switch (connection.provider) {
      case "FAKE":
        return createFakeAdapter({
          db: config.db,
          organizationId: connection.organizationId,
          channel: connection.channel,
          settings,
          fileDir: config.fileDir,
        });
      case "SMTP":
        return createSmtpAdapter(settings, secrets);
      case "SES":
        return createSesAdapter();
      case "EIGEN":
        return createSharedEmailAdapter(settings, config.sharedEmail);
      case "META":
        return createWhatsappCloudAdapter({ graphUrl: config.graphUrl, settings, secrets });
      case "PLIVO":
        return createPlivoAdapter({ apiUrl: config.plivoUrl, settings, secrets });
      default:
        throw new ProviderError("UNKNOWN_PROVIDER", String(connection.provider), false);
    }
  };
}
