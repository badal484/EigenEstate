import {
  addDays,
  addDaysTo,
  allSteps,
  calendarDateToDb,
  type JourneyExit,
  type JourneyStep,
  journeyStepSchema,
  type JourneyTrigger,
  nextAllowedTime,
  nextStep,
  STARTER_JOURNEYS,
  todayIn,
  VOICE_GOAL_PURPOSE,
  type VoiceGoal,
} from "@eigen/shared";
import type { Journey, JourneyEnrollment, Prisma } from "@prisma/client";
import { z } from "zod";
import type { Db, TenantTx } from "../client.ts";
import { pickAssignee } from "../crm/assignment.ts";
import { canContact } from "../crm/consent.ts";
import { changeRequirement } from "../crm/requirements.ts";
import { notifyUser } from "../notify/in-app.ts";
import { installStarterTemplates } from "../notify/templates.ts";
import { type HubOptions, sendNotification } from "../notify/send.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { callResultOf, pickCallerNumber } from "./engine.ts";
import { companyWindow, outboundGate, outboundSettings } from "./gate.ts";

export const JOURNEY_ACTOR: EventActor = { type: "SYSTEM", label: "journeys" };
/** Steps run in one go before the enrollment yields (a wait always yields). */
const MAX_STEPS_PER_RUN = 15;

const stepsSchema = z.array(journeyStepSchema);

/** What started an enrollment: ids only (never personal data). */
export interface JourneyContext {
  enquiryId?: string;
  dealId?: string;
  stageId?: string;
  siteVisitId?: string;
  bookingId?: string;
  /** The buyer instalment deadline a payment reminder is about (Prompt 8). */
  deadlineId?: string;
  scheduleIndex?: number;
  dueDate?: string;
  /** Result of the last AI call step. */
  lastCall?: string;
  /** Template values for payment reminders (filled when enrolling). */
  values?: Record<string, string>;
}

// ------------------------------------------------------------------ versions

/** Saves the steps as a new version and makes it current (running enrollments stay on theirs). */
export async function createJourneyVersion(
  tx: TenantTx,
  journey: Pick<Journey, "id" | "organizationId">,
  steps: JourneyStep[],
  exitRules: readonly JourneyExit[],
  userId: string | null,
  actor: EventActor,
) {
  const parsed = stepsSchema.parse(steps);
  const ids = allSteps(parsed).map((s) => s.id);
  if (new Set(ids).size !== ids.length) throw new Error("DUPLICATE_STEP_ID");
  const last = await tx.journeyVersion.findFirst({
    where: { journeyId: journey.id },
    orderBy: { version: "desc" },
  });
  const version = await tx.journeyVersion.create({
    data: {
      organizationId: journey.organizationId,
      journeyId: journey.id,
      version: (last?.version ?? 0) + 1,
      steps: parsed as unknown as Prisma.InputJsonValue,
      exitRules: [...exitRules],
      createdByUserId: userId,
    },
  });
  await tx.journey.update({ where: { id: journey.id }, data: { currentVersionId: version.id } });
  await emitEvent(tx, {
    type: "journey.version_created",
    organizationId: journey.organizationId,
    payload: { journeyId: journey.id, versionId: version.id, version: version.version },
    actor,
    entity: { type: "journey", id: journey.id },
  });
  return version;
}

/**
 * An admin moves the contacts inside a journey to its current version: each continues at the
 * step with the same id, or at the start of the new version if that step no longer exists.
 */
export async function moveEnrollmentsToCurrent(
  tx: TenantTx,
  journeyId: string,
  actor: EventActor,
): Promise<number> {
  const journey = await tx.journey.findUniqueOrThrow({ where: { id: journeyId } });
  if (!journey.currentVersionId) return 0;
  const version = await tx.journeyVersion.findUniqueOrThrow({
    where: { id: journey.currentVersionId },
  });
  const steps = stepsSchema.parse(version.steps);
  const ids = new Set(allSteps(steps).map((s) => s.id));
  const active = await tx.journeyEnrollment.findMany({
    where: { journeyId, status: "ACTIVE", versionId: { not: version.id } },
  });
  for (const e of active) {
    await tx.journeyEnrollment.update({
      where: { id: e.id },
      data: {
        versionId: version.id,
        stepId: e.stepId && ids.has(e.stepId) ? e.stepId : (steps[0]?.id ?? null),
      },
    });
  }
  await emitEvent(tx, {
    type: "journey.enrollments_moved",
    organizationId: journey.organizationId,
    payload: { journeyId, toVersionId: version.id, count: active.length },
    actor,
    entity: { type: "journey", id: journeyId },
  });
  return active.length;
}

