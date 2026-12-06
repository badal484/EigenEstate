/**
 * Support, service desk and reports in the worker (Prompt 10).
 * Handlers (idempotent: every message has a key, escalation checks the current value):
 *   tickets -> requester and watchers (ACCOUNT); service requests -> the buyer through the hub
 *   (SERVICE templates, canContact) and the team; complaints -> managers; alerts -> the people
 *   whose permission the alert needs.
 * Jobs: ticket and service clocks (every minute), health alerts (every 10 minutes), attachment
 *   scan (every few seconds), nightly dashboard numbers (01:30 India time) and the Monday email.
 */
import {
  boardTotals,
  buildDailyStats,
  collectSignals,
  type Db,
  type EncryptionService,
  type HubOptions,
  markServiceBreach,
  membersWith,
  reconcileAlerts,
  runTicketClock,
  sendBuyerUpdate,
  sendSupportNotice,
  supportSettings,
  type TenantTx,
  emitEvent,
  weeklySummaryLines,
} from "@eigen/db";
import {
  ALERT_TITLES,
  type AlertKind,
  addDays,
  isoWeekLabel,
  MANY_COMPANIES_THRESHOLD,
  type Permission,
  todayIn,
} from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import type { FileStore, VirusScanner } from "@eigen/documents";
import { ScannerUnavailable } from "@eigen/documents";
import type { EmailSender } from "./email/sender.ts";
import type { EventHandler } from "./handlers/types.ts";

export const SUPPORT_NIGHTLY_QUEUE = "support-nightly";
export const SUPPORT_NIGHTLY_CRON = "30 1 * * *";
export const WEEKLY_REPORT_QUEUE = "weekly-report";
/** Monday 08:00 India time. */
export const WEEKLY_REPORT_CRON = "0 8 * * 1";
export const SUPPORT_CLOCK_MS = 60_000;
export const SUPPORT_HEALTH_MS = 10 * 60_000;
export const SUPPORT_SCAN_MS = 5_000;

export interface SupportWorkerDeps {
  db: Db;
  hub: HubOptions;
  appBaseUrl: string;
  platform: EmailSender;
  store: FileStore;
  scanner: VirusScanner;
  encryption: EncryptionService;
  logger: Logger;
}

const ticketPeople = (t: { requesterUserId: string | null; watcherUserIds: string[] }) =>
  [t.requesterUserId, ...t.watcherUserIds].filter((x): x is string => Boolean(x));

/** Managers for complaints and breaches: people who may export reports (the matrix decides). */
const MANAGER_PERMISSION: Permission = "reports.export";

async function serviceTeam(tx: TenantTx, orgId: string, assigneeUserId: string | null) {
  if (assigneeUserId) return [assigneeUserId];
  return (await membersWith(tx, orgId, "service_desk.manage")).map((m) => m.userId);
}

