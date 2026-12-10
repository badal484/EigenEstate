import {
  afterCallAttempt,
  autoPauseReason,
  type CallResult,
  callSlotsForNumber,
  type EffectiveWindow,
  hasPermission,
  nextAllowedTime,
  pickVariant,
  purposeForCall,
  seriesFits,
  sendsThisTick,
} from "@eigen/shared";
import {
  type Campaign,
  type CampaignEnrollment,
  type CampaignEnrollmentStatus,
  type OutboundSettings,
  type PhoneNumber,
  Prisma,
} from "@prisma/client";
import type { Db, TenantTx } from "../client.ts";
import { canContact } from "../crm/consent.ts";
import { notifyUser } from "../notify/in-app.ts";
import { type HubOptions, sendNotification } from "../notify/send.ts";
import { companyNowFor } from "../notify/settings.ts";
import { checkEntitlement } from "../billing/entitlements.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import {
  type AudienceRef,
  audienceContactPage,
  audienceMembersAmong,
  audienceSize,
  exclusionReason,
} from "./audiences.ts";
import { companyWindow, outboundGate, outboundSettings } from "./gate.ts";

export const CAMPAIGN_ACTOR: EventActor = { type: "SYSTEM", label: "campaigns" };
export const ENROLL_BATCH = 500;
export const STUCK_MINUTES = 15;
/** How often the campaign worker runs; the pacing spreads each minute's sends over it. */
export const CAMPAIGN_TICK_MS = 5_000;
/** Claimed contacts one worker processes side by side (each in its own transaction). */
export const CAMPAIGN_CONCURRENCY = 4;
const FINAL: CampaignEnrollmentStatus[] = ["COMPLETED", "SKIPPED", "FAILED", "OPTED_OUT"];
const OPEN: CampaignEnrollmentStatus[] = ["PENDING", "SCHEDULED", "IN_PROGRESS"];

type EnrollmentKey = Pick<
  CampaignEnrollment,
  "id" | "organizationId" | "campaignId" | "contactId" | "status"
>;

// ------------------------------------------------------------------ enrollment changes

/**
 * Changes an enrollment's status only if it is still in the status the caller saw (two workers
 * never both move it) and records the change. Returns false when someone else moved it first.
 */
export async function moveEnrollment(
  tx: TenantTx,
  e: EnrollmentKey,
  to: CampaignEnrollmentStatus,
  data: Prisma.CampaignEnrollmentUncheckedUpdateManyInput = {},
  reason: string | null = null,
): Promise<boolean> {
  const done = await tx.campaignEnrollment.updateMany({
    where: { id: e.id, status: e.status },
    data: {
      ...data,
      status: to,
      reason,
      ...(FINAL.includes(to) ? { finishedAt: new Date() } : {}),
    },
  });
  if (!done.count) return false;
  await tx.campaignEnrollmentEvent.create({
    data: {
      organizationId: e.organizationId,
      enrollmentId: e.id,
      campaignId: e.campaignId,
      contactId: e.contactId,
      fromStatus: e.status,
      toStatus: to,
      reason,
    },
  });
  return true;
}

export const audienceOf = (a: {
  id: string;
  kind: "FILTER" | "LIST";
  filter: unknown;
  createdByUserId: string;
}): AudienceRef => ({
  id: a.id,
  kind: a.kind,
  filter: a.filter,
  createdByUserId: a.createdByUserId,
});

/** Days the campaign may run on: the company's calling days that the campaign also allows. */
async function campaignWindow(tx: TenantTx, orgId: string, campaign: Campaign) {
  const w = await companyWindow(tx, orgId);
  return { ...w, days: w.days.filter((d) => campaign.allowedDays.includes(d)) };
}

// ------------------------------------------------------------------ launch

/**
 * Enrolls the audience, page by page (never all contacts in memory). One row per contact and
 * campaign (unique in the database), so running it twice adds nothing. Each enrollment waits
 * for the first allowed time on or after the start: the window's FIRST check (scheduling).
 */
export async function enrollAudience(db: Db, orgId: string, campaignId: string): Promise<number> {
  const { campaign, audience, firstAt } = await db.withOrg(orgId, async (tx) => {
    const campaign = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    const audience = await tx.audience.findUniqueOrThrow({ where: { id: campaign.audienceId } });
    const firstAt = nextAllowedTime(campaign.startAt, await campaignWindow(tx, orgId, campaign));
    return { campaign, audience, firstAt };
  });
  const variants = (campaign.variants ?? []) as Array<{ key: string; percent: number }>;
  let after: string | null = null;
  let total = 0;
  for (;;) {
    const ids = await audienceContactPage(db, orgId, audienceOf(audience), after, ENROLL_BATCH);
    if (!ids.length) break;
    after = ids[ids.length - 1]!;
    total += await db.withOrg(orgId, async (tx) => {
      const created = await tx.campaignEnrollment.createMany({
        data: ids.map((contactId) => ({
          organizationId: orgId,
          campaignId,
          contactId,
          status: firstAt ? ("SCHEDULED" as const) : ("SKIPPED" as const),
          reason: firstAt ? null : "NO_WINDOW",
          nextAttemptAt: firstAt,
          variant: variants.length ? pickVariant(contactId, variants) : null,
        })),
        skipDuplicates: true,
      });
      return created.count;
    });
    if (ids.length < ENROLL_BATCH) break;
  }
  return total;
}

