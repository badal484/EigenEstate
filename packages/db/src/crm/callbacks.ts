import type { TenantTx } from "../client.ts";
import { notifyUser } from "../notify/in-app.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { pickAssignee } from "./assignment.ts";

/**
 * Timed callbacks (ADR 0078): the buyer says when they are free and a person from the team
 * calls them then. One open callback per contact: a new time moves it instead of adding one.
 */

const IST_OFFSET_MS = 330 * 60_000;
/** The team calls buyers only inside the calling window, 09:00 to 21:00 India time. */
export const CALLBACK_FIRST_MINUTE = 9 * 60;
export const CALLBACK_LAST_MINUTE = 21 * 60;
/** A callback needs at least this much notice, so the person can see it in time. */
export const CALLBACK_MIN_NOTICE_MS = 10 * 60_000;
/** And at most this far ahead. */
export const CALLBACK_MAX_AHEAD_MS = 14 * 86_400_000;
export const CALLBACK_TITLE_PREFIX = "Call back";

export type CallbackProblem = "INVALID_TIME" | "TOO_SOON" | "TOO_FAR" | "OUTSIDE_HOURS";

/** Why a callback time cannot be used, or null when it can. */
export function callbackTimeProblem(at: Date, now: Date): CallbackProblem | null {
  if (Number.isNaN(at.getTime())) return "INVALID_TIME";
  if (at.getTime() < now.getTime() + CALLBACK_MIN_NOTICE_MS) return "TOO_SOON";
  if (at.getTime() > now.getTime() + CALLBACK_MAX_AHEAD_MS) return "TOO_FAR";
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (minute < CALLBACK_FIRST_MINUTE || minute > CALLBACK_LAST_MINUTE) return "OUTSIDE_HOURS";
  return null;
}

