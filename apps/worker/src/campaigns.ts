import {
  activeCampaigns,
  campaignAfterCall,
  campaignCallEnded,
  companyNowFor,
  type Db,
  dueJourneyEnrollments,
  enterBuyerDeadlineReminders,
  enterPaymentReminders,
  type HubOptions,
  ensureSharedEmailConnection,
  installStarterJourneys,
  journeyCallEnded,
  journeysOn,
  notifyCampaignApprovers,
  type JourneyContext,
  releaseStuckEnrollments,
  runJourneyEnrollment,
  scanTimeTriggers,
  stopContactEverywhere,
  type TenantTx,
  tickCampaign,
  triggerJourneys,
} from "@eigen/db";
import { isBuyerDeadlineKind, type JourneyTrigger } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import type { EventHandler } from "./handlers/types.ts";

export interface CampaignWorkerDeps {
  db: Db;
  hub: HubOptions;
  logger: Logger;
}

/** Active campaigns read per page. */
const ACTIVE_PAGE = 50;
/** Time-based journey triggers are scanned this often. */
const SCAN_EVERY_MS = 5 * 60_000;

export interface CampaignTickState {
  lastScan: number;
}
export const newCampaignTickState = (): CampaignTickState => ({ lastScan: 0 });

/**
 * One pass of the campaign worker: every running campaign (pacing, window, safety switches),
 * stuck enrollments, journey steps that are due and (every few minutes) the time-based
 * journey triggers. Several worker copies can run it at once (row locks, unique keys).
 */
export async function runCampaignTick(
  deps: CampaignWorkerDeps,
  state: CampaignTickState = newCampaignTickState(),
  options: { force?: boolean } = {},
) {
  const out = { campaigns: 0, sent: 0, called: 0, released: 0, journeySteps: 0, entered: 0 };
  // Every scheduled or running campaign, page by page, so none is ever left out.
  for (let after: string | null = null; ;) {
    const page = await activeCampaigns(deps.db, after, ACTIVE_PAGE);
    for (const c of page) {
      try {
        const r = await tickCampaign(deps.db, c.organization_id, c.campaign_id, { hub: deps.hub });
        out.campaigns++;
        out.sent += r.sent;
        out.called += r.called;
      } catch (err) {
        deps.logger.error({ err, campaignId: c.campaign_id }, "campaign tick failed");
      }
    }
    if (page.length < ACTIVE_PAGE) break;
    after = page[page.length - 1]!.campaign_id;
  }
  out.released = await releaseStuckEnrollments(deps.db);
  for (const e of await dueJourneyEnrollments(deps.db)) {
    try {
      await runJourneyEnrollment(deps.db, e.organization_id, e.enrollment_id, { hub: deps.hub });
      out.journeySteps++;
    } catch (err) {
      deps.logger.error({ err, enrollmentId: e.enrollment_id }, "journey step failed");
    }
  }
  if (options.force || Date.now() - state.lastScan >= SCAN_EVERY_MS) {
    state.lastScan = Date.now();
    for (const j of await journeysOn(deps.db)) {
      try {
        const now = await deps.db.withOrg(j.organization_id, (tx) => companyNowFor(tx));
        out.entered += await scanTimeTriggers(deps.db, j.organization_id, j.journey_id, now);
      } catch (err) {
        deps.logger.error({ err, journeyId: j.journey_id }, "journey trigger scan failed");
      }
    }
  }
  return out;
}

/** Wakes a contact's active journeys so their exit rules are checked now. */
async function wake(tx: TenantTx, contactIds: string[]) {
  if (!contactIds.length) return;
  const now = await companyNowFor(tx);
  await tx.journeyEnrollment.updateMany({
    where: {
      contactId: { in: contactIds },
      status: "ACTIVE",
      // A running AI call is not interrupted; the exit is checked when it ends.
      NOT: { waitingFor: { startsWith: "CALL:" } },
    },
    data: { nextRunAt: now },
  });
}

