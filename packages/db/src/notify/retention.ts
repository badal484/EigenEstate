import type { TenantTx } from "../client.ts";
import { hubSettings } from "./settings.ts";

/**
 * Deletes the text of messages older than the company's retention period (default 180 days).
 * The message row, its status history, cost and reasons stay, so "what was sent, when and
 * whether it arrived" can always be answered; only the words and variables are removed.
 * Raw webhook bodies (which contain message text) follow the same period.
 */
/** A sealed one-time code older than this is erased and never sent (codes last 5 minutes). */
export const SEALED_CONTENT_TTL_MS = 15 * 60_000;

export async function purgeExpiredContent(
  tx: TenantTx,
  organizationId: string,
  now: Date = new Date(),
): Promise<{ messages: number; webhooks: number }> {
  const { retentionDays } = await hubSettings(tx);
  const before = new Date(now.getTime() - retentionDays * 86_400_000);
  const messages = await tx.message.updateMany({
    where: { organizationId, createdAt: { lt: before }, contentDeletedAt: null },
    data: {
      subject: null,
      bodyText: null,
      bodyHtml: null,
      variables: {},
      contentDeletedAt: now,
    },
  });
  // Sealed one-time codes never outlive SEALED_CONTENT_TTL_MS, whatever happened to them.
  await tx.message.updateMany({
    where: {
      organizationId,
      sealedContent: { not: null },
      createdAt: { lt: new Date(now.getTime() - SEALED_CONTENT_TTL_MS) },
    },
    data: { sealedContent: null },
  });
  const webhooks = await tx.webhookEvent.updateMany({
    where: { organizationId, receivedAt: { lt: before }, NOT: { payload: { equals: {} } } },
    data: { payload: {} },
  });
  await tx.conversation.updateMany({
    where: { organizationId, lastMessageAt: { lt: before }, lastPreview: { not: null } },
    data: { lastPreview: null },
  });
  return { messages: messages.count, webhooks: webhooks.count };
}
