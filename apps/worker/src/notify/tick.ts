import {
  companyNow,
  hubSettings,
  isSealed,
  purgeExpiredContent,
  sendNotification,
} from "@eigen/db";
import {
  calendarDateToDb,
  DEFAULT_DIGEST_MINUTE,
  emailFromText,
  formatDateTime,
  isSupportedLocale,
  type Locale,
  localClock,
  todayIn,
} from "@eigen/shared";
import { mapMetaTemplateStatus } from "./adapters/index.ts";
import { deliverInline, deliverMessage } from "./deliver.ts";
import type { NotifyHandlerDeps } from "../handlers/notify.ts";
import { notifyTeamMember } from "../handlers/notify.ts";
import { teamText } from "./texts.ts";

export interface TickState {
  lastTasks: number;
  lastSync: number;
  lastRetention: number;
}
export const newTickState = (): TickState => ({ lastTasks: 0, lastSync: 0, lastRetention: 0 });

const TASKS_EVERY_MS = 10 * 60_000;
const SYNC_EVERY_MS = 60 * 60_000;
const RETENTION_EVERY_MS = 60 * 60_000;

/**
 * Runs every NOTIFY_POLL_INTERVAL_MS: sends scheduled messages and retries that are due, and
 * (less often) deletes expired message text, sends daily summaries, announces tasks due today
 * and syncs WhatsApp template statuses and number health. Every part is safe to run twice.
 */
export async function runNotifyTick(
  deps: NotifyHandlerDeps,
  state: TickState = newTickState(),
  options: { force?: boolean } = {},
) {
  const result = { delivered: 0, purged: 0, digests: 0, tasks: 0, synced: 0 };
  const now = Date.now();
  const due = await deps.db.prisma.$queryRaw<
    Array<{ organization_id: string; message_id: string }>
  >`
    SELECT * FROM notify_due_messages(${200}::int)`;
  for (const d of due) {
    try {
      const outcome = await deliverMessage(deps, d.organization_id, d.message_id);
      if (outcome === "sent") result.delivered++;
    } catch (err) {
      deps.logger.error({ err, messageId: d.message_id }, "scheduled delivery failed");
    }
  }

  if (options.force || now - state.lastRetention >= RETENTION_EVERY_MS) {
    state.lastRetention = now;
    const rows = await deps.db.prisma.$queryRaw<Array<{ organization_id: string }>>`
      SELECT DISTINCT organization_id FROM notify_retention_due(${5000}::int)`;
    for (const r of rows) {
      const purged = await deps.db.withOrg(r.organization_id, async (tx) =>
        purgeExpiredContent(tx, r.organization_id, companyNow(await hubSettings(tx))),
      );
      result.purged += purged.messages;
    }
  }

  result.digests = await sendDigests(deps);

  if (options.force || now - state.lastTasks >= TASKS_EVERY_MS) {
    state.lastTasks = now;
    result.tasks = await announceTasksDue(deps);
  }
  if (options.force || now - state.lastSync >= SYNC_EVERY_MS) {
    state.lastSync = now;
    result.synced = await syncWhatsapp(deps);
  }
  return result;
}