// ------------------------------------------------------------------ claiming work

export interface Claimed {
  id: string;
  organizationId: string;
  campaignId: string;
  contactId: string;
  variant: string | null;
  attempts: number;
}

/**
 * Takes up to `limit` due enrollments of a campaign for this worker in one statement: rows
 * another worker holds are skipped (FOR UPDATE SKIP LOCKED), so two worker copies never pick
 * the same enrollment. Each picked row is IN_PROGRESS and the change is recorded.
 */
export async function claimDue(
  tx: TenantTx,
  campaignId: string,
  now: Date,
  limit: number,
): Promise<Claimed[]> {
  if (limit <= 0) return [];
  return tx.$queryRaw<Claimed[]>`
    WITH picked AS (
      SELECT id, status FROM campaign_enrollments
       WHERE campaign_id = ${campaignId}::uuid
         AND status IN ('PENDING', 'SCHEDULED')
         AND (next_attempt_at IS NULL OR next_attempt_at <= ${now})
       ORDER BY next_attempt_at NULLS FIRST, id
       LIMIT ${limit}
       FOR UPDATE SKIP LOCKED
    ), moved AS (
      UPDATE campaign_enrollments e
         SET status = 'IN_PROGRESS', started_at = ${now}, attempts = e.attempts + 1,
             reason = NULL, call_id = NULL
        FROM picked WHERE e.id = picked.id
      RETURNING e.id, e.organization_id, e.campaign_id, e.contact_id, e.variant, e.attempts,
                picked.status AS from_status
    ), recorded AS (
      INSERT INTO campaign_enrollment_events
        (organization_id, enrollment_id, campaign_id, contact_id, from_status, to_status)
      SELECT organization_id, id, campaign_id, contact_id, from_status, 'IN_PROGRESS' FROM moved
    )
    SELECT id, organization_id AS "organizationId", campaign_id AS "campaignId",
           contact_id AS "contactId", variant, attempts
      FROM moved`;
}

// ------------------------------------------------------------------ alerts and pausing

/** In-app alert (and email by preference) to the company's owners and admins. */
export async function alertAdmins(
  tx: TenantTx,
  orgId: string,
  input: { en: string; hi: string; body: string; link: string; dedupeKey: string },
): Promise<void> {
  const [org, admins] = await Promise.all([
    tx.organization.findUniqueOrThrow({ where: { id: orgId } }),
    tx.membership.findMany({
      where: { status: "ACTIVE", role: { in: ["OWNER", "ADMIN"] } },
      include: { user: { select: { locale: true } } },
    }),
  ]);
  for (const m of admins) {
    const hi = m.user.locale === "hi";
    await notifyUser(tx, {
      organizationId: orgId,
      userId: m.userId,
      kind: "SYSTEM_ALERT",
      title: hi ? input.hi : input.en,
      body: input.body,
      link: input.link,
      dedupeKey: `${input.dedupeKey}:${m.userId}`,
      locale: m.user.locale ?? "en",
      companyName: org.name,
    });
  }
}

/**
 * Tells everyone who may approve a submitted campaign (except its builder). Runs in the worker
 * on `campaign.submitted`; the dedupe key makes running it twice harmless.
 */
export async function notifyCampaignApprovers(tx: TenantTx, campaignId: string): Promise<number> {
  const c = await tx.campaign.findUnique({ where: { id: campaignId } });
  if (!c || c.status !== "PENDING_APPROVAL") return 0;
  const [org, members] = await Promise.all([
    tx.organization.findUniqueOrThrow({ where: { id: c.organizationId } }),
    tx.membership.findMany({
      where: { status: "ACTIVE", userId: { not: c.createdByUserId } },
      include: { user: { select: { locale: true } } },
    }),
  ]);
  let n = 0;
  for (const m of members) {
    if (!hasPermission(m.role, "campaigns.approve")) continue;
    const hi = m.user.locale === "hi";
    await notifyUser(tx, {
      organizationId: c.organizationId,
      userId: m.userId,
      kind: "SYSTEM_ALERT",
      title: hi ? "एक अभियान मंज़ूरी का इंतज़ार कर रहा है" : "A campaign is waiting for approval",
      body: c.name,
      link: `/campaigns/${c.id}`,
      dedupeKey: `campaign-approval:${c.id}:${c.submittedAt?.getTime() ?? 0}:${m.userId}`,
      locale: m.user.locale ?? "en",
      companyName: org.name,
    });
    n++;
  }
  return n;
}

/** Pauses a running campaign with a reason and tells the admins (no-op if already paused). */
export async function pauseCampaign(
  tx: TenantTx,
  campaign: Pick<Campaign, "id" | "organizationId" | "name" | "status">,
  reason: string,
  actor: EventActor = CAMPAIGN_ACTOR,
): Promise<boolean> {
  const done = await tx.campaign.updateMany({
    where: { id: campaign.id, status: { in: ["SCHEDULED", "RUNNING"] } },
    data: { status: "PAUSED", pausedReason: reason },
  });
  if (!done.count) return false;
  await emitEvent(tx, {
    type: "campaign.paused",
    organizationId: campaign.organizationId,
    payload: { campaignId: campaign.id, reason },
    actor,
    entity: { type: "campaign", id: campaign.id },
  });
  if (actor.type === "SYSTEM") {
    await alertAdmins(tx, campaign.organizationId, {
      en: `Campaign paused: ${campaign.name}`,
      hi: `कैंपेन रोका गया: ${campaign.name}`,
      body: reason,
      link: `/campaigns/${campaign.id}`,
      dedupeKey: `campaign-paused:${campaign.id}:${reason}:${new Date().toISOString().slice(0, 13)}`,
    });
  }
  return true;
}

