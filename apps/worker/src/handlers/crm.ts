import { type Db, processImportJob } from "@eigen/db";
import { formatDateTime, isSupportedLocale, type Locale } from "@eigen/shared";
import type { EmailSender } from "../email/sender.ts";
import { renderEmail } from "../email/render.ts";
import type { EventHandler } from "./types.ts";

/**
 * Runs a confirmed CSV import in batches. Idempotent: a finished job is skipped, and an
 * interrupted one continues from the last saved batch (progress is saved with each batch).
 */
export function importConfirmedHandler(db: Db): EventHandler<"import.confirmed"> {
  return {
    name: "crm.import-run",
    eventType: "import.confirmed",
    async handle({ event, payload, logger }) {
      const ran = await processImportJob(db, event.organizationId!, payload.importJobId);
      logger.info({ importJobId: payload.importJobId, ran }, "import job processed");
    },
  };
}

/**
 * Internal reminder email to the host (or owner) of a site visit. Customer messages go
 * through the notification hub (Prompt 4); this one goes only to company staff.
 * Idempotent: one delivery per event, template and recipient (email_deliveries is unique).
 */
export function siteVisitReminderHandler(deps: {
  sender: EmailSender;
  appBaseUrl: string;
}): EventHandler<"site_visit.reminder_due"> {
  return {
    name: "email.site-visit-reminder",
    eventType: "site_visit.reminder_due",
    async handle({ tx, event, payload, logger }) {
      const visit = await tx.siteVisit.findUnique({ where: { id: payload.siteVisitId } });
      if (!visit || visit.status !== "SCHEDULED") {
        logger.debug("visit no longer scheduled; no reminder");
        return;
      }
      const staffId = visit.hostUserId ?? visit.ownerUserId;
      if (!staffId) return;
      const staff = await tx.user.findUnique({ where: { id: staffId } });
      if (!staff) return;
      const to = staff.email.toLowerCase();
      const already = await tx.emailDelivery.findFirst({
        where: { sourceEventId: event.id, template: "site_visit_reminder", toEmail: to },
      });
      if (already) return;
      const [contact, project, listing, org] = await Promise.all([
        tx.contact.findUnique({ where: { id: visit.contactId }, select: { name: true } }),
        visit.projectId ? tx.project.findUnique({ where: { id: visit.projectId } }) : null,
        visit.listingId ? tx.listing.findUnique({ where: { id: visit.listingId } }) : null,
        tx.organization.findUnique({ where: { id: visit.organizationId } }),
      ]);
      const locale: Locale = isSupportedLocale(staff.locale)
        ? staff.locale
        : isSupportedLocale(org?.defaultLocale)
          ? (org!.defaultLocale as Locale)
          : "en";
      const rendered = renderEmail(
        "site_visit_reminder",
        locale,
        {
          name: staff.name,
          customer: contact?.name ?? "",
          when: formatDateTime(visit.scheduledAt, { locale }),
          place: project ? `${project.name}, ${project.city}` : listing ? listing.title : "-",
        },
        `${deps.appBaseUrl}/crm/visits`,
      );
      await tx.emailDelivery.create({
        data: {
          organizationId: visit.organizationId,
          userId: staff.id,
          toEmail: to,
          template: "site_visit_reminder",
          locale,
          sourceEventId: event.id,
          status: "SENT",
          sentAt: new Date(),
        },
      });
      await deps.sender.send({ to, template: "site_visit_reminder", ...rendered });
    },
  };
}