// ------------------------------------------------------------------ entering

export type EnterResult = "ENROLLED" | "ALREADY" | "OFF" | "LIMIT" | "OPTED_OUT" | "NO_STEPS";

/**
 * A contact enters a journey (once per trigger key). The company's limit of journeys per
 * contact applies: a higher-priority journey replaces the lowest one; otherwise it is skipped.
 */
export async function enterJourney(
  tx: TenantTx,
  journey: Journey,
  input: { contactId: string; triggerKey: string; context: JourneyContext; now: Date },
): Promise<EnterResult> {
  if (journey.status !== "ON") return "OFF";
  if (!journey.currentVersionId) return "NO_STEPS";
  const version = await tx.journeyVersion.findUniqueOrThrow({
    where: { id: journey.currentVersionId },
  });
  const steps = stepsSchema.parse(version.steps);
  if (!steps.length) return "NO_STEPS";
  const exists = await tx.journeyEnrollment.findFirst({
    where: { journeyId: journey.id, triggerKey: input.triggerKey },
    select: { id: true },
  });
  if (exists) return "ALREADY";
  const contact = await tx.contact.findUnique({
    where: { id: input.contactId },
    select: { optedOutAll: true, mergedIntoId: true },
  });
  if (!contact || contact.mergedIntoId) return "OPTED_OUT";
  if (contact.optedOutAll && journey.purpose === "MARKETING") return "OPTED_OUT";

  const settings = await outboundSettings(tx, journey.organizationId);
  const active = await tx.journeyEnrollment.findMany({
    where: { contactId: input.contactId, status: "ACTIVE" },
  });
  if (active.length >= settings.maxJourneysPerContact) {
    const journeys = await tx.journey.findMany({
      where: { id: { in: active.map((a) => a.journeyId) } },
      select: { id: true, priority: true },
    });
    const prio = new Map(journeys.map((j) => [j.id, j.priority]));
    const lowest = [...active].sort(
      (a, b) => (prio.get(a.journeyId) ?? 0) - (prio.get(b.journeyId) ?? 0),
    )[0]!;
    if ((prio.get(lowest.journeyId) ?? 0) >= journey.priority) return "LIMIT";
    await exitEnrollment(tx, lowest, "REPLACED_BY_PRIORITY", input.now);
  }
  const created = await tx.journeyEnrollment.createMany({
    data: [
      {
        organizationId: journey.organizationId,
        journeyId: journey.id,
        versionId: version.id,
        contactId: input.contactId,
        stepId: steps[0]!.id,
        nextRunAt: input.now,
        context: input.context as Prisma.InputJsonValue,
        triggerKey: input.triggerKey,
        enteredAt: input.now,
      },
    ],
    skipDuplicates: true,
  });
  if (!created.count) return "ALREADY";
  const e = await tx.journeyEnrollment.findFirstOrThrow({
    where: { journeyId: journey.id, triggerKey: input.triggerKey },
  });
  await emitEvent(tx, {
    type: "journey.enrolled",
    organizationId: journey.organizationId,
    payload: { journeyId: journey.id, enrollmentId: e.id, contactId: input.contactId },
    actor: JOURNEY_ACTOR,
    entity: { type: "journey", id: journey.id },
  });
  return "ENROLLED";
}

/** Every journey that is on for a trigger; each contact enters once per trigger key. */
export async function triggerJourneys(
  tx: TenantTx,
  trigger: JourneyTrigger,
  input: {
    contactIds: string[];
    triggerKey: string;
    context: JourneyContext;
    now: Date;
    match?: (journey: Journey) => boolean;
  },
): Promise<Record<string, EnterResult>> {
  const journeys = await tx.journey.findMany({
    where: { trigger, status: "ON" },
    orderBy: { priority: "desc" },
  });
  const out: Record<string, EnterResult> = {};
  for (const j of journeys) {
    if (input.match && !input.match(j)) continue;
    for (const contactId of input.contactIds) {
      out[`${j.id}:${contactId}`] = await enterJourney(tx, j, {
        contactId,
        triggerKey: `${input.triggerKey}:${contactId}`,
        context: input.context,
        now: input.now,
      });
    }
  }
  return out;
}