export function createSupportHandlers(deps: SupportWorkerDeps): EventHandler[] {
  const created: EventHandler<"ticket.created"> = {
    name: "support.ticket-created",
    eventType: "ticket.created",
    async handle({ tx, event, payload }) {
      const t = await tx.supportTicket.findUnique({ where: { id: payload.ticketId } });
      if (!t) return;
      await sendSupportNotice(tx, {
        orgId: event.organizationId!,
        userIds: ticketPeople(t),
        text: "ticket_received",
        key: `ticket:${t.id}:received`,
        link: `/support/tickets/${t.id}`,
        vars: (locale) => ({
          number: String(t.number),
          subject: t.subject,
          promised: t.dueAt
            ? t.dueAt.toLocaleString(locale === "hi" ? "hi-IN" : "en-IN", {
                timeZone: "Asia/Kolkata",
              })
            : "-",
        }),
      });
    },
  };

  const replied: EventHandler<"ticket.replied"> = {
    name: "support.ticket-replied",
    eventType: "ticket.replied",
    async handle({ tx, event, payload }) {
      if (payload.author !== "STAFF") return;
      const m = await tx.supportTicketMessage.findUnique({ where: { id: payload.messageId } });
      if (!m || m.internal) return; // Internal notes never leave the staff console.
      const t = await tx.supportTicket.findUniqueOrThrow({ where: { id: payload.ticketId } });
      await sendSupportNotice(tx, {
        orgId: event.organizationId!,
        userIds: ticketPeople(t),
        text: "ticket_reply",
        key: `ticket:${t.id}:reply:${m.id}`,
        link: `/support/tickets/${t.id}`,
        inAppOnly: m.liveChat,
        vars: () => ({
          number: String(t.number),
          subject: t.subject,
          message: m.body.slice(0, 1500),
        }),
      });
    },
  };

  const status: EventHandler<"ticket.status_changed"> = {
    name: "support.ticket-resolved",
    eventType: "ticket.status_changed",
    async handle({ tx, event, payload }) {
      if (payload.to !== "RESOLVED") return;
      const t = await tx.supportTicket.findUniqueOrThrow({ where: { id: payload.ticketId } });
      const settings = await supportSettings(tx);
      await sendSupportNotice(tx, {
        orgId: event.organizationId!,
        userIds: ticketPeople(t),
        text: "ticket_resolved",
        key: `ticket:${t.id}:resolved:${event.id}`,
        link: `/support/tickets/${t.id}`,
        vars: () => ({
          number: String(t.number),
          subject: t.subject,
          days: String(settings.autoCloseDays),
        }),
      });
    },
  };

  const breached: EventHandler<"ticket.sla_breached"> = {
    name: "support.ticket-escalate",
    eventType: "ticket.sla_breached",
    async handle({ tx, payload }) {
      if (payload.level !== "BREACHED") return;
      // Escalation: one step up (never to URGENT, which is only for outages, security or a
      // blocked company) and back to the unassigned queue's top. Checking the value keeps a
      // second run harmless.
      const t = await tx.supportTicket.findUnique({ where: { id: payload.ticketId } });
      if (!t) return;
      const next = t.priority === "LOW" ? "NORMAL" : t.priority === "NORMAL" ? "HIGH" : null;
      if (next) {
        await tx.supportTicket.updateMany({
          where: { id: t.id, priority: t.priority },
          data: { priority: next },
        });
      }
    },
  };

  const alertOpened: EventHandler<"proactive_alert.opened"> = {
    name: "support.alert-opened",
    eventType: "proactive_alert.opened",
    async handle({ tx, event, payload }) {
      const a = await tx.proactiveAlert.findUnique({ where: { id: payload.alertId } });
      if (!a || a.status !== "OPEN" || a.severity === "INFO") return;
      const people = await membersWith(tx, event.organizationId!, a.permission as Permission);
      const title = ALERT_TITLES[a.kind as AlertKind];
      await sendSupportNotice(tx, {
        orgId: event.organizationId!,
        userIds: people.map((p) => p.userId),
        text: "alert_opened",
        key: `alert:${a.id}`,
        link: a.fixLink,
        vars: (locale) => ({ title: title ? (locale === "hi" ? title.hi : title.en) : a.kind }),
      });
    },
  };

  const serviceCreated: EventHandler<"service_request.created"> = {
    name: "service.created",
    eventType: "service_request.created",
    async handle({ tx, event, payload }) {
      const orgId = event.organizationId!;
      const r = await tx.serviceRequest.findUnique({ where: { id: payload.requestId } });
      if (!r) return;
      await sendBuyerUpdate(
        tx,
        {
          orgId,
          requestId: r.id,
          template: "service_request_received",
          idempotencyKey: `service:${r.id}:received`,
        },
        deps.hub,
      );
      await sendSupportNotice(tx, {
        orgId,
        userIds: await serviceTeam(tx, orgId, r.assigneeUserId),
        text: "service_new_request",
        key: `service:${r.id}:new`,
        link: `/service/${r.id}`,
        inAppOnly: true,
        vars: () => ({ reference: r.reference, category: r.category, subject: r.subject }),
      });
    },
  };

  const serviceUpdated: EventHandler<"service_request.updated"> = {
    name: "service.updated",
    eventType: "service_request.updated",
    async handle({ tx, event, payload }) {
      const orgId = event.organizationId!;
      const r = await tx.serviceRequest.findUnique({ where: { id: payload.requestId } });
      if (!r) return;
      const m = payload.messageId
        ? await tx.serviceRequestMessage.findUnique({ where: { id: payload.messageId } })
        : null;
      if (payload.kind === "BUYER_MESSAGE") {
        await sendSupportNotice(tx, {
          orgId,
          userIds: await serviceTeam(tx, orgId, r.assigneeUserId),
          text: "service_buyer_message",
          key: `service:${r.id}:buyer:${payload.messageId ?? event.id}`,
          link: `/service/${r.id}`,
          inAppOnly: true,
          vars: () => ({ reference: r.reference, message: (m?.body ?? "").slice(0, 500) }),
        });
        return;
      }
      if ((payload.kind !== "REPLY" && payload.kind !== "WAITING_ON_BUYER") || !m || m.internal)
        return;
      await sendBuyerUpdate(
        tx,
        {
          orgId,
          requestId: r.id,
          template: payload.kind === "REPLY" ? "service_request_update" : "service_request_waiting",
          vars: { message: m.body.slice(0, 900) },
          idempotencyKey: `service:${r.id}:msg:${m.id}`,
        },
        deps.hub,
      );
    },
  };

  const serviceResolved: EventHandler<"service_request.resolved"> = {
    name: "service.resolved",
    eventType: "service_request.resolved",
    async handle({ tx, event, payload }) {
      await sendBuyerUpdate(
        tx,
        {
          orgId: event.organizationId!,
          requestId: payload.requestId,
          template: "service_request_resolved",
          idempotencyKey: `service:${payload.requestId}:resolved:${event.id}`,
        },
        deps.hub,
      );
    },
  };

  const serviceBreached: EventHandler<"service_request.sla_breached"> = {
    name: "service.breached",
    eventType: "service_request.sla_breached",
    async handle({ tx, event, payload }) {
      const orgId = event.organizationId!;
      const r = await tx.serviceRequest.findUnique({ where: { id: payload.requestId } });
      if (!r) return;
      const people = new Set(
        (await membersWith(tx, orgId, MANAGER_PERMISSION)).map((p) => p.userId),
      );
      if (r.assigneeUserId) people.add(r.assigneeUserId);
      await sendSupportNotice(tx, {
        orgId,
        userIds: [...people],
        text: "service_breached",
        key: `service:${r.id}:breached`,
        link: `/service/${r.id}`,
        vars: () => ({ reference: r.reference, subject: r.subject }),
      });
    },
  };

  const complaint: EventHandler<"complaint.flagged"> = {
    name: "service.complaint",
    eventType: "complaint.flagged",
    async handle({ tx, event, payload }) {
      const orgId = event.organizationId!;
      const r = await tx.serviceRequest.findUnique({ where: { id: payload.requestId } });
      if (!r) return;
      await sendSupportNotice(tx, {
        orgId,
        userIds: (await membersWith(tx, orgId, MANAGER_PERMISSION)).map((p) => p.userId),
        text: "complaint_flagged",
        key: `complaint:${event.id}`,
        link: `/service/${r.id}`,
        vars: () => ({ reference: r.reference, terms: payload.terms.join(", ") }),
      });
    },
  };

  const snagFixed: EventHandler<"snag.fixed"> = {
    name: "service.snag-fixed",
    eventType: "snag.fixed",
    async handle({ tx, event, payload }) {
      const s = await tx.snag.findUnique({ where: { id: payload.snagId } });
      if (!s) return;
      await sendBuyerUpdate(
        tx,
        {
          orgId: event.organizationId!,
          requestId: payload.requestId,
          template: "snag_fixed",
          vars: { snag: `${s.room}: ${s.description}`.slice(0, 200) },
          idempotencyKey: `snag:${s.id}:fixed:${event.id}`,
        },
        deps.hub,
      );
    },
  };

  return [
    created,
    replied,
    status,
    breached,
    alertOpened,
    serviceCreated,
    serviceUpdated,
    serviceResolved,
    serviceBreached,
    complaint,
    snagFixed,
  ] as EventHandler[];
}