/** "Thu 10 Dec, 4:30 pm" in India time. */
export function callbackTimeLabel(at: Date): string {
  const p = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(at);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("weekday")} ${g("day")} ${g("month")}, ${g("hour")}:${g("minute")} ${g("dayPeriod").toLowerCase()}`;
}

async function activeMember(tx: TenantTx, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const m = await tx.membership.findFirst({ where: { userId, status: "ACTIVE" } });
  return m ? userId : null;
}

/** Who follows a buyer up: their owner, else the assignment rules' pick, else the first
 * owner or admin. */
async function followUpOwner(
  tx: TenantTx,
  contact: { ownerUserId: string | null; preferredLocale: string | null },
): Promise<string | null> {
  let owner = await activeMember(tx, contact.ownerUserId);
  owner ??= await pickAssignee(tx, { locale: contact.preferredLocale });
  owner ??=
    (
      await tx.membership.findFirst({
        where: { status: "ACTIVE", role: { in: ["OWNER", "ADMIN"] } },
        orderBy: { createdAt: "asc" },
      })
    )?.userId ?? null;
  return owner;
}

export interface ScheduleCallbackInput {
  contactId: string;
  at: Date;
  /** One line for the person who calls: what the buyer wants (the handoff note). */
  summary: string;
  /** The buyer's own words for the time, kept so the person can check it. */
  callerWords?: string | null;
  /** Where the person can read the conversation, e.g. /voice/calls/<id>. */
  link?: string | null;
}

export type ScheduleCallbackResult =
  | {
      ok: true;
      taskId: string;
      at: Date;
      label: string;
      ownerUserId: string;
      ownerName: string | null;
      moved: boolean;
    }
  | { ok: false; problem: CallbackProblem | "NO_TEAM_MEMBER" };

/**
 * Books (or moves) the contact's callback: a HIGH task at the exact time for the contact's
 * owner, or, if they have none, the person the company's assignment rules pick. The person
 * is told now, reminded 10 minutes before, and owners/admins are told if it is missed.
 */
export async function scheduleCallback(
  tx: TenantTx,
  orgId: string,
  input: ScheduleCallbackInput,
  actor: EventActor,
  now: Date = new Date(),
): Promise<ScheduleCallbackResult> {
  const problem = callbackTimeProblem(input.at, now);
  if (problem) return { ok: false, problem };
  const contact = await tx.contact.findUniqueOrThrow({ where: { id: input.contactId } });
  let owner = await followUpOwner(tx, contact);
  if (!owner) return { ok: false, problem: "NO_TEAM_MEMBER" };

  const label = callbackTimeLabel(input.at);
  const title = `${CALLBACK_TITLE_PREFIX} ${contact.name} at ${label}`.slice(0, 200);
  const dueDate = new Date(
    `${new Date(input.at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)}T00:00:00Z`,
  );
  const existing = await tx.crmTask.findFirst({
    where: {
      contactId: contact.id,
      status: "OPEN",
      dueAt: { not: null },
      title: { startsWith: CALLBACK_TITLE_PREFIX },
    },
    orderBy: { createdAt: "desc" },
  });
  let taskId: string;
  if (existing) {
    await tx.crmTask.update({
      where: { id: existing.id },
      data: {
        title,
        dueAt: input.at,
        dueDate,
        priority: "HIGH",
        reminderSentAt: null,
        missedAlertSentAt: null,
      },
    });
    taskId = existing.id;
    owner = existing.ownerUserId;
  } else {
    const task = await tx.crmTask.create({
      data: {
        organizationId: orgId,
        title,
        contactId: contact.id,
        ownerUserId: owner,
        dueDate,
        dueAt: input.at,
        priority: "HIGH",
      },
    });
    taskId = task.id;
    await emitEvent(tx, {
      type: "task.created",
      organizationId: orgId,
      payload: { taskId },
      actor,
      entity: { type: "task", id: taskId },
    });
  }
  const user = await tx.user.findUnique({ where: { id: owner } });
  const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
  const words = input.callerWords?.trim()
    ? `\nThey said: "${input.callerWords.trim().slice(0, 120)}"`
    : "";
  await notifyUser(tx, {
    organizationId: orgId,
    userId: owner,
    kind: "TASK_DUE",
    title: user?.locale === "hi" ? `कॉल बैक: ${contact.name}, ${label}` : title,
    body: `${input.summary.slice(0, 600)}${words}`,
    link: input.link ?? `/crm/contacts/${contact.id}`,
    dedupeKey: `callback:${taskId}:${input.at.toISOString()}`,
    locale: user?.locale ?? "en",
    companyName: org.name,
  });
  return {
    ok: true,
    taskId,
    at: input.at,
    label,
    ownerUserId: owner,
    ownerName: user?.name ?? null,
    moved: Boolean(existing),
  };
}

/**
 * The worker's minute tick: a reminder to the person 10 minutes before a callback, and an
 * alert to the company's owners and admins when it is still open 30 minutes after. Each task
 * gets each alert once per time (the mark and the alert are one transaction).
 */
export async function sendCallbackAlert(
  tx: TenantTx,
  orgId: string,
  taskId: string,
  kind: "REMIND" | "MISSED",
): Promise<boolean> {
  const field = kind === "REMIND" ? "reminderSentAt" : "missedAlertSentAt";
  const marked = await tx.crmTask.updateMany({
    where: { id: taskId, status: "OPEN", dueAt: { not: null }, [field]: null },
    data: { [field]: new Date() },
  });
  if (marked.count !== 1) return false;
  const task = await tx.crmTask.findUniqueOrThrow({ where: { id: taskId } });
  const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
  const link = task.contactId ? `/crm/contacts/${task.contactId}` : "/crm/tasks";
  const due = task.dueAt!.toISOString();
  if (kind === "REMIND") {
    const user = await tx.user.findUnique({ where: { id: task.ownerUserId } });
    await notifyUser(tx, {
      organizationId: orgId,
      userId: task.ownerUserId,
      kind: "TASK_DUE",
      title: user?.locale === "hi" ? `जल्द कॉल करें: ${task.title}` : `Soon: ${task.title}`,
      body: "The buyer chose this time. Please call on time.",
      link,
      dedupeKey: `callback-remind:${task.id}:${due}`,
      locale: user?.locale ?? "en",
      companyName: org.name,
    });
    return true;
  }
  const owner = await tx.user.findUnique({ where: { id: task.ownerUserId } });
  const managers = await tx.membership.findMany({
    where: { status: "ACTIVE", role: { in: ["OWNER", "ADMIN"] } },
    select: { userId: true },
  });
  const people = new Set([task.ownerUserId, ...managers.map((m) => m.userId)]);
  for (const userId of people) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    await notifyUser(tx, {
      organizationId: orgId,
      userId,
      kind: "SYSTEM_ALERT",
      title: user?.locale === "hi" ? `छूटा कॉल बैक: ${task.title}` : `Missed callback: ${task.title}`,
      body: `Still open 30 minutes after the time the buyer chose (assigned to ${owner?.name ?? "a team member"}).`,
      link,
      dedupeKey: `callback-missed:${task.id}:${due}`,
      locale: user?.locale ?? "en",
      companyName: org.name,
    });
  }
  return true;
}

export const OPTIONS_TITLE_PREFIX = "Send options on WhatsApp:";

export type RequestOptionsResult =
  | { ok: true; taskId: string; ownerUserId: string; created: boolean }
  | { ok: false; problem: "NO_TEAM_MEMBER" };

/**
 * The buyer asked on a call for options on WhatsApp (owner, 16 Dec, from a sales call where
 * "just exploring" became "send me options"): a HIGH task due today for the person who follows
 * them up, with what they want. The person sends the options through the notification hub
 * (canContact applies); nothing is sent from here. One open task per contact: asking again
 * keeps it.
 */
export async function requestWhatsAppOptions(
  tx: TenantTx,
  orgId: string,
  input: { contactId: string; summary: string; callerWords?: string | null; link?: string | null },
  actor: EventActor,
  now: Date = new Date(),
): Promise<RequestOptionsResult> {
  const contact = await tx.contact.findUniqueOrThrow({ where: { id: input.contactId } });
  const existing = await tx.crmTask.findFirst({
    where: { contactId: contact.id, status: "OPEN", title: { startsWith: OPTIONS_TITLE_PREFIX } },
  });
  if (existing) {
    return { ok: true, taskId: existing.id, ownerUserId: existing.ownerUserId, created: false };
  }
  const owner = await followUpOwner(tx, contact);
  if (!owner) return { ok: false, problem: "NO_TEAM_MEMBER" };
  const title = `${OPTIONS_TITLE_PREFIX} ${contact.name}`.slice(0, 200);
  const dueDate = new Date(
    `${new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)}T00:00:00Z`,
  );
  const task = await tx.crmTask.create({
    data: {
      organizationId: orgId,
      title,
      contactId: contact.id,
      ownerUserId: owner,
      dueDate,
      priority: "HIGH",
    },
  });
  await emitEvent(tx, {
    type: "task.created",
    organizationId: orgId,
    payload: { taskId: task.id },
    actor,
    entity: { type: "task", id: task.id },
  });
  const user = await tx.user.findUnique({ where: { id: owner } });
  const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
  const words = input.callerWords?.trim()
    ? `\nThey said: "${input.callerWords.trim().slice(0, 120)}"`
    : "";
  await notifyUser(tx, {
    organizationId: orgId,
    userId: owner,
    kind: "TASK_DUE",
    title: user?.locale === "hi" ? `WhatsApp पर options भेजें: ${contact.name}` : title,
    body: `${input.summary.slice(0, 600)}${words}`,
    link: input.link ?? `/crm/contacts/${contact.id}`,
    dedupeKey: `options:${task.id}`,
    locale: user?.locale ?? "en",
    companyName: org.name,
  });
  return { ok: true, taskId: task.id, ownerUserId: owner, created: true };
}