export async function exitEnrollment(
  tx: TenantTx,
  e: Pick<
    JourneyEnrollment,
    "id" | "organizationId" | "journeyId" | "versionId" | "contactId" | "stepId"
  >,
  reason: string,
  now: Date,
): Promise<boolean> {
  const done = await tx.journeyEnrollment.updateMany({
    where: { id: e.id, status: "ACTIVE" },
    data: {
      status: "EXITED",
      exitReason: reason,
      finishedAt: now,
      nextRunAt: null,
      lockedAt: null,
    },
  });
  if (!done.count) return false;
  await tx.journeyStepRun.create({
    data: {
      organizationId: e.organizationId,
      enrollmentId: e.id,
      journeyId: e.journeyId,
      versionId: e.versionId,
      contactId: e.contactId,
      stepId: e.stepId ?? "-",
      outcome: "EXITED",
      detail: reason,
      createdAt: now,
    },
  });
  await emitEvent(tx, {
    type: "journey.exited",
    organizationId: e.organizationId,
    payload: { journeyId: e.journeyId, enrollmentId: e.id, reason },
    actor: JOURNEY_ACTOR,
  });
  return true;
}

// ------------------------------------------------------------------ exits and conditions

/** The first exit rule that applies now (checked before every step), or null. */
export async function exitReasonFor(
  tx: TenantTx,
  e: JourneyEnrollment,
  rules: readonly string[],
): Promise<string | null> {
  const ctx = (e.context ?? {}) as JourneyContext;
  for (const rule of rules as JourneyExit[]) {
    if (rule === "REPLIED" && (await repliedSince(tx, e.contactId, e.enteredAt))) return rule;
    if (rule === "OPTED_OUT") {
      const contact = await tx.contact.findUnique({
        where: { id: e.contactId },
        select: { optedOutAll: true },
      });
      const withdrawn = await tx.consentRecord.count({
        where: { contactId: e.contactId, status: "WITHDRAWN", createdAt: { gte: e.enteredAt } },
      });
      if (contact?.optedOutAll || withdrawn) return rule;
    }
    if (rule === "DEAL_STAGE_CHANGED" && ctx.dealId && ctx.stageId) {
      const deal = await tx.deal.findUnique({
        where: { id: ctx.dealId },
        select: { stageId: true },
      });
      if (!deal || deal.stageId !== ctx.stageId) return rule;
    }
    if (rule === "BOOKING_MADE") {
      const booking = await tx.booking.count({
        where: {
          applicantContactIds: { has: e.contactId },
          status: "ACTIVE",
          createdAt: { gte: e.enteredAt },
        },
      });
      if (booking) return rule;
    }
    if (rule === "PAYMENT_RECORDED" && ctx.deadlineId) {
      // The deadline was paid, waived or cancelled (or the payment closed it).
      const open = await tx.deadline.count({
        where: { id: ctx.deadlineId, status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] } },
      });
      if (!open) return rule;
    }
    if (rule === "DEADLINE_DONE" && ctx.deadlineId) {
      // The buyer's deadline was marked done, waived or cancelled.
      const open = await tx.deadline.count({
        where: { id: ctx.deadlineId, status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] } },
      });
      if (!open) return rule;
    }
    if (rule === "PAYMENT_RECORDED" && ctx.bookingId) {
      const paid = await tx.bookingPayment.count({
        where: {
          bookingId: ctx.bookingId,
          ...(ctx.scheduleIndex !== undefined ? { scheduleIndex: ctx.scheduleIndex } : {}),
          createdAt: { gte: e.enteredAt },
        },
      });
      if (paid) return rule;
    }
  }
  return null;
}

async function repliedSince(tx: TenantTx, contactId: string, since: Date): Promise<boolean> {
  const n = await tx.message.count({
    where: { contactId, direction: "INBOUND", createdAt: { gte: since } },
  });
  return n > 0;
}

async function conditionHolds(
  tx: TenantTx,
  e: JourneyEnrollment,
  step: Extract<JourneyStep, { type: "CONDITION" }>,
  purpose: "MARKETING" | "SERVICE",
  now: Date,
): Promise<boolean> {
  const ctx = (e.context ?? {}) as JourneyContext;
  switch (step.check) {
    case "REPLIED":
      return repliedSince(tx, e.contactId, e.enteredAt);
    case "STAGE_IS":
      return (
        (await tx.deal.count({
          where: { contacts: { some: { contactId: e.contactId } }, stageId: step.value ?? "" },
        })) > 0
      );
    case "CHANNEL_ALLOWED": {
      const channel = (step.value ?? "WHATSAPP") as "WHATSAPP" | "SMS" | "EMAIL" | "CALL";
      return (await canContact(tx, e.contactId, channel, purpose, now)).allowed;
    }
    case "HAS_TAG": {
      const c = await tx.contact.findUnique({ where: { id: e.contactId }, select: { tags: true } });
      return Boolean(step.value && c?.tags.includes(step.value));
    }
    case "REQUIREMENT_FILLED": {
      const enquiry = await tx.enquiry.findFirst({
        where: { contactId: e.contactId },
        orderBy: { createdAt: "desc" },
      });
      const value = ((enquiry?.requirement ?? {}) as Record<string, unknown>)[step.value ?? ""];
      return value !== undefined && value !== null && !(Array.isArray(value) && !value.length);
    }
    case "VISIT_DONE":
      return (
        (await tx.siteVisit.count({
          where: ctx.siteVisitId
            ? { id: ctx.siteVisitId, status: "DONE" }
            : { contactId: e.contactId, status: "DONE", updatedAt: { gte: e.enteredAt } },
        })) > 0
      );
    case "CALL_ANSWERED":
      return ctx.lastCall === "ANSWERED";
  }
}

