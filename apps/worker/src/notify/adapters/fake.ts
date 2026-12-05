import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "@eigen/db";
import { toWhatsappPositional } from "@eigen/shared";
import { resolveFromRepo } from "@eigen/shared/node";
import {
  type ChannelAdapter,
  type OutgoingMessage,
  ProviderError,
  type WhatsappAdmin,
} from "./types.ts";

/**
 * The FAKE provider for local use and tests. It "sends" by writing what a provider would
 * receive to the database (fake_provider_messages, shown in the message simulator) and to a
 * JSON file in MESSAGE_FILE_DIR. `simulateFailure` in the connection settings makes it fail
 * ("retryable" or "permanent") to try retries, the circuit breaker and fallbacks.
 */
export function createFakeAdapter(deps: {
  db: Db;
  organizationId: string;
  channel: OutgoingMessage["channel"];
  settings: Record<string, unknown>;
  fileDir: string;
}): ChannelAdapter & WhatsappAdmin {
  const failure = String(deps.settings.simulateFailure ?? "none");
  return {
    provider: "FAKE",
    async send(message) {
      if (failure === "retryable")
        throw new ProviderError("FAKE_UNAVAILABLE", "fake provider is down", true);
      if (failure === "permanent")
        throw new ProviderError("FAKE_REJECTED", "fake provider rejected it", false);
      if (message.channel === "SMS" && !message.dlt) {
        throw new ProviderError("DLT_MISSING", "SMS without a DLT template", false);
      }
      const providerMessageId = `fake-${message.channel.toLowerCase()}-${randomUUID()}`;
      const payload = {
        to: message.to,
        subject: message.subject,
        text: message.text,
        whatsappTemplate: message.whatsappTemplate,
        dlt: message.dlt,
        unsubscribe: message.unsubscribe,
        purpose: message.purpose,
        messageId: message.messageId,
      };
      await deps.db.withOrg(deps.organizationId, (tx) =>
        tx.fakeProviderMessage.create({
          data: {
            organizationId: deps.organizationId,
            channel: message.channel,
            toAddress: message.to,
            providerMessageId,
            payload,
          },
        }),
      );
      const folder = resolveFromRepo(deps.fileDir);
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, `${new Date().toISOString().replace(/[:.]/g, "-")}-${providerMessageId}.json`),
        JSON.stringify({ channel: message.channel, providerMessageId, ...payload }, null, 2),
      );
      return { providerMessageId };
    },
    // Templates are approved at once by the fake provider.
    async submitTemplate(t) {
      if (failure === "permanent") throw new ProviderError("FAKE_REJECTED", "rejected", false);
      return { providerTemplateId: `fake-wa-${t.name}-${t.language}`, status: "APPROVED" };
    },
    async templateStatuses() {
      return [];
    },
    async numberHealth() {
      return { qualityRating: "GREEN", messagingLimit: "TIER_1K" };
    },
  };
}

/** Used by the simulator to show the text the fake provider would display. */
export const fakeTemplatePreview = (body: string) => toWhatsappPositional(body);
