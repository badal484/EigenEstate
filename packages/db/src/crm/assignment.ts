import type { TenantTx } from "../client.ts";

/**
 * Picks who gets a new enquiry: the first active rule whose filters match (empty filter =
 * any), then round-robin among that rule's people who are still active members.
 * The counter is incremented in the same transaction (row lock), so parallel leads are
 * spread evenly. Returns null when no rule matches.
 */
export async function pickAssignee(
  tx: TenantTx,
  lead: { projectId?: string | null; locale?: string | null; city?: string | null },
): Promise<string | null> {
  const rules = await tx.assignmentRule.findMany({
    where: { isActive: true },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  const norm = (s?: string | null) => (s ?? "").trim().toLowerCase();
  for (const rule of rules) {
    if (rule.projectId && rule.projectId !== lead.projectId) continue;
    if (rule.locale && rule.locale !== lead.locale) continue;
    if (rule.city && norm(rule.city) !== norm(lead.city)) continue;
    const active = await tx.membership.findMany({
      where: { userId: { in: rule.userIds }, status: "ACTIVE" },
      select: { userId: true },
    });
    const eligible = rule.userIds.filter((id) => active.some((m) => m.userId === id));
    if (!eligible.length) continue;
    const updated = await tx.assignmentRule.update({
      where: { id: rule.id },
      data: { assignedCount: { increment: 1 } },
    });
    return eligible[(updated.assignedCount - 1) % eligible.length]!;
  }
  return null;
}