// ------------------------------------------------------------------ caller id and capacity

/**
 * The calling number for a campaign: active, of the purpose's kind, in the right number series
 * and declared for AI calls. Never a random number: null pauses the campaign (NO_CALLER_ID).
 */
export async function pickCallerNumber(
  tx: TenantTx,
  purpose: "MARKETING" | "SERVICE",
): Promise<PhoneNumber | null> {
  const numberPurpose = purposeForCall(purpose);
  const numbers = await tx.phoneNumber.findMany({
    where: { purpose: numberPurpose, status: "ACTIVE", a2pDeclaredAt: { not: null } },
    orderBy: { createdAt: "asc" },
  });
  return numbers.find((n) => seriesFits(numberPurpose, n.series)) ?? null;
}

/** How many new calls this number may place right now (company and number limits). */
export async function callCapacity(
  tx: TenantTx,
  orgId: string,
  numberId: string,
  now: Date,
): Promise<number> {
  const s = await outboundSettings(tx, orgId);
  const live = { status: { in: ["RINGING" as const, "IN_PROGRESS" as const] }, endedAt: null };
  const dayStart = new Date(
    Date.parse(`${new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)}T00:00:00Z`) -
      330 * 60_000,
  );
  const real = Date.now();
  const [liveCompany, liveNumber, lastMinute, today] = await Promise.all([
    tx.call.count({ where: { direction: "OUTBOUND", mode: "PHONE", testMode: false, ...live } }),
    tx.call.count({ where: { phoneNumberId: numberId, direction: "OUTBOUND", ...live } }),
    tx.call.count({
      where: {
        phoneNumberId: numberId,
        direction: "OUTBOUND",
        createdAt: { gte: new Date(real - 60_000) },
      },
    }),
    tx.call.count({
      where: {
        phoneNumberId: numberId,
        direction: "OUTBOUND",
        createdAt: { gte: new Date(Math.min(dayStart.getTime(), real - 86_400_000 + 1)) },
      },
    }),
  ]);
  return callSlotsForNumber({
    maxConcurrentCompany: s.maxConcurrentCalls,
    liveCompany,
    maxConcurrentNumber: s.maxConcurrentPerNumber,
    liveNumber,
    perMinuteNumber: s.callsPerMinutePerNumber,
    startedLastMinuteNumber: lastMinute,
    dailyCapNumber: s.dailyCapPerNumber,
    startedTodayNumber: today,
  });
}

// ------------------------------------------------------------------ auto-pause

/** Sends, opt-outs, failures and complaints of a campaign in the last 24 hours. */
export async function campaignHealth(tx: TenantTx, campaignId: string, now: Date) {
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const rows = await tx.$queryRaw<
    Array<{ sends: bigint; opt_outs: bigint; failures: bigint; complaints: bigint }>
  >`
    SELECT
      (SELECT count(*) FROM outbound_touches t
        WHERE t.campaign_id = ${campaignId}::uuid AND t.created_at >= ${since}) AS sends,
      (SELECT count(DISTINCT t.contact_id) FROM outbound_touches t
        WHERE t.campaign_id = ${campaignId}::uuid AND t.created_at >= ${since}
          AND (EXISTS (SELECT 1 FROM consent_records r WHERE r.contact_id = t.contact_id
                        AND r.status = 'WITHDRAWN' AND r.created_at >= t.created_at)
               OR EXISTS (SELECT 1 FROM campaign_enrollments e WHERE e.campaign_id = t.campaign_id
                        AND e.contact_id = t.contact_id AND e.status = 'OPTED_OUT'))) AS opt_outs,
      (SELECT count(*) FROM outbound_touches t
         LEFT JOIN messages m ON m.id = t.message_id
         LEFT JOIN calls k ON k.id = t.call_id
        WHERE t.campaign_id = ${campaignId}::uuid AND t.created_at >= ${since}
          AND (m.status = 'FAILED' OR k.status = 'FAILED')) AS failures,
      (SELECT count(*) FROM outbound_touches t JOIN messages m ON m.id = t.message_id
        WHERE t.campaign_id = ${campaignId}::uuid AND t.created_at >= ${since}
          AND m.reasons::text ~* '(block|spam|report|131049|131050)') AS complaints`;
  const r = rows[0]!;
  return {
    sends: Number(r.sends),
    optOuts: Number(r.opt_outs),
    failures: Number(r.failures),
    complaints: Number(r.complaints),
  };
}

/** Money spent so far: message cost estimates plus call costs (paise). */
export async function campaignSpent(tx: TenantTx, campaignId: string): Promise<bigint> {
  const rows = await tx.$queryRaw<Array<{ spent: bigint | null }>>`
    SELECT COALESCE(SUM(COALESCE(m.cost_estimate_minor, 0)
             + COALESCE(k.telephony_minor + k.stt_minor + k.tts_minor + k.model_minor, 0)), 0)::bigint AS spent
      FROM outbound_touches t
      LEFT JOIN messages m ON m.id = t.message_id
      LEFT JOIN calls k ON k.id = t.call_id
     WHERE t.campaign_id = ${campaignId}::uuid`;
  return rows[0]?.spent ?? 0n;
}

