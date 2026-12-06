import { notifyUser, type TenantTx } from "@eigen/db";
import { hasPermission, todayIn } from "@eigen/shared";

/**
 * The monthly page allowance (Prompt 8 follow-up). When this month's pages reach 80% and again
 * at 100%, everyone who can change the company settings (`org.edit`, a permission, never a role
 * name) gets one team alert through the hub (`notifyUser`: in the app and, by their preference,
 * email). Each level is sent once a month (`document_settings.page_warning_sent_for` is
 * "YYYY-MM:80" or "YYYY-MM:100", claimed with a conditional update so two workers send once).
 * The documents screen also shows a banner from the same numbers.
 */

export type AllowanceLevel = 0 | 80 | 100;

export function allowanceLevel(used: number, allowance: number): AllowanceLevel {
  if (allowance <= 0 || used >= allowance) return 100;
  if (used * 100 >= allowance * 80) return 80;
  return 0;
}

const TEXT = {
  80: {
    en: (used: number, total: number) =>
      `80% of this month's document pages used (${used} of ${total})`,
    hi: (used: number, total: number) =>
      `इस महीने के दस्तावेज़ पेजों में से 80% उपयोग हो गए (${total} में से ${used})`,
  },
  100: {
    en: (used: number, total: number) =>
      `This month's document pages are used up (${used} of ${total}); new documents wait`,
    hi: (used: number, total: number) =>
      `इस महीने के दस्तावेज़ पेज समाप्त (${total} में से ${used}); नए दस्तावेज़ प्रतीक्षा करेंगे`,
  },
} as const;

/** Sends the 80% or 100% alert if this month has reached it and it was not sent yet. */
export async function checkPageAllowance(
  tx: TenantTx,
  orgId: string,
  now = new Date(),
): Promise<AllowanceLevel> {
  const settings = await tx.documentSettings.findUnique({ where: { organizationId: orgId } });
  if (!settings) return 0;
  const rows = await tx.$queryRaw<Array<{ n: number }>>`SELECT document_pages_this_month() AS n`;
  const used = Number(rows[0]?.n ?? 0);
  const total = settings.monthlyPageAllowance;
  const level = allowanceLevel(used, total);
  if (!level) return 0;
  const month = todayIn("Asia/Kolkata", now).slice(0, 7);
  const sent = settings.pageWarningSentFor;
  if (sent?.startsWith(`${month}:`) && Number(sent.slice(8)) >= level) return level;
  const claimed = await tx.documentSettings.updateMany({
    where: { organizationId: orgId, pageWarningSentFor: sent },
    data: { pageWarningSentFor: `${month}:${level}` },
  });
  if (!claimed.count) return level;
  const org = await tx.organization.findUnique({ where: { id: orgId }, select: { name: true } });
  const members = await tx.membership.findMany({
    where: { status: "ACTIVE" },
    select: { userId: true, role: true, user: { select: { locale: true } } },
  });
  for (const m of members.filter((x) => hasPermission(x.role, "org.edit"))) {
    const hi = m.user.locale === "hi";
    await notifyUser(tx, {
      organizationId: orgId,
      userId: m.userId,
      kind: "SYSTEM_ALERT",
      title: hi ? TEXT[level].hi(used, total) : TEXT[level].en(used, total),
      link: "/settings/documents",
      dedupeKey: `document-pages:${month}:${level}`,
      companyName: org?.name,
      locale: m.user.locale,
    });
  }
  return level;
}
