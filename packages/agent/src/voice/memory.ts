import type { TenantTx } from "@eigen/db";

export interface MemoryEventInput {
  organizationId: string;
  contactId: string;
  channel: "VOICE" | "WHATSAPP" | "WEB_CHAT" | "SITE_VISIT";
  summary: string;
  nextStep?: string | null;
  at?: Date;
}

/**
 * Updates the single rolling cross-channel relationship summary on a Contact.
 * One home per contact, versioned, company-isolated (runs inside TenantTx).
 */
export async function updateRelationshipSummary(
  tx: TenantTx,
  input: MemoryEventInput,
): Promise<{ version: number; summary: string } | null> {
  const contact = await tx.contact.findFirst({
    where: { id: input.contactId, organizationId: input.organizationId },
    select: { id: true, relationshipSummary: true, relationshipSummaryVersion: true },
  });
  if (!contact) return null;

  const stamp = (input.at ?? new Date()).toISOString().slice(0, 10);
  const entry = `[${stamp} ${input.channel}] ${input.summary.trim()}${input.nextStep ? ` -> Next: ${input.nextStep.trim()}` : ""}`;
  const existingLines = (contact.relationshipSummary ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  // Keep idempotency if the exact same entry was already appended, and cap to last 6 entries.
  const deduped = existingLines.includes(entry)
    ? existingLines
    : [...existingLines.slice(-5), entry];
  const merged = deduped.join("\n").slice(0, 1500);
  const nextVersion = contact.relationshipSummaryVersion + 1;

  await tx.contact.update({
    where: { id: contact.id },
    data: {
      relationshipSummary: merged,
      relationshipSummaryVersion: nextVersion,
      relationshipSummaryUpdatedAt: input.at ?? new Date(),
    },
  });

  return { version: nextVersion, summary: merged };
}