/** Ticket warnings, breaches and auto-close; service request breaches. */
export async function runSupportClock(deps: SupportWorkerDeps, now = new Date()) {
  const settings = await deps.db.prisma.platformSupportSettings.findUniqueOrThrow({
    where: { id: 1 },
  });
  const closeBefore = new Date(now.getTime() - settings.autoCloseDays * 86_400_000);
  const tickets = await deps.db.prisma.$queryRaw<Array<{ organization_id: string; id: string }>>`
    SELECT organization_id, id FROM support_tickets_due(${now}, ${closeBefore}, 500)`;
  let done = 0;
  for (const t of tickets) {
    try {
      if (
        await deps.db.withOrg(t.organization_id, (tx) =>
          runTicketClock(tx, { ticketId: t.id, now }),
        )
      )
        done++;
    } catch (err) {
      deps.logger.error({ err, ticketId: t.id }, "ticket clock failed");
    }
  }
  const requests = await deps.db.prisma.$queryRaw<Array<{ organization_id: string; id: string }>>`
    SELECT organization_id, id FROM service_requests_due(${now}, 500)`;
  for (const r of requests) {
    try {
      if (
        await deps.db.withOrg(r.organization_id, (tx) =>
          markServiceBreach(tx, r.organization_id, r.id, now),
        )
      )
        done++;
    } catch (err) {
      deps.logger.error({ err, requestId: r.id }, "service clock failed");
    }
  }
  return done;
}