function trigger(
  name: string,
  eventType: string,
  fn: (
    tx: TenantTx,
    payload: Record<string, unknown>,
  ) => Promise<{
    trigger: JourneyTrigger;
    contactIds: string[];
    key: string;
    context: JourneyContext;
  } | null>,
): EventHandler {
  return {
    name,
    eventType: eventType as never,
    async handle({ tx, payload }) {
      const t = await fn(tx, payload as Record<string, unknown>);
      if (!t || !t.contactIds.length) return;
      // Each contact enters once per trigger key (unique in the database): safe to run twice.
      await triggerJourneys(tx, t.trigger, {
        contactIds: t.contactIds,
        triggerKey: t.key,
        context: t.context,
        now: await companyNowFor(tx),
      });
    },
  };
}

/** Campaign and journey event handlers (each idempotent). */
export function createCampaignHandlers(deps: CampaignWorkerDeps): EventHandler[] {
  const handlers: EventHandler[] = [
    {
      name: "campaigns.install-starters",
      eventType: "organization.created",
      async handle({ tx, event }) {
        if (event.organizationId) await installStarterJourneys(tx, event.organizationId);
      },
    } as EventHandler,
    {
      name: "campaigns.notify-approvers",
      eventType: "campaign.submitted",
      async handle({ tx, payload }) {
        await notifyCampaignApprovers(tx, (payload as { campaignId: string }).campaignId);
      },
    } as EventHandler,
    {
      name: "campaigns.call-ended",
      eventType: "call.ended",
      async handle({ tx, payload }) {
        const p = payload as { callId: string };
        await campaignCallEnded(tx, p.callId);
        await journeyCallEnded(tx, p.callId, await companyNowFor(tx));
      },
    } as EventHandler,
    {
      name: "campaigns.after-call",
      eventType: "call.after_call_done",
      async handle({ tx, payload }) {
        const p = payload as { callId: string; outcome: string };
        await campaignAfterCall(tx, p.callId, p.outcome);
      },
    } as EventHandler,
    {
      name: "campaigns.consent-withdrawn",
      eventType: "consent.withdrawn",
      async handle({ tx, payload }) {
        const p = payload as { contactId: string; channel: string };
        // "Don't call me" (or calls withdrawn): stop every campaign and journey for them.
        // Other channels are blocked by canContact at send time anyway.
        if (p.channel === "CALL") await stopContactEverywhere(tx, p.contactId, "WITHDRAWN");
        else await wake(tx, [p.contactId]);
      },
    } as EventHandler,
    {
      name: "campaigns.opted-out",
      eventType: "contact.opted_out",
      async handle({ tx, payload }) {
        await stopContactEverywhere(tx, (payload as { contactId: string }).contactId, "OPTED_OUT");
      },
    } as EventHandler,
    {
      name: "journeys.exit-on-reply",
      eventType: "message.received",
      async handle({ tx, payload }) {
        await wake(tx, [(payload as { contactId: string }).contactId]);
      },
    } as EventHandler,
    {
      name: "journeys.exit-on-stage",
      eventType: "deal.stage_changed",
      async handle({ tx, payload }) {
        const deal = await tx.deal.findUnique({
          where: { id: (payload as { dealId: string }).dealId },
          include: { contacts: { select: { contactId: true } } },
        });
        if (deal)
          await wake(
            tx,
            deal.contacts.map((c) => c.contactId),
          );
      },
    } as EventHandler,
    {
      // Payment reminders follow Deadline events (Prompt 8 follow-up): an instalment created
      // from the booking's schedule or from a confirmed agreement enters the journey here if
      // it is already within the window; the time scan enters later ones. Keyed by deadline.
      name: "journeys.payment-due-from-deadline",
      eventType: "deadline.created",
      async handle({ tx, payload }) {
        const p = payload as { deadlineId: string; kind: string };
        if (p.kind !== "INSTALMENT") return;
        await enterPaymentReminders(tx, p.deadlineId, await companyNowFor(tx));
      },
    } as EventHandler,
    {
      // The buyer's other deadlines (TDS, registration, possession, loan, rent; ADR 0073) enter
      // the buyer deadline reminders journey the same way. Keyed by deadline.
      name: "journeys.buyer-deadline-from-deadline",
      eventType: "deadline.created",
      async handle({ tx, payload }) {
        const p = payload as { deadlineId: string; kind: string };
        if (!isBuyerDeadlineKind(p.kind)) return;
        await enterBuyerDeadlineReminders(tx, p.deadlineId, await companyNowFor(tx));
      },
    } as EventHandler,
    {
      name: "journeys.exit-on-payment",
      eventType: "booking.payment_recorded",
      async handle({ tx, payload }) {
        const b = await tx.booking.findUnique({
          where: { id: (payload as { bookingId: string }).bookingId },
        });
        if (b) await wake(tx, b.applicantContactIds);
      },
    } as EventHandler,
    trigger("journeys.lead-captured", "lead.captured", async (_tx, p) => ({
      trigger: "LEAD_CAPTURED",
      contactIds: [p.contactId as string],
      key: `lead:${p.enquiryId as string}`,
      context: { enquiryId: p.enquiryId as string },
    })),
    trigger("journeys.enquiry-created", "enquiry.created", async (_tx, p) => ({
      trigger: "ENQUIRY_CREATED",
      contactIds: [p.contactId as string],
      key: `enquiry:${p.enquiryId as string}`,
      context: { enquiryId: p.enquiryId as string },
    })),
    trigger("journeys.visit-scheduled", "site_visit.scheduled", async (tx, p) => {
      const v = await tx.siteVisit.findUnique({ where: { id: p.siteVisitId as string } });
      if (!v) return null;
      return {
        trigger: "SITE_VISIT_SCHEDULED",
        contactIds: [v.contactId],
        key: `visit:${v.id}:scheduled`,
        context: {
          siteVisitId: v.id,
          enquiryId: v.enquiryId ?? undefined,
          dealId: v.dealId ?? undefined,
        },
      };
    }),
    trigger("journeys.visit-completed", "site_visit.completed", async (tx, p) => {
      if (p.status === "CANCELLED") return null;
      const v = await tx.siteVisit.findUnique({ where: { id: p.siteVisitId as string } });
      if (!v) return null;
      return {
        trigger: p.status === "NO_SHOW" ? "SITE_VISIT_NO_SHOW" : "SITE_VISIT_COMPLETED",
        contactIds: [v.contactId],
        key: `visit:${v.id}:${p.status as string}`,
        context: {
          siteVisitId: v.id,
          enquiryId: v.enquiryId ?? undefined,
          dealId: v.dealId ?? undefined,
        },
      };
    }),
    trigger("journeys.booking-created", "booking.created", async (tx, p) => {
      const b = await tx.booking.findUnique({ where: { id: p.bookingId as string } });
      if (!b) return null;
      return {
        trigger: "BOOKING_CREATED",
        contactIds: b.applicantContactIds.slice(0, 1),
        key: `booking:${b.id}`,
        context: { bookingId: b.id, dealId: b.dealId },
      };
    }),
  ];
  deps.logger.debug({ handlers: handlers.length }, "campaign handlers registered");
  return handlers;
}