async function qualityDropped(tx: TenantTx): Promise<boolean> {
  const bad = await tx.channelConnection.count({
    where: { channel: "WHATSAPP", qualityRating: { in: ["RED", "LOW", "FLAGGED"] } },
  });
  return bad > 0;
}

// ------------------------------------------------------------------ the campaign tick

export interface TickDeps {
  hub: HubOptions;
  /** Tests: the clock the company sees (otherwise the server clock plus any dev offset). */
  base?: Date;
  tickMs?: number;
  /** Contacts processed side by side (default CAMPAIGN_CONCURRENCY). */
  concurrency?: number;
}

export interface TickResult {
  status: string;
  claimed: number;
  sent: number;
  called: number;
  skipped: number;
  waiting: string | null;
}

/**
 * One pass over one campaign. The calling window is checked here again (the SECOND check:
 * when the dialler picks), and the safety switches before anything is claimed.
 */
export async function tickCampaign(
  db: Db,
  orgId: string,
  campaignId: string,
  deps: TickDeps,
): Promise<TickResult> {
  const result: TickResult = {
    status: "",
    claimed: 0,
    sent: 0,
    called: 0,
    skipped: 0,
    waiting: null,
  };
  // Enrollment happens once, in the worker (it can be large).
  const first = await db.withOrg(orgId, (tx) =>
    tx.campaign.findUnique({ where: { id: campaignId } }),
  );
  if (!first || !["SCHEDULED", "RUNNING"].includes(first.status)) {
    result.status = first?.status ?? "GONE";
    return result;
  }
  if (!first.launchStats) {
    const audience = await db.withOrg(orgId, (tx) =>
      tx.audience.findUniqueOrThrow({ where: { id: first.audienceId } }),
    );
    const size = await audienceSize(db, orgId, audienceOf(audience));
    const enrolled = await enrollAudience(db, orgId, campaignId);
    await db.withOrg(orgId, async (tx) => {
      const set = await tx.campaign.updateMany({
        where: { id: campaignId, launchStats: { equals: Prisma.DbNull } },
        data: { launchStats: { audienceSize: size, enrolled } },
      });
      if (set.count) {
        await emitEvent(tx, {
          type: "campaign.launched",
          organizationId: orgId,
          payload: { campaignId, enrolled },
          actor: CAMPAIGN_ACTOR,
          entity: { type: "campaign", id: campaignId },
        });
      }
    });
  }

  type Work = {
    campaign: Campaign;
    claimed: Claimed[];
    waiting: string | null;
    number?: PhoneNumber | null;
  };
  const work = await db.withOrg(orgId, async (tx): Promise<Work> => {
    const campaign = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    const gate = await outboundGate(tx, orgId, {
      window: true,
      extraDays: campaign.allowedDays,
      base: deps.base,
    });
    const now = gate.now;
    if (campaign.status === "SCHEDULED") {
      if (now < campaign.startAt)
        return { campaign, claimed: [] as Claimed[], waiting: "NOT_STARTED" };
      await tx.campaign.update({ where: { id: campaign.id }, data: { status: "RUNNING" } });
      campaign.status = "RUNNING";
    }
    if (campaign.endAt && now >= campaign.endAt) {
      await finishCampaign(tx, campaign, "ENDED", now);
      return { campaign, claimed: [] as Claimed[], waiting: "ENDED" };
    }
    const open = await tx.campaignEnrollment.count({
      where: { campaignId, status: { in: OPEN } },
    });
    if (!open) {
      await finishCampaign(tx, campaign, null, now);
      return { campaign, claimed: [] as Claimed[], waiting: "DONE" };
    }
    if (!gate.open) return { campaign, claimed: [] as Claimed[], waiting: gate.reason };
    // Billing: campaigns are the first thing paused (restricted, plan without campaigns, sends
    // used up on the trial, or an empty wallet). Nobody is claimed; the campaign waits.
    const billing = await checkEntitlement(tx, orgId, "CAMPAIGN_RUN", { now });
    if (!billing.allowed) {
      return { campaign, claimed: [] as Claimed[], waiting: `BILLING_${billing.reason}` };
    }

    // Safety: budget, complaints, quality, opt-outs and failures in the last 24 hours.
    const settings = await outboundSettings(tx, orgId);
    const spent = await campaignSpent(tx, campaignId);
    if (spent !== campaign.spentMinor) {
      await tx.campaign.update({ where: { id: campaignId }, data: { spentMinor: spent } });
    }
    const health = await campaignHealth(tx, campaignId, now);
    const pause = autoPauseReason({
      ...health,
      qualityDropped: campaign.channels.includes("WHATSAPP") && (await qualityDropped(tx)),
      spentMinor: spent,
      budgetMinor: campaign.budgetMinor,
      minSends: settings.pauseMinSends,
      optOutBp: settings.pauseOptOutBp,
      failureBp: settings.pauseFailureBp,
    });
    if (pause) {
      await pauseCampaign(tx, campaign, pause);
      return { campaign, claimed: [] as Claimed[], waiting: pause };
    }

    const startedLastMinute = await tx.campaignEnrollment.count({
      where: { campaignId, startedAt: { gte: new Date(now.getTime() - 60_000), lte: now } },
    });
    let limit = sendsThisTick({
      perMinute: campaign.perMinute,
      tickMs: deps.tickMs ?? CAMPAIGN_TICK_MS,
      startedLastMinute,
    });
    let number: PhoneNumber | null = null;
    if (campaign.channels.includes("VOICE")) {
      number = await pickCallerNumber(tx, campaign.purpose);
      if (!number) {
        await pauseCampaign(tx, campaign, "NO_CALLER_ID");
        return { campaign, claimed: [] as Claimed[], waiting: "NO_CALLER_ID" };
      }
      limit = Math.min(limit, await callCapacity(tx, orgId, number.id, now));
    }
    const claimed = await claimDue(tx, campaignId, now, limit);
    return { campaign, claimed, waiting: limit ? null : "PACING", number };
  });
  result.status = work.campaign.status;
  result.waiting = work.waiting;
  result.claimed = work.claimed.length;
  if (!work.claimed.length) return result;

  const ids = work.claimed.map((c) => c.contactId);
  const audiences = await db.withOrg(orgId, async (tx) => {
    const audience = await tx.audience.findUniqueOrThrow({
      where: { id: work.campaign.audienceId },
    });
    const excluded = audience.excludeAudienceIds.length
      ? await tx.audience.findMany({ where: { id: { in: audience.excludeAudienceIds } } })
      : [];
    return {
      audience: audienceOf(audience),
      excluded: excluded.map(audienceOf),
      window: await companyWindow(tx, orgId),
      settings: await outboundSettings(tx, orgId),
    };
  });
  // The live filter and the exclusions are checked again for this batch, right before sending.
  const inAudience = await audienceMembersAmong(db, orgId, audiences.audience, ids);
  const excludedIds = new Set<string>();
  for (const a of audiences.excluded) {
    for (const id of await audienceMembersAmong(db, orgId, a, ids)) excludedIds.add(id);
  }

  // Claimed rows belong to this worker alone (SKIP LOCKED) and each runs in its own
  // transaction, so a few are processed side by side.
  const one = async (c: Claimed) => {
    try {
      const outcome = await processEnrollment(db, orgId, work.campaign, c, {
        ...audiences,
        inAudience,
        excludedIds,
        number: work.number ?? null,
        hub: deps.hub,
        base: deps.base,
      });
      if (outcome === "SENT") result.sent++;
      else if (outcome === "CALLED") result.called++;
      else result.skipped++;
    } catch (err) {
      // The row stays IN_PROGRESS if this fails too; the stuck-enrollment job releases it.
      await db.withOrg(orgId, async (tx) => {
        await moveEnrollment(
          tx,
          { ...c, status: "IN_PROGRESS" },
          "FAILED",
          {},
          `ERROR:${err instanceof Error ? err.message.slice(0, 40) : "unknown"}`,
        );
      });
      result.skipped++;
    }
  };
  const queue = [...work.claimed];
  const lanes = Math.max(1, Math.min(deps.concurrency ?? CAMPAIGN_CONCURRENCY, queue.length));
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) await one(c);
    }),
  );
  return result;
}

