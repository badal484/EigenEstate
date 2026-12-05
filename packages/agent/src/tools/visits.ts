import type { TenantTx } from "@eigen/db";
import { emitEvent } from "@eigen/db";
import { z } from "zod";
import { defineTool, type ToolContext, ToolFailure } from "./types.ts";

const IST_OFFSET_MS = 330 * 60_000;
/** Visits can be booked from this long after now. */
const LEAD_TIME_MS = 2 * 60 * 60_000;
const MAX_RESCHEDULES = 3;

export interface VisitSlot {
  start: string;
  free: number;
}

/** India-time calendar day (YYYY-MM-DD) and weekday of an instant. */
function istDay(at: Date): { date: string; weekday: number } {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  return { date: shifted.toISOString().slice(0, 10), weekday: shifted.getUTCDay() };
}

/** Open visit slots for a project over the next `days` days, from the project's settings. */
export async function openVisitSlots(
  tx: TenantTx,
  projectId: string,
  now: Date,
  days: number,
): Promise<{ slots: VisitSlot[]; configured: boolean; hostUserIds: string[] }> {
  const settings = await tx.projectVisitSlots.findUnique({ where: { projectId } });
  if (!settings?.isActive) return { slots: [], configured: false, hostUserIds: [] };
  const today = istDay(now);
  const dayStartUtc = Date.parse(`${today.date}T00:00:00Z`) - IST_OFFSET_MS;
  const to = new Date(dayStartUtc + (days + 1) * 86_400_000);
  const load = await tx.$queryRaw<Array<{ scheduled_at: Date; visits: number }>>`
    SELECT scheduled_at, visits FROM advisor_visit_slot_load(${projectId}::uuid, ${now}, ${to})`;
  const booked = new Map(load.map((l) => [l.scheduled_at.getTime(), l.visits]));
  const slots: VisitSlot[] = [];
  for (let d = 0; d <= days; d++) {
    const dayStart = dayStartUtc + d * 86_400_000;
    const weekday = istDay(new Date(dayStart + IST_OFFSET_MS)).weekday;
    if (!settings.days.includes(weekday)) continue;
    for (
      let m = settings.startMinute;
      m + settings.slotMinutes <= settings.endMinute;
      m += settings.slotMinutes
    ) {
      const start = dayStart + m * 60_000;
      if (start < now.getTime() + LEAD_TIME_MS) continue;
      const free = settings.maxPerSlot - (booked.get(start) ?? 0);
      if (free > 0) slots.push({ start: new Date(start).toISOString(), free });
    }
  }
  return { slots, configured: true, hostUserIds: settings.hostUserIds };
}

async function checkSlot(ctx: ToolContext, projectId: string, slotStart: string) {
  const at = new Date(slotStart);
  if (Number.isNaN(at.getTime())) throw new ToolFailure("INVALID_SLOT", "not a valid time");
  const { slots, configured, hostUserIds } = await openVisitSlots(ctx.tx, projectId, ctx.now, 30);
  if (!configured)
    throw new ToolFailure("NO_VISIT_SLOTS", "visits for this project are arranged by the team");
  const slot = slots.find((s) => Date.parse(s.start) === at.getTime());
  if (!slot)
    throw new ToolFailure(
      "SLOT_NOT_AVAILABLE",
      "that time is not open; offer slots from get_visit_slots",
    );
  return { at, slot, hostUserIds };
}

const visitOut = z.object({
  siteVisitId: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  scheduledAt: z.string(),
  status: z.string(),
  alreadyScheduled: z.boolean(),
});

export const getVisitSlots = defineTool({
  name: "get_visit_slots",
  description:
    "Open site visit times for a project (India time), from the project's visit settings. Offer two or three of these; never invent a time.",
  input: z.object({ projectId: z.uuid(), days: z.number().int().min(1).max(14).default(7) }),
  output: z.object({
    projectId: z.string(),
    configured: z.boolean(),
    slots: z.array(z.object({ start: z.string(), free: z.number() })),
  }),
  permission: "advisor.catalogue.read",
  needsContact: false,
  needsVerified: false,
  async run(ctx, { projectId, days }) {
    if (!(await ctx.tx.project.findUnique({ where: { id: projectId } })))
      throw new ToolFailure("NOT_FOUND");
    const { slots, configured } = await openVisitSlots(ctx.tx, projectId, ctx.now, days);
    return { projectId, configured, slots: slots.slice(0, 12) };
  },
});