/**
 * New starter journeys and templates reach companies that already exist (ADR 0073): run at
 * worker start for every active company. Only missing starters are added, always OFF; a
 * company's own journeys and edited templates are left alone.
 */
export async function installMissingStarters(db: Db, logger: Logger): Promise<number> {
  const orgs = await db.prisma.$queryRaw<Array<{ organization_id: string }>>`
    SELECT organization_id FROM support_active_organizations(100000)`;
  let installed = 0;
  for (const o of orgs) {
    try {
      installed += await db.withOrg(o.organization_id, (tx) =>
        installStarterJourneys(tx, o.organization_id),
      );
    } catch (err) {
      logger.error({ err, organizationId: o.organization_id }, "starter install failed");
    }
  }
  if (installed) logger.info({ installed }, "missing starter journeys installed");
  return installed;
}

/**
 * Existing companies without any email connection get Eigen Estate's shared sender (ADR 0074).
 * Runs at worker start; idempotent, and never re-adds one a company disconnected.
 */
export async function installMissingSharedEmail(db: Db, logger: Logger): Promise<number> {
  const orgs = await db.prisma.$queryRaw<Array<{ organization_id: string }>>`
    SELECT organization_id FROM support_active_organizations(100000)`;
  let installed = 0;
  for (const o of orgs) {
    try {
      const created = await db.withOrg(o.organization_id, (tx) =>
        ensureSharedEmailConnection(tx, o.organization_id),
      );
      if (created) installed += 1;
    } catch (err) {
      logger.error({ err, organizationId: o.organization_id }, "shared email install failed");
    }
  }
  if (installed) logger.info({ installed }, "shared email sender added");
  return installed;
}
