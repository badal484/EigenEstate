import type { InAppNotification, NotificationKind } from "@prisma/client";
import { DEFAULT_NOTIFICATION_DELIVERY, emailFromText, isSupportedLocale } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent } from "../outbox.ts";
import { sendNotification, type SendResult, type SystemContent } from "./send.ts";

export interface TeamNotification {
  organizationId: string;
  userId: string;
  kind: NotificationKind;
  /** Already in the person's language. */
  title: string;
  body?: string | null;
  /** Path inside the web app, e.g. /crm/contacts/<id>. */
  link?: string | null;
  /** The same key for the same person creates one notification. */
  dedupeKey?: string | null;
  /** Absolute link for the email version. */
  emailLink?: string | null;
  companyName?: string;
  locale?: string;
  /** A ready email (system catalogue) to use instead of the simple one built from the title. */
  emailContent?: SystemContent;
}

/**
 * Notifies a team member according to their preference for this kind: in the bell, by
 * email (through the hub, from the platform sender), both, or in the daily summary.
 * Returns the email message for the worker to deliver, if one was created.
 */
export async function notifyUser(
  tx: TenantTx,
  input: TeamNotification,
): Promise<{ notification: InAppNotification | null; email: SendResult | null }> {
  const member = await tx.membership.findFirst({
    where: { userId: input.userId, status: "ACTIVE" },
  });
  if (!member) return { notification: null, email: null };
  if (input.dedupeKey) {
    const existing = await tx.inAppNotification.findFirst({
      where: { userId: input.userId, dedupeKey: input.dedupeKey },
    });
    if (existing) return { notification: existing, email: null };
  }
  const pref = await tx.notificationPreference.findFirst({
    where: { userId: input.userId, kind: input.kind },
  });
  const delivery = pref?.delivery ?? DEFAULT_NOTIFICATION_DELIVERY[input.kind];
  const notification = await tx.inAppNotification.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId,
      kind: input.kind,
      title: input.title.slice(0, 300),
      body: input.body?.slice(0, 2000) ?? null,
      link: input.link ?? null,
      inApp: delivery === "IN_APP" || delivery === "BOTH",
      digestPending: delivery === "DIGEST",
      dedupeKey: input.dedupeKey ?? null,
    },
  });
  await emitEvent(tx, {
    type: "notification.created",
    organizationId: input.organizationId,
    payload: { notificationId: notification.id, userId: input.userId, kind: input.kind },
    actor: { type: "SYSTEM" },
    entity: { type: "notification", id: notification.id },
  });
  let email: SendResult | null = null;
  if (delivery === "EMAIL" || delivery === "BOTH") {
    const locale = isSupportedLocale(input.locale) ? input.locale : "en";
    const text = [input.body, input.emailLink].filter(Boolean).join("\n\n") || input.title;
    const built =
      input.emailContent ??
      emailFromText({
        subject: input.title,
        text,
        locale,
        companyName: input.companyName ?? "Eigen Estate",
      });
    email = await sendNotification(tx, {
      organizationId: input.organizationId,
      recipient: { type: "USER", userId: input.userId },
      purpose: "SERVICE",
      content: { locale, subject: built.subject, text: built.text, html: built.html },
      idempotencyKey: `notification:${notification.id}`,
    });
  }
  return { notification, email };
}
