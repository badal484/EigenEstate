import {
  applyMessageStatus,
  companyNow,
  emitEvent,
  hubSettings,
  ensureSharedEmailConnection,
  installStarterTemplates,
  notifyUser,
  sendNotification,
  type TenantTx,
} from "@eigen/db";
import {
  type EventType,
  formatDateTime,
  isSupportedLocale,
  type Locale,
  toWhatsappPositional,
} from "@eigen/shared";
import { renderEmail } from "../email/render.ts";
import { deliverInline, deliverMessage, hubOptions, type NotifyDeps } from "../notify/deliver.ts";
import type { MediaStore } from "../notify/media.ts";
import { channelName, teamText } from "../notify/texts.ts";
import { processWebhookEvent } from "../notify/webhooks.ts";
import type { EventHandler } from "./types.ts";

export type NotifyHandlerDeps = NotifyDeps & { media: MediaStore | null };

const localeOf = (value: string | null | undefined): Locale =>
  isSupportedLocale(value) ? value : "en";

/** Notifies one team member (bell, email or both by their preference) and sends the email. */
export async function notifyTeamMember(
  deps: NotifyHandlerDeps,
  tx: TenantTx,
  input: {
    organizationId: string;
    userId: string;
    kind: Parameters<typeof notifyUser>[1]["kind"];
    title: (locale: Locale) => string;
    body?: (locale: Locale) => string | null;
    link?: string | null;
    dedupeKey?: string | null;
    emailContent?: (locale: Locale) => { subject: string; text: string; html: string };
    emailLabel?: string;
  },
) {
  const user = await tx.user.findUnique({ where: { id: input.userId } });
  if (!user) return null;
  const org = await tx.organization.findUnique({ where: { id: input.organizationId } });
  const locale = localeOf(user.locale);
  const result = await notifyUser(tx, {
    organizationId: input.organizationId,
    userId: input.userId,
    kind: input.kind,
    title: input.title(locale),
    body: input.body?.(locale) ?? null,
    link: input.link ?? null,
    dedupeKey: input.dedupeKey ?? null,
    emailLink: input.link ? `${deps.appBaseUrl}${input.link}` : null,
    companyName: org?.name,
    locale,
    emailContent: input.emailContent ? { locale, ...input.emailContent(locale) } : undefined,
  });
  await deliverInline(
    deps,
    tx,
    result.email,
    input.emailLabel ?? `notification.${input.kind.toLowerCase()}`,
  );
  return result.notification;
}

/** A queued customer message: send it (claim, check again, provider, status). */
function deliverHandler(deps: NotifyHandlerDeps): EventHandler<"message.queued"> {
  return {
    name: "notify.deliver",
    eventType: "message.queued",
    async handle({ event, payload, logger }) {
      const outcome = await deliverMessage(deps, event.organizationId!, payload.messageId);
      logger.info({ messageId: payload.messageId, outcome }, "message delivery");
    },
  };
}

/** A stored provider call: process it once. */
function webhookHandler(deps: NotifyHandlerDeps): EventHandler<"webhook.received"> {
  return {
    name: "notify.webhook",
    eventType: "webhook.received",
    async handle({ tx, payload, logger }) {
      const event = await tx.webhookEvent.findUnique({ where: { id: payload.webhookEventId } });
      if (!event || event.status !== "RECEIVED") return;
      const connection = await tx.channelConnection.findUnique({
        where: { id: event.connectionId },
      });
      if (!connection) {
        await tx.webhookEvent.update({
          where: { id: event.id },
          data: { status: "IGNORED", processedAt: new Date() },
        });
        return;
      }
      const counts = await processWebhookEvent(deps, tx, event, connection);
      await tx.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: counts.statuses + counts.inbound + counts.templates > 0 ? "PROCESSED" : "IGNORED",
          processedAt: new Date(),
        },
      });
      logger.info({ webhookEventId: event.id, ...counts }, "webhook processed");
    },
  };
}

/** New company: install the starter templates (English and Hindi, every channel). */
const installTemplatesHandler: EventHandler<"organization.created"> = {
  name: "notify.install-templates",
  eventType: "organization.created",
  async handle({ tx, payload }) {
    await installStarterTemplates(tx, payload.organizationId);
  },
};

/** New company: Eigen Estate's shared email sender until it connects its own (ADR 0074). */
const sharedEmailHandler: EventHandler<"organization.created"> = {
  name: "notify.shared-email",
  eventType: "organization.created",
  async handle({ tx, payload }) {
    await ensureSharedEmailConnection(tx, payload.organizationId);
  },
};

