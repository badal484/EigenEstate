import type { Message, MessageStatus, Prisma } from "@prisma/client";
import { canMoveTo } from "@eigen/shared";
import type { TenantTx } from "../client.ts";

export interface StatusChange {
  /** Who reported it: "hub", "worker", "webhook:meta", "simulator"... */
  source: string;
  detail?: string | null;
  at?: Date;
  /** Extra fields to set together with an applied change. */
  data?: Prisma.MessageUncheckedUpdateInput;
}

const TIMESTAMP: Partial<Record<MessageStatus, keyof Message>> = {
  QUEUED: "queuedAt",
  SENT: "sentAt",
  DELIVERED: "deliveredAt",
  READ: "readAt",
  FAILED: "failedAt",
};

/**
 * Records a status change. Every report is kept in the history (message_status_events), but
 * the message itself only moves forward (see canMoveTo): a late "sent" after "delivered" is
 * recorded with applied = false and changes nothing.
 */
export async function applyMessageStatus(
  tx: TenantTx,
  message: Pick<Message, "id" | "organizationId" | "status">,
  next: MessageStatus,
  change: StatusChange,
): Promise<{ applied: boolean; message: Message | null }> {
  const at = change.at ?? new Date();
  const applied = canMoveTo(message.status, next);
  await tx.messageStatusEvent.create({
    data: {
      organizationId: message.organizationId,
      messageId: message.id,
      status: next,
      detail: change.detail ?? null,
      source: change.source,
      applied,
      occurredAt: at,
    },
  });
  if (!applied) return { applied, message: null };
  const data: Prisma.MessageUncheckedUpdateInput = { ...change.data, status: next };
  const field = TIMESTAMP[next];
  if (field) (data as Record<string, unknown>)[field] = at;
  // Guarded update: if another worker changed the status meanwhile, nothing is overwritten.
  const updated = await tx.message.updateMany({
    where: { id: message.id, status: message.status },
    data: data as Prisma.MessageUncheckedUpdateManyInput,
  });
  if (updated.count === 0) return { applied: false, message: null };
  return { applied: true, message: await tx.message.findUnique({ where: { id: message.id } }) };
}