async function finishCampaign(
  tx: TenantTx,
  campaign: Campaign,
  reason: "ENDED" | null,
  now: Date,
): Promise<void> {
  const done = await tx.campaign.updateMany({
    where: { id: campaign.id, status: { in: ["SCHEDULED", "RUNNING"] } },
    data: { status: "COMPLETED", finishedAt: now },
  });
  if (!done.count) return;
  if (reason) {
    const open = await tx.campaignEnrollment.findMany({
      where: { campaignId: campaign.id, status: { in: ["PENDING", "SCHEDULED"] } },
      select: { id: true, organizationId: true, campaignId: true, contactId: true, status: true },
    });
    for (const e of open) await moveEnrollment(tx, e, "SKIPPED", {}, reason);
  }
  const contacts = await tx.campaignEnrollment.count({
    where: { campaignId: campaign.id, status: "COMPLETED" },
  });
  await emitEvent(tx, {
    type: "campaign.completed",
    organizationId: campaign.organizationId,
    payload: { campaignId: campaign.id },
    actor: CAMPAIGN_ACTOR,
    entity: { type: "campaign", id: campaign.id },
  });
  await emitEvent(tx, {
    type: "usage.recorded",
    organizationId: campaign.organizationId,
    payload: {
      kind: "CAMPAIGN_CONTACTS",
      sourceId: campaign.id,
      quantity: contacts,
      costMinor: (await campaignSpent(tx, campaign.id)).toString(),
    },
    actor: CAMPAIGN_ACTOR,
  });
}

type Outcome = "SENT" | "CALLED" | "SKIPPED" | "WAITING";

const OPT_OUT_REASONS = new Set(["OPTED_OUT", "WITHDRAWN"]);