/** A WhatsApp template was submitted for approval: send it to the provider. */
function templateSubmitHandler(deps: NotifyHandlerDeps): EventHandler<"template.submitted"> {
  return {
    name: "notify.template-submit",
    eventType: "template.submitted",
    async handle({ tx, event, payload, logger }) {
      const version = await tx.templateVersion.findUnique({
        where: { id: payload.templateVersionId },
      });
      if (
        !version ||
        version.status !== "SUBMITTED" ||
        version.channel !== "WHATSAPP" ||
        version.waTemplateId
      )
        return;
      const connection = await tx.channelConnection.findFirst({
        where: { channel: "WHATSAPP", status: "ACTIVE" },
      });
      if (!connection) return;
      const secrets: Record<string, string> = {};
      for (const [k, v] of Object.entries(
        (connection.encryptedSecrets ?? {}) as Record<string, string>,
      )) {
        secrets[k] = await deps.encryption.decrypt(tx, connection.organizationId, v);
      }
      const adapter = deps.adapters(connection, secrets);
      if (!adapter.submitTemplate) return;
      const variables = (version.variables as Array<{ name: string }>) ?? [];
      const result = await adapter.submitTemplate({
        name: version.waTemplateName ?? `template_${version.id.slice(0, 8)}`,
        language: version.locale,
        category: version.waCategory ?? "UTILITY",
        body: toWhatsappPositional(version.body),
        examples: variables.map((v) => `example ${v.name}`),
      });
      const status = result.status.toUpperCase() === "APPROVED" ? "APPROVED" : "SUBMITTED";
      await tx.templateVersion.update({
        where: { id: version.id },
        data: {
          waTemplateId: result.providerTemplateId || null,
          status,
          approvedAt: status === "APPROVED" ? new Date() : null,
        },
      });
      if (status === "APPROVED") {
        await emitEvent(tx, {
          type: "template.status_changed",
          organizationId: event.organizationId!,
          payload: { templateVersionId: version.id, status },
          actor: { type: "SYSTEM" },
        });
      }
      logger.info({ templateVersionId: version.id, status }, "template submitted");
    },
  };
}

/**
 * Customer messages for a site visit: a confirmation now, and reminders one day and two hours
 * before. All go through the hub (canContact, quiet hours, language). A rescheduled visit
 * cancels the reminders for the old time; the delivery step also skips a reminder whose visit
 * changed or was cancelled.
 */
function siteVisitCustomerHandler(
  deps: NotifyHandlerDeps,
  eventType: "site_visit.scheduled" | "site_visit.rescheduled",
): EventHandler<typeof eventType> {
  return {
    name: `notify.site-visit-customer.${eventType}`,
    eventType,
    async handle({ tx, payload }) {
      const visit = await tx.siteVisit.findUnique({ where: { id: payload.siteVisitId } });
      if (!visit || visit.status !== "SCHEDULED") return;
      const orgId = visit.organizationId;
      const now = companyNow(await hubSettings(tx));
      const iso = visit.scheduledAt.toISOString();
      const [project, listing] = await Promise.all([
        visit.projectId ? tx.project.findUnique({ where: { id: visit.projectId } }) : null,
        visit.listingId ? tx.listing.findUnique({ where: { id: visit.listingId } }) : null,
      ]);
      // Reminders for an earlier time of this visit are cancelled.
      const old = await tx.message.findMany({
        where: {
          siteVisitId: visit.id,
          status: { in: ["SCHEDULED", "QUEUED"] },
          templateKey: { in: ["site_visit_reminder_1d", "site_visit_reminder_2h"] },
        },
      });
      for (const m of old) {
        if ((m.variables as Record<string, string>).visit_time !== iso) {
          await applyMessageStatus(tx, m, "CANCELLED", {
            source: "worker",
            detail: "VISIT_RESCHEDULED",
          });
        }
      }
      const variables = { project: project?.name ?? listing?.title ?? "-", visit_time: iso };
      const send = (templateKey: string, scheduledFor: Date | null, suffix: string) =>
        sendNotification(
          tx,
          {
            organizationId: orgId,
            recipient: { type: "CONTACT", contactId: visit.contactId },
            purpose: "SERVICE",
            templateKey,
            variables,
            idempotencyKey: `visit:${visit.id}:${iso}:${suffix}`,
            scheduledFor,
            related: { siteVisitId: visit.id, dealId: visit.dealId, enquiryId: visit.enquiryId },
            now,
          },
          hubOptions(deps),
        ).catch((error: unknown) => {
          if ((error as { code?: string }).code === "TEMPLATE_NOT_FOUND") return null;
          throw error;
        });
      await send("site_visit_confirmed", null, "confirmed");
      const dayBefore = new Date(visit.scheduledAt.getTime() - 24 * 3_600_000);
      const twoHoursBefore = new Date(visit.scheduledAt.getTime() - 2 * 3_600_000);
      if (dayBefore.getTime() > now.getTime() + 5 * 60_000)
        await send("site_visit_reminder_1d", dayBefore, "1d");
      if (twoHoursBefore.getTime() > now.getTime())
        await send("site_visit_reminder_2h", twoHoursBefore, "2h");
    },
  };
}

