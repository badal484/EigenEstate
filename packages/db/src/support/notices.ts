/**
 * Support and service desk messages (Prompt 10). Team and account messages (tickets, alerts,
 * complaints) are an in-app notification plus an email through the hub with purpose ACCOUNT.
 * Buyer updates use the company's SERVICE templates through sendNotification, so canContact,
 * the buyer's language and every hub rule apply. Every send has an idempotency key.
 */
import {
  emailFromText,
  formatDateTime,
  hasPermission,
  isSupportedLocale,
  type Locale,
  MEMBERSHIP_ROLES,
  type Permission,
  type SupportTextKey,
  supportText,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { type HubOptions, type SendResult, sendNotification } from "../notify/send.ts";

/** Active members whose role has the permission (the matrix decides, never role names). */
export async function membersWith(tx: TenantTx, orgId: string, permission: Permission) {
  const roles = MEMBERSHIP_ROLES.filter((r) => hasPermission(r, permission));
  const members = await tx.membership.findMany({
    where: { organizationId: orgId, status: "ACTIVE", role: { in: roles } },
    include: { user: true },
  });
  return members.map((m) => ({ userId: m.userId, locale: m.user.locale }));
}

/** In-app + email to each person, once per key and person. Returns how many were new. */
export async function sendSupportNotice(
  tx: TenantTx,
  input: {
    orgId: string;
    userIds: readonly string[];
    text: SupportTextKey;
    vars: (locale: string) => Record<string, string>;
    key: string;
    link: string;
    /** Only in-app (live chat, low-value updates). */
    inAppOnly?: boolean;
  },
): Promise<number> {
  const ids = [...new Set(input.userIds)];
  if (!ids.length) return 0;
  const users = await tx.user.findMany({ where: { id: { in: ids } } });
  const org = await tx.organization.findUniqueOrThrow({ where: { id: input.orgId } });
  let sent = 0;
  for (const u of users) {
    const locale = isSupportedLocale(u.locale) ? u.locale : "en";
    const t = supportText(locale, input.text, input.vars(locale));
    const dedupeKey = `support:${input.key}`;
    const exists = await tx.inAppNotification.findFirst({ where: { userId: u.id, dedupeKey } });
    if (!exists) {
      await tx.inAppNotification.create({
        data: {
          organizationId: input.orgId,
          userId: u.id,
          kind: "SYSTEM_ALERT",
          title: t.subject.slice(0, 300),
          body: t.text.slice(0, 2000),
          link: input.link,
          inApp: true,
          dedupeKey,
        },
      });
      sent++;
    }
    if (input.inAppOnly) continue;
    const email = emailFromText({
      subject: t.subject,
      text: t.text,
      locale: t.locale,
      companyName: "Eigen Estate",
      footer: org.name,
    });
    await sendNotification(tx, {
      organizationId: input.orgId,
      recipient: { type: "USER", userId: u.id },
      purpose: "ACCOUNT",
      content: { locale: t.locale, subject: email.subject, text: email.text, html: email.html },
      contentKey: `support_${input.text}`,
      idempotencyKey: `${dedupeKey}:${u.id}`,
    });
  }
  return sent;
}

export type BuyerTemplate =
  | "service_request_received"
  | "service_request_update"
  | "service_request_waiting"
  | "service_request_resolved"
  | "snag_fixed";

/**
 * One update to the buyer of a service request, in their language, through the hub (purpose
 * SERVICE: canContact runs when queueing and again before sending). Never states an amount.
 */
export async function sendBuyerUpdate(
  tx: TenantTx,
  input: {
    orgId: string;
    requestId: string;
    template: BuyerTemplate;
    vars?: Record<string, string>;
    idempotencyKey: string;
    now?: Date;
  },
  hub?: HubOptions,
): Promise<SendResult | null> {
  const r = await tx.serviceRequest.findUnique({ where: { id: input.requestId } });
  if (!r) return null;
  const contact = await tx.contact.findUnique({ where: { id: r.contactId } });
  if (!contact) return null;
  const org = await tx.organization.findUniqueOrThrow({ where: { id: input.orgId } });
  const locale = (
    isSupportedLocale(contact.preferredLocale ?? "") ? contact.preferredLocale : "en"
  ) as Locale;
  const variables: Record<string, string> = {
    name: contact.name.split(" ")[0] ?? contact.name,
    reference: r.reference,
    company: org.name,
    promised: r.dueAt ? formatDateTime(r.dueAt, { locale }) : "",
    ...input.vars,
  };
  return sendNotification(
    tx,
    {
      organizationId: input.orgId,
      recipient: { type: "CONTACT", contactId: r.contactId },
      purpose: "SERVICE",
      templateKey: input.template,
      variables,
      idempotencyKey: input.idempotencyKey,
      related: { bookingId: r.bookingId, dealId: r.dealId },
      now: input.now,
    },
    hub,
  );
}