/** One claimed enrollment: checks, then a message through the hub or a call request. */
async function processEnrollment(
  db: Db,
  orgId: string,
  campaign: Campaign,
  c: Claimed,
  ctx: {
    audience: AudienceRef;
    excluded: AudienceRef[];
    inAudience: ReadonlySet<string>;
    excludedIds: ReadonlySet<string>;
    window: EffectiveWindow;
    settings: OutboundSettings;
    number: PhoneNumber | null;
    hub: HubOptions;
    base?: Date;
  },
): Promise<Outcome> {
  const key: EnrollmentKey = { ...c, status: "IN_PROGRESS" };
  // The live filter was checked again for this batch, just now.
  if (!ctx.inAudience.has(c.contactId)) {
    await db.withOrg(orgId, (tx) => moveEnrollment(tx, key, "SKIPPED", {}, "NOT_IN_AUDIENCE"));
    return "SKIPPED";
  }
  return db.withOrg(orgId, async (tx) => {
    const gate = await outboundGate(tx, orgId, {
      window: true,
      extraDays: campaign.allowedDays,
      base: ctx.base,
      loadedWindow: ctx.window,
    });
    const now = gate.now;
    if (!gate.open) {
      // Closed since the tick started (switch or window): wait, without using an attempt.
      const at = nextAllowedTime(now, await campaignWindow(tx, orgId, campaign));
      await moveEnrollment(
        tx,
        key,
        "SCHEDULED",
        { nextAttemptAt: at ?? new Date(now.getTime() + 3_600_000), attempts: { decrement: 1 } },
        gate.reason,
      );
      return "WAITING";
    }
    const excluded = await exclusionReason(db, tx, orgId, {
      contactId: c.contactId,
      campaignId: campaign.id,
      excludeAudiences: ctx.excluded,
      excludedIds: ctx.excludedIds,
      settings: ctx.settings,
      now,
    });
    if (excluded) {
      await moveEnrollment(
        tx,
        key,
        excluded === "OPTED_OUT" ? "OPTED_OUT" : "SKIPPED",
        {},
        excluded,
      );
      return "SKIPPED";
    }
    if (campaign.channels.includes("VOICE"))
      return requestCall(tx, orgId, campaign, c, key, ctx, now);

    const variants = (campaign.variants ?? []) as Array<{ key: string; templateKey: string }>;
    const templateKey =
      variants.find((v) => v.key === c.variant)?.templateKey ?? variants[0]?.templateKey;
    if (!templateKey) {
      await moveEnrollment(tx, key, "FAILED", {}, "NO_TEMPLATE");
      return "SKIPPED";
    }
    let sent;
    try {
      sent = await sendNotification(
        tx,
        {
          organizationId: orgId,
          recipient: { type: "CONTACT", contactId: c.contactId },
          purpose: campaign.purpose,
          templateKey,
          variables: (campaign.templateValues ?? {}) as Record<string, string>,
          channels: campaign.channels as Array<"WHATSAPP" | "SMS" | "EMAIL">,
          idempotencyKey: `campaign:${campaign.id}:${c.contactId}`,
          priority: "BULK",
          now,
        },
        ctx.hub,
      );
    } catch (err) {
      const code = (err as { code?: string }).code ?? "SEND_ERROR";
      await moveEnrollment(tx, key, "FAILED", {}, code.slice(0, 60));
      return "SKIPPED";
    }
    const m = sent.message;
    if (m.status === "BLOCKED" || m.status === "SKIPPED") {
      const reasons = ((m.reasons as Array<{ reason: string }>) ?? []).map((r) => r.reason);
      const optedOut = reasons.length > 0 && reasons.every((r) => OPT_OUT_REASONS.has(r));
      await moveEnrollment(
        tx,
        key,
        optedOut ? "OPTED_OUT" : "SKIPPED",
        { messageId: m.id },
        reasons[0] ?? m.status,
      );
      return "SKIPPED";
    }
    await tx.outboundTouch.create({
      data: {
        organizationId: orgId,
        contactId: c.contactId,
        campaignId: campaign.id,
        channel: m.channel ?? "WHATSAPP",
        messageId: m.id,
        variant: c.variant,
        locale: m.locale,
        createdAt: now,
      },
    });
    await moveEnrollment(tx, key, "COMPLETED", {
      messageId: m.id,
      channel: m.channel,
      locale: m.locale,
    });
    return "SENT";
  });
}

