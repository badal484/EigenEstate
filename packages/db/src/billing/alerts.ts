import {
  type BillingTextKey,
  billingText,
  emailFromText,
  hasPermission,
  isSupportedLocale,
  type MembershipRole,
  MEMBERSHIP_ROLES,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { sendNotification } from "../notify/send.ts";

/** Roles that see billing (OWNER by default; the matrix decides). */
export const BILLING_ROLES: MembershipRole[] = MEMBERSHIP_ROLES.filter((r) =>
  hasPermission(r, "billing.view"),
);

/** The people billing messages go to: active members whose role has billing.view. */
export async function billingRecipients(tx: TenantTx, orgId: string) {
  const members = await tx.membership.findMany({
    where: { organizationId: orgId, status: "ACTIVE", role: { in: BILLING_ROLES } },
    include: { user: true },
  });
  return members.map((m) => ({ userId: m.userId, locale: m.user.locale }));
}

/**
 * Sends one billing message to every billing person: an in-app notification and an email
 * through the hub (purpose ACCOUNT: never blocked by consent or by billing). `key` makes it
 * idempotent: the same key never sends twice to the same person.
 */
export async function sendBillingAlert(
  tx: TenantTx,
  input: {
    orgId: string;
    text: BillingTextKey;
    vars: (locale: string) => Record<string, string>;
    key: string;
    link: string;
  },
): Promise<number> {
  const org = await tx.organization.findUniqueOrThrow({ where: { id: input.orgId } });
  let sent = 0;
  for (const r of await billingRecipients(tx, input.orgId)) {
    const locale = isSupportedLocale(r.locale) ? r.locale : "en";
    const t = billingText(locale, input.text, input.vars(locale));
    const dedupeKey = `billing:${input.key}`;
    const exists = await tx.inAppNotification.findFirst({ where: { userId: r.userId, dedupeKey } });
    if (!exists) {
      await tx.inAppNotification.create({
        data: {
          organizationId: input.orgId,
          userId: r.userId,
          kind: "SYSTEM_ALERT",
          title: t.subject.slice(0, 300),
          body: t.text.slice(0, 2000),
          link: input.link.startsWith("http") ? new URL(input.link).pathname : input.link,
          inApp: true,
          dedupeKey,
        },
      });
    }
    const email = emailFromText({
      subject: t.subject,
      text: t.text,
      locale: t.locale,
      companyName: "Eigen Estate",
      footer: org.name,
    });
    const result = await sendNotification(tx, {
      organizationId: input.orgId,
      recipient: { type: "USER", userId: r.userId },
      purpose: "ACCOUNT",
      content: { locale: t.locale, subject: email.subject, text: email.text, html: email.html },
      contentKey: `billing_${input.text}`,
      idempotencyKey: `${dedupeKey}:${r.userId}`,
    });
    if (result.created) sent++;
  }
  return sent;
}
