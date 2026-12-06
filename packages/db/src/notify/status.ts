import type { Message, MessageStatus, Prisma } from "@prisma/client";
import { canMoveTo } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { refundDebit } from "../billing/wallet.ts";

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

const STILL_SENDING = new Set<MessageStatus>(["QUEUED", "SCHEDULED", "SENDING"]);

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
  const data: Prisma.MessageUncheckedUpdateInput = { ...change.data, status: next };
  const field = TIMESTAMP[next];
  if (field) (data as Record<string, unknown>)[field] = at;
  // A sealed one-time code is needed only until the message leaves the queue for good.
  if (!STILL_SENDING.has(next)) data.sealedContent = null;
  // Guarded update: the status is changed only from the value it was checked against. If another
  // report changed it meanwhile (for example "delivered" and "read" processed at the same time),
  // the current status is read again and the move re-checked, so no forward move is lost and
  // nothing ever moves backwards.
  let current: MessageStatus | null = message.status;
  let applied = false;
  for (let attempt = 0; attempt < 5 && current; attempt++) {
    if (!canMoveTo(current, next)) break;
    const updated = await tx.message.updateMany({
      where: { id: message.id, status: current },
      data: data as Prisma.MessageUncheckedUpdateManyInput,
    });
    if (updated.count > 0) {
      applied = true;
      break;
    }
    current =
      (await tx.message.findUnique({ where: { id: message.id }, select: { status: true } }))
        ?.status ?? null;
  }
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
  // A message that ends without being sent gives its pass-through cost back to the wallet
  // (no-op when nothing was taken). Once per message (the refund is keyed by the message).
  if ((next === "FAILED" || next === "BLOCKED" || next === "CANCELLED") && message.organizationId) {
    await refundDebit(tx, {
      orgId: message.organizationId,
      sourceType: "MESSAGE",
      sourceId: message.id,
    });
  }
  return { applied: true, message: await tx.message.findUnique({ where: { id: message.id } }) };
}