/**
 * Health alerts for every active company: one open alert per problem, closed when it is fixed.
 * When the same kind opens for many companies at once, platform support gets one email.
 */
export async function runSupportHealth(deps: SupportWorkerDeps, now = new Date()) {
  const orgs = await deps.db.prisma.$queryRaw<Array<{ organization_id: string }>>`
    SELECT organization_id FROM support_active_organizations(100000)`;
  const openKinds = new Map<string, number>();
  let opened = 0;
  let resolved = 0;
  for (const o of orgs) {
    try {
      const r = await deps.db.withOrg(o.organization_id, async (tx) => {
        const signals = await collectSignals(tx, o.organization_id, now);
        for (const s of signals) openKinds.set(s.kind, (openKinds.get(s.kind) ?? 0) + 1);
        return reconcileAlerts(tx, o.organization_id, signals, now);
      });
      opened += r.opened;
      resolved += r.resolved;
    } catch (err) {
      deps.logger.error({ err, organizationId: o.organization_id }, "health check failed");
    }
  }
  const wide = [...openKinds].filter(([, n]) => n >= MANY_COMPANIES_THRESHOLD);
  if (wide.length) {
    const settings = await deps.db.prisma.platformSupportSettings.findUniqueOrThrow({
      where: { id: 1 },
    });
    const hour = now.toISOString().slice(0, 13);
    const key = `${hour}:${wide.map(([k]) => k).join(",")}`;
    if (settings.supportEmail && lastWideKey !== key) {
      lastWideKey = key;
      const lines = wide.map(
        ([k, n]) => `${ALERT_TITLES[k as AlertKind]?.en ?? k}: ${n} companies`,
      );
      await deps.platform.send({
        to: settings.supportEmail,
        subject: `Many companies affected: ${wide.map(([k]) => k).join(", ")}`,
        text: `${lines.join("\n")}\n\nConsider an incident banner in the staff console.`,
        html: `<p>${lines.join("<br>")}</p><p>Consider an incident banner in the staff console.</p>`,
        template: "support_many_companies",
      });
    }
    deps.logger.warn({ kinds: wide }, "alert affects many companies");
  }
  return { companies: orgs.length, opened, resolved };
}
let lastWideKey = "";