/** One summary email per person per day, at the India time they chose (default 18:00). */
async function sendDigests(deps: NotifyHandlerDeps): Promise<number> {
  const candidates = await deps.db.prisma.$queryRaw<
    Array<{ organization_id: string; user_id: string }>
  >`
    SELECT * FROM notify_digest_candidates(${500}::int)`;
  let sent = 0;
  for (const c of candidates) {
    await deps.db.withOrg(c.organization_id, async (tx) => {
      const now = companyNow(await hubSettings(tx));
      const setting = await tx.notificationDigestSetting.findFirst({
        where: { userId: c.user_id },
      });
      const minute = setting?.digestMinute ?? DEFAULT_DIGEST_MINUTE;
      const today = todayIn("Asia/Kolkata", now);
      if (localClock(now, "Asia/Kolkata").minute < minute) return;
      if (setting?.lastSentOn && setting.lastSentOn.toISOString().slice(0, 10) === today) return;
      const items = await tx.inAppNotification.findMany({
        where: { userId: c.user_id, digestPending: true },
        orderBy: { createdAt: "asc" },
        take: 100,
      });
      if (!items.length) return;
      const [user, org] = await Promise.all([
        tx.user.findUnique({ where: { id: c.user_id } }),
        tx.organization.findUnique({ where: { id: c.organization_id } }),
      ]);
      if (!user) return;
      const locale: Locale = isSupportedLocale(user.locale) ? user.locale : "en";
      const lines = items.map(
        (n) =>
          `• ${formatDateTime(n.createdAt, { locale })}: ${n.title}${n.body ? ` (${n.body.slice(0, 120)})` : ""}`,
      );
      const built = emailFromText({
        subject: teamText(locale, "digestSubject", { count: String(items.length) }),
        text: [
          teamText(locale, "digestIntro"),
          lines.join("\n"),
          `${teamText(locale, "digestOpen")}: ${deps.appBaseUrl}/notifications`,
        ].join("\n\n"),
        locale,
        companyName: org?.name ?? "Eigen Estate",
      });
      const result = await sendNotification(tx, {
        organizationId: c.organization_id,
        recipient: { type: "USER", userId: c.user_id },
        purpose: "SERVICE",
        content: { locale, ...built },
        contentKey: "daily_summary",
        idempotencyKey: `digest:${c.user_id}:${today}`,
      });
      await deliverInline(deps, tx, result, "daily_summary");
      await tx.inAppNotification.updateMany({
        where: { id: { in: items.map((i) => i.id) } },
        data: { digestPending: false },
      });
      await tx.notificationDigestSetting.upsert({
        where: { organizationId_userId: { organizationId: c.organization_id, userId: c.user_id } },
        create: {
          organizationId: c.organization_id,
          userId: c.user_id,
          digestMinute: minute,
          lastSentOn: calendarDateToDb(today),
        },
        update: { lastSentOn: calendarDateToDb(today) },
      });
      sent++;
    });
  }
  return sent;
}

/** "Task due today" for each open task's owner (once per task and day). */
async function announceTasksDue(deps: NotifyHandlerDeps): Promise<number> {
  const today = todayIn("Asia/Kolkata");
  const rows = await deps.db.prisma.$queryRaw<Array<{ organization_id: string; task_id: string }>>`
    SELECT * FROM notify_tasks_due(${today}::date, ${1000}::int)`;
  let count = 0;
  for (const r of rows) {
    await deps.db.withOrg(r.organization_id, async (tx) => {
      const task = await tx.crmTask.findUnique({ where: { id: r.task_id } });
      if (!task || task.status !== "OPEN") return;
      const n = await notifyTeamMember(deps, tx, {
        organizationId: r.organization_id,
        userId: task.ownerUserId,
        kind: "TASK_DUE",
        title: (l) => teamText(l, "taskDueTitle", { title: task.title }),
        body: (l) => teamText(l, "taskDueBody"),
        link: "/crm/tasks",
        dedupeKey: `task-due:${task.id}:${today}`,
      });
      if (n) count++;
    });
  }
  return count;
}

/** WhatsApp template statuses and number quality from Meta (hourly; webhooks are faster). */
async function syncWhatsapp(deps: NotifyHandlerDeps): Promise<number> {
  const rows = await deps.db.prisma.$queryRaw<
    Array<{ organization_id: string; connection_id: string }>
  >`
    SELECT * FROM notify_active_connections('META'::"ConnectionProvider")`;
  let synced = 0;
  for (const r of rows) {
    try {
      await deps.db.withOrg(r.organization_id, async (tx) => {
        const connection = await tx.channelConnection.findUniqueOrThrow({
          where: { id: r.connection_id },
        });
        const secrets: Record<string, string> = {};
        for (const [k, v] of Object.entries(
          (connection.encryptedSecrets ?? {}) as Record<string, string>,
        )) {
          if (isSealed(v)) secrets[k] = await deps.encryption.decrypt(tx, r.organization_id, v);
        }
        const adapter = deps.adapters(connection, secrets);
        if (adapter.numberHealth) {
          const health = await adapter.numberHealth();
          await tx.channelConnection.update({
            where: { id: connection.id },
            data: {
              qualityRating: health.qualityRating,
              healthCheckedAt: new Date(),
              settings: {
                ...((connection.settings ?? {}) as object),
                messagingLimit: health.messagingLimit,
              },
            },
          });
        }
        if (adapter.templateStatuses) {
          for (const t of await adapter.templateStatuses()) {
            const status = mapMetaTemplateStatus(t.status);
            await tx.templateVersion.updateMany({
              where: {
                channel: "WHATSAPP",
                waTemplateName: t.name,
                locale: t.language,
                status: { in: ["SUBMITTED", "APPROVED", "PAUSED"], not: status },
              },
              data: { status, rejectionReason: t.reason, waTemplateId: t.id || undefined },
            });
          }
        }
      });
      synced++;
    } catch (err) {
      deps.logger.warn({ err, connectionId: r.connection_id }, "WhatsApp sync failed");
    }
  }
  return synced;
}
