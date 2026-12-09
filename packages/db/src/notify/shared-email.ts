import type { ChannelConnection } from "@prisma/client";
import type { TenantTx } from "../client.ts";
import { emitEvent } from "../outbox.ts";

/**
 * Shared email sender (ADR 0074). A company that has never connected an email of its own gets
 * Eigen Estate's sender, so its service emails to customers (reminders, booking and payment
 * updates) work from the first day. It is a normal connection row: the company sees it on the
 * Channels page, can change the reply address, pause or disconnect it, and connecting its own
 * email takes over (the hub prefers any other active email connection).
 *
 * Idempotent and never re-added: nothing is created if the company has ANY email connection,
 * in any state (a company that disconnected it keeps it off).
 */
export async function ensureSharedEmailConnection(
  tx: TenantTx,
  organizationId: string,
): Promise<ChannelConnection | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`shared-email:${organizationId}`}))`;
  const existing = await tx.channelConnection.findFirst({ where: { channel: "EMAIL" } });
  if (existing) return null;
  const org = await tx.organization.findUnique({ where: { id: organizationId } });
  if (!org) return null;
  // Replies go to the company's owner until the company sets its own reply address.
  const owner = await tx.membership.findFirst({
    where: { organizationId, role: "OWNER", status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
    include: { user: { select: { email: true } } },
  });
  if (!owner?.user.email) return null;
  const connection = await tx.channelConnection.create({
    data: {
      organizationId,
      channel: "EMAIL",
      provider: "EIGEN",
      name: "Eigen Estate shared sender",
      settings: { fromName: org.name, replyTo: owner.user.email },
    },
  });
  await emitEvent(tx, {
    type: "connection.created",
    organizationId,
    payload: { connectionId: connection.id, channel: "EMAIL" },
    actor: { type: "SYSTEM" },
    entity: { type: "channel_connection", id: connection.id },
    idempotencyKey: `shared-email:${organizationId}`,
  });
  return connection;
}