/**
 * Reminder to the person from the company who meets the customer (bell and email by their
 * preference). Replaces the email-only reminder of Prompt 3; the email text is the same.
 */
function siteVisitStaffHandler(deps: NotifyHandlerDeps): EventHandler<"site_visit.reminder_due"> {
  return {
    name: "notify.site-visit-staff",
    eventType: "site_visit.reminder_due",
    async handle({ tx, payload, logger }) {
      const visit = await tx.siteVisit.findUnique({ where: { id: payload.siteVisitId } });
      if (!visit || visit.status !== "SCHEDULED") {
        logger.debug("visit no longer scheduled; no reminder");
        return;
      }
      const staffId = visit.hostUserId ?? visit.ownerUserId;
      if (!staffId) return;
      const [contact, project, listing, staff] = await Promise.all([
        tx.contact.findUnique({ where: { id: visit.contactId }, select: { name: true } }),
        visit.projectId ? tx.project.findUnique({ where: { id: visit.projectId } }) : null,
        visit.listingId ? tx.listing.findUnique({ where: { id: visit.listingId } }) : null,
        tx.user.findUnique({ where: { id: staffId } }),
      ]);
      if (!staff) return;
      const place = project ? `${project.name}, ${project.city}` : listing ? listing.title : "-";
      const when = (locale: Locale) => formatDateTime(visit.scheduledAt, { locale });
      await notifyTeamMember(deps, tx, {
        organizationId: visit.organizationId,
        userId: staffId,
        kind: "SITE_VISIT_SOON",
        title: (l) => teamText(l, "visitSoonTitle", { when: when(l) }),
        body: (l) => teamText(l, "visitSoonBody", { customer: contact?.name ?? "", place }),
        link: "/crm/visits",
        dedupeKey: `visit-soon:${visit.id}:${visit.scheduledAt.toISOString()}`,
        emailLabel: "site_visit_reminder",
        emailContent: (l) =>
          renderEmail(
            "site_visit_reminder",
            l,
            { name: staff.name, customer: contact?.name ?? "", when: when(l), place },
            `${deps.appBaseUrl}/crm/visits`,
          ),
      });
    },
  };
}

function leadAssignedHandler<T extends "contact.assigned" | "lead.captured">(
  deps: NotifyHandlerDeps,
  eventType: T,
): EventHandler<T> {
  return {
    name: `notify.lead-assigned.${eventType}`,
    eventType,
    async handle({ tx, event, payload }) {
      const p = payload as {
        contactId: string;
        toUserId?: string | null;
        assignedUserId?: string | null;
      };
      const userId = p.toUserId ?? p.assignedUserId ?? null;
      if (!userId) return;
      const contact = await tx.contact.findUnique({
        where: { id: p.contactId },
        select: { name: true },
      });
      if (!contact) return;
      await notifyTeamMember(deps, tx, {
        organizationId: event.organizationId!,
        userId,
        kind: "LEAD_ASSIGNED",
        title: (l) => teamText(l, "leadAssignedTitle", { name: contact.name }),
        body: (l) => teamText(l, "leadAssignedBody"),
        link: `/crm/contacts/${p.contactId}`,
        dedupeKey: `lead:${p.contactId}:${userId}:${event.id}`,
      });
    },
  };
}

function enquiryAssignedHandler(deps: NotifyHandlerDeps): EventHandler<"enquiry.assigned"> {
  return {
    name: "notify.lead-assigned.enquiry",
    eventType: "enquiry.assigned",
    async handle({ tx, event, payload }) {
      if (!payload.toUserId) return;
      const enquiry = await tx.enquiry.findUnique({ where: { id: payload.enquiryId } });
      if (!enquiry) return;
      const contact = await tx.contact.findUnique({
        where: { id: enquiry.contactId },
        select: { name: true },
      });
      await notifyTeamMember(deps, tx, {
        organizationId: event.organizationId!,
        userId: payload.toUserId,
        kind: "LEAD_ASSIGNED",
        title: (l) => teamText(l, "leadAssignedTitle", { name: contact?.name ?? "" }),
        body: (l) => teamText(l, "leadAssignedBody"),
        link: `/crm/contacts/${enquiry.contactId}`,
        dedupeKey: `enquiry:${enquiry.id}:${payload.toUserId}:${event.id}`,
      });
    },
  };
}