async function requestCall(
  tx: TenantTx,
  orgId: string,
  campaign: Campaign,
  c: Claimed,
  key: EnrollmentKey,
  ctx: { number: PhoneNumber | null },
  now: Date,
): Promise<Outcome> {
  const number = ctx.number;
  if (!number) {
    await moveEnrollment(
      tx,
      key,
      "SCHEDULED",
      { nextAttemptAt: now, attempts: { decrement: 1 } },
      "NO_CALLER_ID",
    );
    return "WAITING";
  }
  // One AI call at a time per contact.
  const open = await tx.call.findFirst({
    where: {
      contactId: c.contactId,
      direction: "OUTBOUND",
      endedAt: null,
      status: { in: ["RINGING", "IN_PROGRESS"] },
    },
  });
  if (open) {
    await moveEnrollment(
      tx,
      key,
      "SCHEDULED",
      { nextAttemptAt: new Date(now.getTime() + 15 * 60_000), attempts: { decrement: 1 } },
      "CALL_IN_PROGRESS",
    );
    return "WAITING";
  }
  const decision = await canContact(tx, c.contactId, "CALL", campaign.purpose, now);
  if (!decision.allowed || !decision.address) {
    if (decision.reason === "QUIET_HOURS" || decision.reason === "AVOID_DAY") {
      const at = nextAllowedTime(
        new Date(now.getTime() + 60_000),
        await campaignWindow(tx, orgId, campaign),
      );
      await moveEnrollment(
        tx,
        key,
        at ? "SCHEDULED" : "SKIPPED",
        at ? { nextAttemptAt: at, attempts: { decrement: 1 } } : {},
        decision.reason,
      );
      return at ? "WAITING" : "SKIPPED";
    }
    await moveEnrollment(
      tx,
      key,
      OPT_OUT_REASONS.has(decision.reason) ? "OPTED_OUT" : "SKIPPED",
      {},
      decision.reason,
    );
    return "SKIPPED";
  }
  const enquiry = await tx.enquiry.findFirst({
    where: { contactId: c.contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
    orderBy: { createdAt: "desc" },
  });
  const callId = crypto.randomUUID();
  await tx.call.create({
    data: {
      id: callId,
      organizationId: orgId,
      direction: "OUTBOUND",
      mode: "PHONE",
      status: "RINGING",
      purpose: campaign.purpose,
      fromNumber: number.e164,
      toNumber: decision.address,
      phoneNumberId: number.id,
      contactId: c.contactId,
      enquiryId: enquiry?.id ?? null,
      roomName: `call-${callId}`,
    },
  });
  await tx.outboundTouch.create({
    data: {
      organizationId: orgId,
      contactId: c.contactId,
      campaignId: campaign.id,
      channel: "VOICE",
      callId,
      variant: c.variant,
      createdAt: now,
    },
  });
  await tx.campaignEnrollment.update({
    where: { id: c.id },
    data: { callId, channel: "VOICE" },
  });
  await emitEvent(tx, {
    type: "call.requested",
    organizationId: orgId,
    payload: { callId, requestedByUserId: null },
    actor: CAMPAIGN_ACTOR,
  });
  return "CALLED";
}

// ------------------------------------------------------------------ call results

/** What a campaign or journey call is for (used by the voice gateway to add the goal block). */
export async function outboundCallBrief(
  tx: TenantTx,
  callId: string,
): Promise<{
  goal: string;
  context: string | null;
  campaignId: string | null;
  allowedDays: number[] | null;
} | null> {
  const e = await tx.campaignEnrollment.findFirst({ where: { callId } });
  if (e) {
    const campaign = await tx.campaign.findUnique({ where: { id: e.campaignId } });
    if (campaign?.voiceGoal) {
      return {
        goal: campaign.voiceGoal,
        context: campaign.voiceContext,
        campaignId: campaign.id,
        allowedDays: campaign.allowedDays,
      };
    }
  }
  const j = await tx.journeyEnrollment.findFirst({ where: { callId } });
  if (j) {
    const step = j.waitingFor?.startsWith("CALL:") ? j.waitingFor.split(":")[2] : null;
    if (step) return { goal: step, context: null, campaignId: null, allowedDays: null };
  }
  return null;
}

/** How the call went, for the retry rules. */
export function callResultOf(call: {
  status: string;
  answeredAt: Date | null;
  failureReason: string | null;
  outcome: string | null;
}): CallResult {
  if (call.failureReason === "VOICEMAIL") return "VOICEMAIL";
  if (call.failureReason === "CALL_SCREENER") return "CALL_SCREENER";
  if (call.failureReason === "DONT_CALL") return "DONT_CALL";
  if (call.outcome === "WRONG_NUMBER") return "WRONG_NUMBER";
  if (call.status === "BUSY") return "BUSY";
  if (call.status === "NO_ANSWER") return "NO_ANSWER";
  if (call.status === "FAILED" && !call.answeredAt) return "FAILED";
  return "ANSWERED";
}

/** The call was never dialled because the gate closed right before dialling. */
export const NOT_DIALLED = "NOT_DIALLED";

/**
 * A campaign call ended (call.ended): the enrollment completes, waits for a retry inside the
 * window, fails after the attempt limit, or stops for good (don't call). Idempotent: only an
 * IN_PROGRESS enrollment holding this call is moved.
 */
export async function campaignCallEnded(tx: TenantTx, callId: string): Promise<string | null> {
  const e = await tx.campaignEnrollment.findFirst({
    where: { callId, status: "IN_PROGRESS" },
  });
  if (!e) return null;
  const [call, campaign, settings] = await Promise.all([
    tx.call.findUniqueOrThrow({ where: { id: callId } }),
    tx.campaign.findUniqueOrThrow({ where: { id: e.campaignId } }),
    outboundSettings(tx, e.organizationId),
  ]);
  const now = call.endedAt ?? new Date();
  if (call.failureReason?.startsWith(NOT_DIALLED)) {
    // The third check stopped it: wait for the next allowed time, the attempt does not count.
    // Measured on the company clock, the same clock the dialler checked (real time in production).
    const at = nextAllowedTime(
      await companyNowFor(tx, now),
      await campaignWindow(tx, e.organizationId, campaign),
    );
    await moveEnrollment(
      tx,
      e,
      at ? "SCHEDULED" : "SKIPPED",
      at ? { nextAttemptAt: at, attempts: { decrement: 1 } } : {},
      call.failureReason.slice(0, 60),
    );
    return "RESCHEDULED";
  }
  const result = callResultOf(call);
  const next = afterCallAttempt({
    result,
    attempts: e.attempts,
    maxAttempts: settings.maxCallAttempts,
    endedAt: now,
    retryGapMinutes: settings.retryGapMinutes,
  });
  if (next.status === "SCHEDULED") {
    // Retries also wait for the window.
    const at = nextAllowedTime(
      next.notBefore,
      await campaignWindow(tx, e.organizationId, campaign),
    );
    await moveEnrollment(
      tx,
      e,
      at ? "SCHEDULED" : "FAILED",
      at ? { nextAttemptAt: at } : {},
      at ? result : "NO_WINDOW",
    );
  } else if (next.status === "FAILED") {
    await moveEnrollment(tx, e, "FAILED", {}, next.reason);
  } else if (next.status === "OPTED_OUT") {
    await moveEnrollment(tx, e, "OPTED_OUT", {}, "DONT_CALL");
    await stopContactEverywhere(tx, e.contactId, "DONT_CALL");
  } else {
    await moveEnrollment(tx, e, "COMPLETED", {}, null);
  }
  return next.status;
}

/**
 * After-call work finished (call.after_call_done): a wrong number marks the phone invalid
 * (suppressed with reason WRONG_NUMBER) and fails the enrollment.
 */
export async function campaignAfterCall(
  tx: TenantTx,
  callId: string,
  outcome: string,
): Promise<boolean> {
  if (outcome !== "WRONG_NUMBER") return false;
  const call = await tx.call.findUnique({ where: { id: callId } });
  if (!call?.toNumber || !call.contactId) return false;
  const existing = await tx.suppression.findFirst({
    where: { kind: "PHONE", value: call.toNumber, liftedAt: null },
  });
  if (!existing) {
    await tx.suppression.create({
      data: {
        organizationId: call.organizationId,
        kind: "PHONE",
        value: call.toNumber,
        reason: "WRONG_NUMBER",
      },
    });
  }
  const e = await tx.campaignEnrollment.findFirst({
    where: { callId, status: { in: ["COMPLETED", "IN_PROGRESS"] } },
  });
  if (e) await moveEnrollment(tx, e, "FAILED", {}, "WRONG_NUMBER");
  return true;
}

/**
 * A contact asked not to be contacted (don't call, opted out, consent withdrawn for calls):
 * every open campaign enrollment of theirs stops as OPTED_OUT, and their journeys end.
 */
export async function stopContactEverywhere(
  tx: TenantTx,
  contactId: string,
  reason: string,
): Promise<number> {
  const open = await tx.campaignEnrollment.findMany({
    where: { contactId, status: { in: ["PENDING", "SCHEDULED"] } },
    select: { id: true, organizationId: true, campaignId: true, contactId: true, status: true },
  });
  let n = 0;
  for (const e of open) if (await moveEnrollment(tx, e, "OPTED_OUT", {}, reason)) n++;
  const journeys = await tx.journeyEnrollment.findMany({ where: { contactId, status: "ACTIVE" } });
  for (const j of journeys) {
    const done = await tx.journeyEnrollment.updateMany({
      where: { id: j.id, status: "ACTIVE" },
      data: { status: "EXITED", exitReason: "OPTED_OUT", finishedAt: new Date(), nextRunAt: null },
    });
    if (done.count) {
      await emitEvent(tx, {
        type: "journey.exited",
        organizationId: j.organizationId,
        payload: { journeyId: j.journeyId, enrollmentId: j.id, reason: "OPTED_OUT" },
        actor: CAMPAIGN_ACTOR,
      });
      n++;
    }
  }
  return n;
}

// ------------------------------------------------------------------ stuck enrollments

/**
 * Enrollments IN_PROGRESS for over 15 minutes with no live call go back to SCHEDULED (or FAILED
 * once the attempts are used up). Returns how many were released.
 */
export async function releaseStuckEnrollments(db: Db, limit = 200): Promise<number> {
  const rows = await db.prisma.$queryRaw<Array<{ organization_id: string; enrollment_id: string }>>`
    SELECT * FROM campaign_stuck_enrollments(${STUCK_MINUTES}::int, ${limit}::int)`;
  let released = 0;
  for (const r of rows) {
    released += await db.withOrg(r.organization_id, async (tx) => {
      const e = await tx.campaignEnrollment.findUnique({ where: { id: r.enrollment_id } });
      if (!e || e.status !== "IN_PROGRESS") return 0;
      const settings = await outboundSettings(tx, r.organization_id);
      const campaign = await tx.campaign.findUniqueOrThrow({ where: { id: e.campaignId } });
      if (e.callId) {
        const call = await tx.call.findUnique({ where: { id: e.callId } });
        if (call && !call.endedAt && ["RINGING", "IN_PROGRESS"].includes(call.status)) return 0;
      }
      const limitReached = campaign.channels.includes("VOICE")
        ? e.attempts >= settings.maxCallAttempts
        : e.attempts >= 3;
      const ok = await moveEnrollment(
        tx,
        e,
        limitReached ? "FAILED" : "SCHEDULED",
        limitReached ? {} : { nextAttemptAt: new Date() },
        "STUCK",
      );
      return ok ? 1 : 0;
    });
  }
  return released;
}

/** One page of the campaigns with work to do, by id after `after` (the worker visits all pages). */
export function activeCampaigns(db: Db, after: string | null = null, limit = 50) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; campaign_id: string }>>`
    SELECT * FROM campaigns_active(${after}::uuid, ${limit}::int)`;
}

/** Nightly reconciliation: stuck enrollments, campaigns past their end, late journeys (ids only). */
export function campaignReconciliationReport(db: Db, limit = 50) {
  return db.prisma.$queryRaw<
    Array<{ organization_id: string; item_id: string; problem: string }>
  >`SELECT organization_id, item_id, problem FROM campaign_reconciliation_report(${limit}::int)`;
}