/** Scans waiting ticket attachments (stored encrypted). A scanner outage leaves them waiting. */
export async function runAttachmentScan(deps: SupportWorkerDeps) {
  const waiting = await deps.db.prisma.$queryRaw<Array<{ organization_id: string; id: string }>>`
    SELECT organization_id, id FROM support_attachments_pending(20)`;
  let scanned = 0;
  for (const w of waiting) {
    const a = await deps.db.withOrg(w.organization_id, (tx) =>
      tx.supportAttachment.findUnique({ where: { id: w.id } }),
    );
    if (!a?.storageKey) continue;
    try {
      const sealed = await deps.store.get(a.storageKey);
      const bytes = await deps.db.withOrg(w.organization_id, (tx) =>
        deps.encryption.decryptBytes(tx, w.organization_id, sealed),
      );
      const result = await deps.scanner.scan(bytes);
      if (!result.clean) await deps.store.remove(a.storageKey);
      await deps.db.withOrg(w.organization_id, (tx) =>
        tx.supportAttachment.update({
          where: { id: a.id },
          data: result.clean ? { status: "CLEAN" } : { status: "INFECTED", storageKey: null },
        }),
      );
      scanned++;
    } catch (err) {
      if (err instanceof ScannerUnavailable) break; // Fail closed: try again later.
      deps.logger.error({ err, attachmentId: a.id }, "attachment scan failed");
    }
  }
  return scanned;
}

/** Yesterday's dashboard numbers for every active company (safe to run again). */
export async function runNightlyStats(deps: SupportWorkerDeps, now = new Date()) {
  const yesterday = addDays(todayIn("Asia/Kolkata", now), -1);
  const orgs = await deps.db.prisma.$queryRaw<Array<{ organization_id: string }>>`
    SELECT organization_id FROM support_active_organizations(100000)`;
  let rows = 0;
  for (const o of orgs) {
    try {
      rows += await deps.db.withOrg(o.organization_id, (tx) =>
        buildDailyStats(tx, o.organization_id, yesterday),
      );
    } catch (err) {
      deps.logger.error({ err, organizationId: o.organization_id }, "dashboard stats failed");
    }
  }
  return rows;
}

/**
 * The Monday email: last week's numbers, each person's own view (read in their own context so
 * record scope applies). People turn it off in their profile (memberships.weekly_report).
 */
export async function runWeeklyReports(deps: SupportWorkerDeps, now = new Date()) {
  const today = todayIn("Asia/Kolkata", now);
  const from = addDays(today, -7);
  const to = addDays(today, -1);
  const week = isoWeekLabel(new Date(now.getTime() - 3 * 86_400_000));
  const orgs = await deps.db.prisma.$queryRaw<Array<{ organization_id: string }>>`
    SELECT organization_id FROM support_active_organizations(100000)`;
  let sent = 0;
  for (const o of orgs) {
    const orgId = o.organization_id;
    try {
      const people = await deps.db.prisma.$queryRaw<Array<{ user_id: string }>>`
        SELECT user_id FROM weekly_report_recipients(${orgId}::uuid)`;
      for (const p of people) {
        const totals = await deps.db.withMember({ orgId, userId: p.user_id }, async (tx) => {
          const all: Record<string, bigint> = {};
          for (const board of ["sales", "advisor", "service"] as const) {
            Object.assign(all, (await boardTotals(tx, { board, from, to, today })).totals);
          }
          return all;
        });
        await deps.db.withOrg(orgId, async (tx) => {
          const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
          const n = await sendSupportNotice(tx, {
            orgId,
            userIds: [p.user_id],
            text: "weekly_report",
            key: `weekly:${week}`,
            link: "/reports",
            vars: (locale) => ({
              company: org.name,
              week,
              summary: weeklySummaryLines(totals, locale).join("\n"),
            }),
          });
          sent += n;
        });
      }
      await deps.db.withOrg(orgId, (tx) =>
        emitEvent(tx, {
          type: "weekly_report.sent",
          organizationId: orgId,
          payload: { week, recipients: people.length },
          actor: { type: "SYSTEM" },
          idempotencyKey: `weekly_report:${orgId}:${week}`,
        }),
      );
    } catch (err) {
      deps.logger.error({ err, organizationId: orgId }, "weekly report failed");
    }
  }
  return sent;
}