export const scheduleSiteVisit = defineTool({
  name: "schedule_site_visit",
  description:
    "Book a site visit for the customer at one of the open slots from get_visit_slots (slotStart exactly as returned). The customer gets a confirmation message and the team is told.",
  input: z.object({ projectId: z.uuid(), slotStart: z.iso.datetime({ offset: true }) }),
  output: visitOut,
  permission: "advisor.visits.manage",
  needsContact: true,
  needsVerified: false,
  async run(ctx, { projectId, slotStart }) {
    const contactId = ctx.session.contactId!;
    const project = await ctx.tx.project.findUnique({ where: { id: projectId } });
    if (!project) throw new ToolFailure("NOT_FOUND");
    const existing = await ctx.tx.siteVisit.findFirst({
      where: { contactId, projectId, status: "SCHEDULED", scheduledAt: { gte: ctx.now } },
    });
    if (existing) {
      return {
        siteVisitId: existing.id,
        projectId,
        projectName: project.name,
        scheduledAt: existing.scheduledAt.toISOString(),
        status: existing.status,
        alreadyScheduled: true,
      };
    }
    const { at, slot, hostUserIds } = await checkSlot(ctx, projectId, slotStart);
    const contact = await ctx.tx.contact.findUniqueOrThrow({ where: { id: contactId } });
    const enquiry = await ctx.tx.enquiry.findFirst({
      where: { contactId, status: { in: ["NEW", "ACTIVE"] } },
      orderBy: { createdAt: "desc" },
    });
    // Hosts take turns inside a slot; without hosts the customer's owner hosts.
    const settingsMax = (await ctx.tx.projectVisitSlots.findUniqueOrThrow({ where: { projectId } }))
      .maxPerSlot;
    const hostUserId = hostUserIds.length
      ? hostUserIds[(settingsMax - slot.free) % hostUserIds.length]!
      : contact.ownerUserId;
    const visit = await ctx.tx.siteVisit.create({
      data: {
        organizationId: ctx.orgId,
        contactId,
        enquiryId: enquiry?.id ?? null,
        projectId,
        scheduledAt: at,
        hostUserId,
        ownerUserId: contact.ownerUserId,
      },
    });
    await ctx.tx.activity.createMany({
      data: [
        {
          organizationId: ctx.orgId,
          type: "SITE_VISIT",
          contactId,
          enquiryId: enquiry?.id ?? null,
          metadata: {
            siteVisitId: visit.id,
            action: "scheduled",
            at: at.toISOString(),
            by: "AI_ADVISOR",
          },
        },
      ],
    });
    await emitEvent(ctx.tx, {
      type: "site_visit.scheduled",
      organizationId: ctx.orgId,
      payload: { siteVisitId: visit.id, scheduledAt: at.toISOString() },
      actor: ctx.actor,
      entity: { type: "site_visit", id: visit.id },
    });
    return {
      siteVisitId: visit.id,
      projectId,
      projectName: project.name,
      scheduledAt: at.toISOString(),
      status: visit.status,
      alreadyScheduled: false,
    };
  },
});

async function ownVisit(ctx: ToolContext, siteVisitId: string) {
  const visit = await ctx.tx.siteVisit.findUnique({ where: { id: siteVisitId } });
  if (!visit || visit.contactId !== ctx.session.contactId) throw new ToolFailure("NOT_FOUND");
  if (visit.status !== "SCHEDULED")
    throw new ToolFailure("NOT_SCHEDULED", "this visit is not open");
  return visit;
}

export const rescheduleSiteVisit = defineTool({
  name: "reschedule_site_visit",
  description: "Move the customer's booked site visit to another open slot from get_visit_slots.",
  input: z.object({ siteVisitId: z.uuid(), slotStart: z.iso.datetime({ offset: true }) }),
  output: visitOut,
  permission: "advisor.visits.manage",
  needsContact: true,
  needsVerified: true,
  async run(ctx, { siteVisitId, slotStart }) {
    const visit = await ownVisit(ctx, siteVisitId);
    if (!visit.projectId) throw new ToolFailure("NO_VISIT_SLOTS");
    if (visit.rescheduleCount >= MAX_RESCHEDULES) {
      throw new ToolFailure("TOO_MANY_RESCHEDULES", "hand over to the team for further changes");
    }
    const { at } = await checkSlot(ctx, visit.projectId, slotStart);
    await ctx.tx.siteVisit.update({
      where: { id: visit.id },
      data: { scheduledAt: at, rescheduleCount: { increment: 1 }, reminderSentAt: null },
    });
    await ctx.tx.activity.createMany({
      data: [
        {
          organizationId: ctx.orgId,
          type: "SITE_VISIT",
          contactId: visit.contactId,
          enquiryId: visit.enquiryId,
          metadata: {
            siteVisitId: visit.id,
            action: "rescheduled",
            at: at.toISOString(),
            by: "AI_ADVISOR",
          },
        },
      ],
    });
    await emitEvent(ctx.tx, {
      type: "site_visit.rescheduled",
      organizationId: ctx.orgId,
      payload: { siteVisitId: visit.id, scheduledAt: at.toISOString() },
      actor: ctx.actor,
      entity: { type: "site_visit", id: visit.id },
    });
    const project = await ctx.tx.project.findUnique({ where: { id: visit.projectId } });
    return {
      siteVisitId: visit.id,
      projectId: visit.projectId,
      projectName: project?.name ?? null,
      scheduledAt: at.toISOString(),
      status: "SCHEDULED",
      alreadyScheduled: false,
    };
  },
});

export const cancelSiteVisit = defineTool({
  name: "cancel_site_visit",
  description: "Cancel the customer's booked site visit when they ask to.",
  input: z.object({ siteVisitId: z.uuid(), reason: z.string().max(200).optional() }),
  output: visitOut,
  permission: "advisor.visits.manage",
  needsContact: true,
  needsVerified: true,
  async run(ctx, { siteVisitId, reason }) {
    const visit = await ownVisit(ctx, siteVisitId);
    await ctx.tx.siteVisit.update({
      where: { id: visit.id },
      data: {
        status: "CANCELLED",
        feedback: reason ? `Cancelled by the customer: ${reason}` : null,
      },
    });
    await ctx.tx.activity.createMany({
      data: [
        {
          organizationId: ctx.orgId,
          type: "SITE_VISIT",
          contactId: visit.contactId,
          enquiryId: visit.enquiryId,
          metadata: { siteVisitId: visit.id, action: "cancelled", by: "AI_ADVISOR" },
        },
      ],
    });
    await emitEvent(ctx.tx, {
      type: "site_visit.completed",
      organizationId: ctx.orgId,
      payload: { siteVisitId: visit.id, status: "CANCELLED" },
      actor: ctx.actor,
      entity: { type: "site_visit", id: visit.id },
    });
    return {
      siteVisitId: visit.id,
      projectId: visit.projectId,
      projectName: null,
      scheduledAt: visit.scheduledAt.toISOString(),
      status: "CANCELLED",
      alreadyScheduled: false,
    };
  },
});