// ------------------------------------------------------------------ running steps

export interface JourneyDeps {
  hub: HubOptions;
  base?: Date;
}

type StepOutcome =
  | {
      kind: "NEXT";
      outcome: string;
      detail?: string | null;
      branch?: "yes" | "no";
      ctx?: JourneyContext;
    }
  | { kind: "WAIT"; until: Date; waitingFor: string; detail?: string | null };

/**
 * Runs an enrollment from its current step until it waits, exits or finishes. The exit rules
 * are checked before every step. Idempotent: a send step uses a key per enrollment and step,
 * so a retry after a crash never sends twice.
 */
export async function runJourneyEnrollment(
  db: Db,
  orgId: string,
  enrollmentId: string,
  deps: JourneyDeps,
): Promise<string> {
  return db.withOrg(orgId, async (tx) => {
    // Claim it (another worker copy skips it).
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM journey_enrollments WHERE id = ${enrollmentId}::uuid AND status = 'ACTIVE'
         FOR UPDATE SKIP LOCKED`;
    if (!locked.length) return "BUSY";
    let e = await tx.journeyEnrollment.findUniqueOrThrow({ where: { id: enrollmentId } });
    const journey = await tx.journey.findUniqueOrThrow({ where: { id: e.journeyId } });
    const version = await tx.journeyVersion.findUniqueOrThrow({ where: { id: e.versionId } });
    const steps = stepsSchema.parse(version.steps);
    const { now } = await outboundGate(tx, orgId, { window: false, base: deps.base });
    if (journey.status !== "ON") {
      await exitEnrollment(tx, e, "JOURNEY_STOPPED", now);
      return "EXITED";
    }
    for (let i = 0; i < MAX_STEPS_PER_RUN; i++) {
      if (!e.stepId) {
        await tx.journeyEnrollment.update({
          where: { id: e.id },
          data: { status: "COMPLETED", finishedAt: now, nextRunAt: null, lockedAt: null },
        });
        return "COMPLETED";
      }
      const exit = await exitReasonFor(tx, e, version.exitRules);
      if (exit) {
        await exitEnrollment(tx, e, exit, now);
        return "EXITED";
      }
      const step = allSteps(steps).find((s) => s.id === e.stepId);
      if (!step) {
        await exitEnrollment(tx, e, "STEP_REMOVED", now);
        return "EXITED";
      }
      const outcome = await runStep(tx, orgId, journey, e, step, now, deps, steps);
      if (outcome.kind === "WAIT") {
        await tx.journeyEnrollment.update({
          where: { id: e.id },
          data: { nextRunAt: outcome.until, waitingFor: outcome.waitingFor, lockedAt: null },
        });
        if (outcome.detail) await stepRun(tx, e, step.id, "WAITING", outcome.detail, now);
        return "WAITING";
      }
      await stepRun(tx, e, step.id, outcome.outcome, outcome.detail ?? null, now);
      const next = nextStep(steps, step.id, outcome.branch);
      e = await tx.journeyEnrollment.update({
        where: { id: e.id },
        data: {
          stepId: next?.id ?? null,
          waitingFor: null,
          nextRunAt: now,
          ...(outcome.ctx ? { context: outcome.ctx as Prisma.InputJsonValue } : {}),
        },
      });
    }
    return "CONTINUES";
  });
}

async function stepRun(
  tx: TenantTx,
  e: JourneyEnrollment,
  stepId: string,
  outcome: string,
  detail: string | null,
  now: Date,
) {
  await tx.journeyStepRun.create({
    data: {
      organizationId: e.organizationId,
      enrollmentId: e.id,
      journeyId: e.journeyId,
      versionId: e.versionId,
      contactId: e.contactId,
      stepId,
      outcome,
      detail: detail?.slice(0, 200) ?? null,
      createdAt: now,
    },
  });
}

/**
 * Days before the due date a payment or buyer deadline reminder template speaks of ("in 3 days"
 * = 3), else null.
 */
export function dueLeadDays(templateKey: string): number | null {
  if (templateKey === "payment_due_today" || templateKey === "deadline_due_today") return 0;
  const m = /^(?:payment|deadline)_due_(\d+)d$/.exec(templateKey);
  return m ? Number(m[1]) : null;
}

function nextTimeOfDay(now: Date, minute: number): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const day = ist.toISOString().slice(0, 10);
  let at = new Date(Date.parse(`${day}T00:00:00Z`) - 330 * 60_000 + minute * 60_000);
  if (at.getTime() <= now.getTime()) at = new Date(at.getTime() + 86_400_000);
  return at;
}

async function runStep(
  tx: TenantTx,
  orgId: string,
  journey: Journey,
  e: JourneyEnrollment,
  step: JourneyStep,
  now: Date,
  deps: JourneyDeps,
  steps: JourneyStep[] = [],
): Promise<StepOutcome> {
  const ctx = (e.context ?? {}) as JourneyContext;
  switch (step.type) {
    case "WAIT": {
      // The mark keeps the wait's end: an early run (an exit check woke the enrollment) keeps
      // waiting instead of skipping ahead to the next message.
      const prefix = `WAIT:${step.id}:`;
      if (e.waitingFor?.startsWith(prefix)) {
        const end = new Date(e.waitingFor.slice(prefix.length));
        if (Number.isNaN(end.getTime()) || end <= now)
          return { kind: "NEXT", outcome: "CONTINUED" };
        return { kind: "WAIT", until: end, waitingFor: e.waitingFor };
      }
      // The wait counts from when the contact reached this step, not from when the worker got
      // to it: a late worker never makes a wait longer.
      const from = e.nextRunAt && e.nextRunAt < now ? e.nextRunAt : now;
      let until =
        step.minutes !== undefined
          ? new Date(from.getTime() + step.minutes * 60_000)
          : nextTimeOfDay(from, step.untilMinute ?? 600);
      // Before a "due in N days" reminder, the wait ends on that reminder's day (10:00 India
      // time), never later than designed, so a buyer who entered late is still told the truth.
      const next = nextStep(steps, step.id);
      const lead = next?.type === "SEND_TEMPLATE" ? dueLeadDays(next.templateKey) : null;
      if (lead !== null && ctx.dueDate) {
        const aligned = new Date(
          Date.parse(`${addDaysTo(ctx.dueDate, -lead)}T00:00:00Z`) - 330 * 60_000 + 600 * 60_000,
        );
        if (aligned < until) until = aligned;
        if (until <= now) return { kind: "NEXT", outcome: "CONTINUED" };
      }
      return { kind: "WAIT", until, waitingFor: `${prefix}${until.toISOString()}` };
    }
    case "CONDITION": {
      const yes = await conditionHolds(tx, e, step, journey.purpose, now);
      return { kind: "NEXT", outcome: yes ? "YES" : "NO", branch: yes ? "yes" : "no" };
    }
    case "SEND_TEMPLATE": {
      // A "due in N days" reminder whose day has passed would say something untrue: skipped.
      const lead = dueLeadDays(step.templateKey);
      if (lead !== null && ctx.dueDate) {
        const left = Math.round(
          (Date.parse(`${ctx.dueDate}T00:00:00Z`) -
            Date.parse(`${todayIn("Asia/Kolkata", now)}T00:00:00Z`)) /
            86_400_000,
        );
        if (left < lead) return { kind: "NEXT", outcome: "SKIPPED", detail: "OUTDATED" };
      }
      const gate = await outboundGate(tx, orgId, { window: false, base: deps.base });
      if (!gate.open) {
        return {
          kind: "WAIT",
          until: new Date(now.getTime() + 15 * 60_000),
          waitingFor: `HOLD:${step.id}`,
          detail: gate.reason,
        };
      }
      try {
        const sent = await sendNotification(
          tx,
          {
            organizationId: orgId,
            recipient: { type: "CONTACT", contactId: e.contactId },
            purpose: journey.purpose,
            templateKey: step.templateKey,
            variables: ctx.values ?? {},
            channels: step.channels as Array<"WHATSAPP" | "SMS" | "EMAIL">,
            idempotencyKey: `journey:${e.id}:${step.id}`,
            priority: "BULK",
            related: {
              bookingId: ctx.bookingId ?? null,
              siteVisitId: ctx.siteVisitId ?? null,
              enquiryId: ctx.enquiryId ?? null,
              dealId: ctx.dealId ?? null,
            },
            now,
          },
          deps.hub,
        );
        const m = sent.message;
        if (m.status === "BLOCKED" || m.status === "SKIPPED") {
          const reasons = ((m.reasons as Array<{ reason: string }>) ?? []).map((r) => r.reason);
          return { kind: "NEXT", outcome: "SKIPPED", detail: reasons.join(",") || m.status };
        }
        if (sent.created) {
          await tx.outboundTouch.create({
            data: {
              organizationId: orgId,
              contactId: e.contactId,
              journeyId: journey.id,
              channel: m.channel ?? "WHATSAPP",
              messageId: m.id,
              locale: m.locale,
              createdAt: now,
            },
          });
        }
        return { kind: "NEXT", outcome: "SENT", detail: m.channel };
      } catch (err) {
        return {
          kind: "NEXT",
          outcome: "FAILED",
          detail: (err as { code?: string }).code ?? "SEND_ERROR",
        };
      }
    }
    case "AI_CALL":
      return aiCallStep(tx, orgId, journey, e, step, ctx, now, deps);
    case "CREATE_TASK": {
      const contact = await tx.contact.findUniqueOrThrow({ where: { id: e.contactId } });
      const owner =
        (contact.ownerUserId &&
        (await tx.membership.findFirst({
          where: { userId: contact.ownerUserId, status: "ACTIVE" },
        }))
          ? contact.ownerUserId
          : null) ?? (await pickAssignee(tx, { locale: contact.preferredLocale }));
      if (!owner) return { kind: "NEXT", outcome: "SKIPPED", detail: "NO_OWNER" };
      const user = await tx.user.findUnique({ where: { id: owner }, select: { locale: true } });
      const title = (step.title[user?.locale ?? "en"] ?? step.title.en ?? "").slice(0, 180);
      const due = addDays(todayIn("Asia/Kolkata", now), step.dueInDays);
      const full = `${title} (${contact.name})`.slice(0, 200);
      const exists = await tx.crmTask.findFirst({
        where: { contactId: e.contactId, title: full, status: "OPEN" },
      });
      if (!exists) {
        const task = await tx.crmTask.create({
          data: {
            organizationId: orgId,
            title: full,
            contactId: e.contactId,
            dealId: ctx.dealId ?? null,
            ownerUserId: owner,
            dueDate: calendarDateToDb(due),
          },
        });
        await emitEvent(tx, {
          type: "task.created",
          organizationId: orgId,
          payload: { taskId: task.id },
          actor: JOURNEY_ACTOR,
        });
      }
      return { kind: "NEXT", outcome: "CONTINUED", detail: "TASK" };
    }
    case "ASSIGN": {
      const contact = await tx.contact.findUniqueOrThrow({ where: { id: e.contactId } });
      const to = step.userId ?? (await pickAssignee(tx, { locale: contact.preferredLocale }));
      if (!to || to === contact.ownerUserId) return { kind: "NEXT", outcome: "SKIPPED" };
      const member = await tx.membership.findFirst({ where: { userId: to, status: "ACTIVE" } });
      if (!member) return { kind: "NEXT", outcome: "SKIPPED", detail: "NOT_A_MEMBER" };
      await tx.contact.update({ where: { id: contact.id }, data: { ownerUserId: to } });
      await emitEvent(tx, {
        type: "contact.assigned",
        organizationId: orgId,
        payload: { contactId: contact.id, fromUserId: contact.ownerUserId, toUserId: to },
        actor: JOURNEY_ACTOR,
      });
      return { kind: "NEXT", outcome: "CONTINUED" };
    }
    case "TAG": {
      const contact = await tx.contact.findUniqueOrThrow({ where: { id: e.contactId } });
      let tags = contact.tags.filter((t) => t !== step.remove);
      if (step.add && !tags.includes(step.add)) tags = [...tags, step.add];
      if (tags.join("|") !== contact.tags.join("|")) {
        await tx.contact.update({ where: { id: contact.id }, data: { tags } });
        await emitEvent(tx, {
          type: "contact.updated",
          organizationId: orgId,
          payload: { contactId: contact.id, changedFields: ["tags"] },
          actor: JOURNEY_ACTOR,
        });
      }
      return { kind: "NEXT", outcome: "CONTINUED" };
    }
    case "UPDATE_REQUIREMENT": {
      const enquiry = ctx.enquiryId
        ? await tx.enquiry.findUnique({ where: { id: ctx.enquiryId } })
        : await tx.enquiry.findFirst({
            where: { contactId: e.contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
            orderBy: { createdAt: "desc" },
          });
      if (!enquiry) return { kind: "NEXT", outcome: "SKIPPED", detail: "NO_ENQUIRY" };
      try {
        // Fill-empty only: a different existing value becomes a suggestion for a person.
        await changeRequirement(
          tx,
          orgId,
          enquiry.id,
          { [step.field]: step.value } as never,
          "AUTOMATION",
          JOURNEY_ACTOR,
        );
        return { kind: "NEXT", outcome: "CONTINUED" };
      } catch (err) {
        return { kind: "NEXT", outcome: "FAILED", detail: (err as Error).message.slice(0, 60) };
      }
    }
    case "NOTIFY_TEAM": {
      const contact = await tx.contact.findUniqueOrThrow({ where: { id: e.contactId } });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
      const to =
        step.to === "OWNER" && contact.ownerUserId
          ? [contact.ownerUserId]
          : (
              await tx.membership.findMany({
                where: { status: "ACTIVE", role: { in: ["OWNER", "ADMIN"] } },
                select: { userId: true },
              })
            ).map((m) => m.userId);
      for (const userId of to) {
        const user = await tx.user.findUnique({ where: { id: userId }, select: { locale: true } });
        const locale = user?.locale ?? "en";
        await notifyUser(tx, {
          organizationId: orgId,
          userId,
          kind: "SYSTEM_ALERT",
          title: `${step.text[locale] ?? step.text.en} (${contact.name})`,
          body: journey.name,
          link: `/contacts/${contact.id}`,
          dedupeKey: `journey:${e.id}:${step.id}:${userId}`,
          locale,
          companyName: org.name,
        });
      }
      return { kind: "NEXT", outcome: "CONTINUED", detail: `${to.length}` };
    }
  }
}

async function aiCallStep(
  tx: TenantTx,
  orgId: string,
  journey: Journey,
  e: JourneyEnrollment,
  step: Extract<JourneyStep, { type: "AI_CALL" }>,
  ctx: JourneyContext,
  now: Date,
  deps: JourneyDeps,
): Promise<StepOutcome> {
  // Waiting for a call this step placed?
  if (e.waitingFor?.startsWith(`CALL:`) && e.callId) {
    const call = await tx.call.findUnique({ where: { id: e.callId } });
    if (call && !call.endedAt) {
      return {
        kind: "WAIT",
        until: new Date(now.getTime() + 5 * 60_000),
        waitingFor: e.waitingFor,
      };
    }
    const result = call
      ? call.failureReason?.startsWith("NOT_DIALLED")
        ? "NOT_DIALLED"
        : callResultOf(call)
      : "FAILED";
    return { kind: "NEXT", outcome: result, detail: result, ctx: { ...ctx, lastCall: result } };
  }
  const purpose = VOICE_GOAL_PURPOSE[step.goal as VoiceGoal];
  // Calls follow the calling window (stricter of company and law) and the safety switches.
  const gate = await outboundGate(tx, orgId, { window: true, base: deps.base });
  if (!gate.open) {
    const w = await companyWindow(tx, orgId);
    const at =
      gate.reason === "EMERGENCY_STOP" || gate.reason === "STOP_ALL"
        ? new Date(now.getTime() + 15 * 60_000)
        : (nextAllowedTime(now, w) ?? new Date(now.getTime() + 86_400_000));
    return { kind: "WAIT", until: at, waitingFor: `HOLD:${step.id}`, detail: gate.reason };
  }
  const decision = await canContact(tx, e.contactId, "CALL", purpose, now);
  if (!decision.allowed || !decision.address) {
    return {
      kind: "NEXT",
      outcome: "SKIPPED",
      detail: decision.reason,
      ctx: { ...ctx, lastCall: "BLOCKED" },
    };
  }
  const busy = await tx.call.findFirst({
    where: { contactId: e.contactId, direction: "OUTBOUND", endedAt: null },
  });
  if (busy) {
    return {
      kind: "WAIT",
      until: new Date(now.getTime() + 15 * 60_000),
      waitingFor: `HOLD:${step.id}`,
      detail: "CALL_IN_PROGRESS",
    };
  }
  const number = await pickCallerNumber(tx, purpose);
  if (!number) {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
    const admins = await tx.membership.findMany({
      where: { status: "ACTIVE", role: { in: ["OWNER", "ADMIN"] } },
      include: { user: { select: { locale: true } } },
    });
    for (const m of admins) {
      await notifyUser(tx, {
        organizationId: orgId,
        userId: m.userId,
        kind: "SYSTEM_ALERT",
        title:
          m.user.locale === "hi"
            ? `जर्नी की AI कॉल के लिए सही नंबर नहीं: ${journey.name}`
            : `No valid calling number for a journey AI call: ${journey.name}`,
        body: "NO_CALLER_ID",
        link: "/voice/numbers",
        dedupeKey: `journey-no-caller:${journey.id}:${todayIn("Asia/Kolkata", now)}:${m.userId}`,
        locale: m.user.locale ?? "en",
        companyName: org.name,
      });
    }
    return {
      kind: "NEXT",
      outcome: "SKIPPED",
      detail: "NO_CALLER_ID",
      ctx: { ...ctx, lastCall: "NO_CALLER_ID" },
    };
  }
  const callId = crypto.randomUUID();
  await tx.call.create({
    data: {
      id: callId,
      organizationId: orgId,
      direction: "OUTBOUND",
      mode: "PHONE",
      status: "RINGING",
      purpose,
      fromNumber: number.e164,
      toNumber: decision.address,
      phoneNumberId: number.id,
      contactId: e.contactId,
      enquiryId: ctx.enquiryId ?? null,
      roomName: `call-${callId}`,
    },
  });
  await tx.outboundTouch.create({
    data: {
      organizationId: orgId,
      contactId: e.contactId,
      journeyId: journey.id,
      channel: "VOICE",
      callId,
      createdAt: now,
    },
  });
  await tx.journeyEnrollment.update({ where: { id: e.id }, data: { callId } });
  await emitEvent(tx, {
    type: "call.requested",
    organizationId: orgId,
    payload: { callId, requestedByUserId: null },
    actor: JOURNEY_ACTOR,
  });
  return {
    kind: "WAIT",
    until: new Date(now.getTime() + 20 * 60_000),
    waitingFor: `CALL:${callId}:${step.goal}`,
    detail: "CALLING",
  };
}

/** A journey's call ended: wake the enrollment so it reads the result now. */
export async function journeyCallEnded(tx: TenantTx, callId: string, now: Date): Promise<boolean> {
  const done = await tx.journeyEnrollment.updateMany({
    where: { callId, status: "ACTIVE", waitingFor: { startsWith: "CALL:" } },
    data: { nextRunAt: now },
  });
  return done.count > 0;
}

/** Enrollments due now (all companies, ids only). */
export function dueJourneyEnrollments(db: Db, limit = 100) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; enrollment_id: string }>>`
    SELECT * FROM journey_enrollments_due(${limit}::int)`;
}

/** Journeys that are on (all companies): the time-based triggers scan these. */
export function journeysOn(db: Db, limit = 500) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; journey_id: string }>>`
    SELECT * FROM journeys_on(${limit}::int)`;
}

/** Turning a journey off ends every enrollment in it (exit reason JOURNEY_STOPPED). */
export async function stopJourney(tx: TenantTx, journeyId: string, now: Date): Promise<number> {
  const active = await tx.journeyEnrollment.findMany({ where: { journeyId, status: "ACTIVE" } });
  let n = 0;
  for (const e of active) if (await exitEnrollment(tx, e, "JOURNEY_STOPPED", now)) n++;
  return n;
}

export { stepsSchema as journeyStepsSchema };

/**
 * Installs the starter journeys in a company, turned OFF (and the starter templates they use).
 * Idempotent: a starter the company already has is left alone.
 */
export async function installStarterJourneys(tx: TenantTx, orgId: string): Promise<number> {
  const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
  await installStarterTemplates(tx, orgId);
  let installed = 0;
  for (const s of STARTER_JOURNEYS) {
    const created = await tx.journey.createMany({
      data: [
        {
          organizationId: orgId,
          name: org.defaultLocale === "hi" ? s.name.hi : s.name.en,
          trigger: s.trigger,
          triggerConfig: s.triggerConfig as Prisma.InputJsonValue,
          purpose: s.purpose,
          status: "OFF",
          priority: s.priority,
          starterKey: s.key,
        },
      ],
      skipDuplicates: true,
    });
    if (!created.count) continue;
    const journey = await tx.journey.findFirstOrThrow({ where: { starterKey: s.key } });
    await emitEvent(tx, {
      type: "journey.created",
      organizationId: orgId,
      payload: { journeyId: journey.id },
      actor: JOURNEY_ACTOR,
      entity: { type: "journey", id: journey.id },
    });
    await createJourneyVersion(tx, journey, s.steps, s.exitRules, null, JOURNEY_ACTOR);
    installed++;
  }
  return installed;
}