/** A customer wrote in: tell the person the conversation is assigned to. */
function inboundAlertHandler(deps: NotifyHandlerDeps): EventHandler<"message.received"> {
  return {
    name: "notify.inbound-alert",
    eventType: "message.received",
    async handle({ tx, event, payload }) {
      const [conversation, contact, message] = await Promise.all([
        tx.conversation.findUnique({ where: { id: payload.conversationId } }),
        tx.contact.findUnique({ where: { id: payload.contactId } }),
        tx.message.findUnique({ where: { id: payload.messageId } }),
      ]);
      const userId = conversation?.assignedUserId ?? contact?.ownerUserId;
      if (!userId || !contact) return;
      await notifyTeamMember(deps, tx, {
        organizationId: event.organizationId!,
        userId,
        kind: "CUSTOMER_MESSAGE",
        title: (l) =>
          teamText(l, "customerMessageTitle", {
            name: contact.name,
            channel: channelName(payload.channel, l),
          }),
        body: () => (message?.bodyText ?? "").slice(0, 200) || null,
        link: `/inbox/${payload.conversationId}`,
        dedupeKey: `inbound:${payload.messageId}`,
      });
    },
  };
}

/** A customer message failed for good: tell whoever sent it (or the contact's owner). */
function failedAlertHandler(deps: NotifyHandlerDeps): EventHandler<"message.failed"> {
  return {
    name: "notify.failed-alert",
    eventType: "message.failed",
    async handle({ tx, event, payload }) {
      const message = await tx.message.findUnique({ where: { id: payload.messageId } });
      if (!message?.contactId) return;
      const contact = await tx.contact.findUnique({ where: { id: message.contactId } });
      const userId = message.createdByUserId ?? contact?.ownerUserId;
      if (!userId || !contact) return;
      await notifyTeamMember(deps, tx, {
        organizationId: event.organizationId!,
        userId,
        kind: "MESSAGE_FAILED",
        title: (l) => teamText(l, "messageFailedTitle", { name: contact.name }),
        body: (l) => teamText(l, "messageFailedBody", { reason: payload.reason }),
        link: `/messages/${message.id}`,
        dedupeKey: `failed:${message.id}`,
      });
    },
  };
}

/** The circuit breaker paused a connection: alert owners and administrators in the bell. */
function circuitAlertHandler(deps: NotifyHandlerDeps): EventHandler<"connection.circuit_opened"> {
  return {
    name: "notify.circuit-alert",
    eventType: "connection.circuit_opened",
    async handle({ tx, event, payload }) {
      const connection = await tx.channelConnection.findUnique({
        where: { id: payload.connectionId },
      });
      if (!connection) return;
      const admins = await tx.membership.findMany({
        where: { role: { in: ["OWNER", "ADMIN"] }, status: "ACTIVE" },
      });
      for (const m of admins) {
        await notifyTeamMember(deps, tx, {
          organizationId: event.organizationId!,
          userId: m.userId,
          kind: "SYSTEM_ALERT",
          title: (l) =>
            teamText(l, "circuitTitle", { channel: channelName(connection.channel, l) }),
          body: (l) =>
            teamText(l, "circuitBody", {
              until: formatDateTime(new Date(payload.pausedUntil), { locale: l }),
            }),
          link: "/settings/channels",
          dedupeKey: `circuit:${connection.id}:${payload.pausedUntil}`,
        });
      }
    },
  };
}

export function createNotifyHandlers(deps: NotifyHandlerDeps): Array<EventHandler<EventType>> {
  return [
    deliverHandler(deps),
    webhookHandler(deps),
    installTemplatesHandler,
    sharedEmailHandler,
    templateSubmitHandler(deps),
    siteVisitCustomerHandler(deps, "site_visit.scheduled"),
    siteVisitCustomerHandler(deps, "site_visit.rescheduled"),
    siteVisitStaffHandler(deps),
    leadAssignedHandler(deps, "contact.assigned"),
    leadAssignedHandler(deps, "lead.captured"),
    enquiryAssignedHandler(deps),
    inboundAlertHandler(deps),
    failedAlertHandler(deps),
    circuitAlertHandler(deps),
  ] as unknown as Array<EventHandler<EventType>>;
}
