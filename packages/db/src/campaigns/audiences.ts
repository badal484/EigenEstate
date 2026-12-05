import {
  type AudienceFilter,
  audienceFilterSchema,
  type ContactChannel,
  type ContactDecisionReason,
  nextAllowedTime,
} from "@eigen/shared";
import type { OutboundSettings, Prisma } from "@prisma/client";
import type { Db, TenantTx } from "../client.ts";
import { canContact, type DndRegistry } from "../crm/consent.ts";
import { companyWindow, outboundSettings } from "./gate.ts";

/** What the engine needs to know about an audience. */
export interface AudienceRef {
  id: string;
  kind: "FILTER" | "LIST";
  filter: unknown;
  createdByUserId: string;
}

/** Prisma filter for an audience: the same filters as the contact and enquiry lists. */
export function audienceWhere(filter: AudienceFilter): Prisma.ContactWhereInput {
  const f = audienceFilterSchema.parse(filter);
  const and: Prisma.ContactWhereInput[] = [{ mergedIntoId: null }];
  if (f.q) {
    and.push({
      OR: [
        { name: { contains: f.q, mode: "insensitive" } },
        { emails: { some: { email: { contains: f.q.toLowerCase() } } } },
      ],
    });
  }
  if (f.ownerUserId) and.push({ ownerUserId: f.ownerUserId });
  if (f.type) and.push({ types: { has: f.type } });
  if (f.source) and.push({ source: f.source });
  if (f.tag) and.push({ tags: { has: f.tag } });
  if (f.locale) and.push({ preferredLocale: f.locale });
  if (f.createdFrom) and.push({ createdAt: { gte: new Date(`${f.createdFrom}T00:00:00+05:30`) } });
  if (f.createdTo) {
    and.push({
      createdAt: { lt: new Date(Date.parse(`${f.createdTo}T00:00:00+05:30`) + 86_400_000) },
    });
  }
  if (f.inactiveSince) {
    and.push({ updatedAt: { lt: new Date(`${f.inactiveSince}T00:00:00+05:30`) } });
  }
  if (f.enquiryStatus || f.city) {
    and.push({
      enquiries: {
        some: {
          ...(f.enquiryStatus ? { status: f.enquiryStatus } : {}),
          ...(f.city ? { requirement: { path: ["cities"], array_contains: [f.city] } } : {}),
        },
      },
    });
  }
  return { AND: and };
}

function whereFor(audience: AudienceRef): Prisma.ContactWhereInput {
  return audience.kind === "LIST"
    ? { mergedIntoId: null, audienceMembers: { some: { audienceId: audience.id } } }
    : audienceWhere(audience.filter as AudienceFilter);
}

/**
 * Runs `fn` with the audience builder's own record scope: the database applies their record
 * visibility (ADR 0014) to every row, so an audience never holds a contact its builder cannot
 * see. If the builder left the company, the audience is empty (fail closed).
 */
async function asBuilder<T>(
  db: Db,
  orgId: string,
  audience: AudienceRef,
  empty: T,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  try {
    return await db.withMember({ orgId, userId: audience.createdByUserId }, fn);
  } catch {
    return empty;
  }
}

/** One page of the audience's contact ids (id order), as the builder sees them. */
export function audienceContactPage(
  db: Db,
  orgId: string,
  audience: AudienceRef,
  afterId: string | null,
  take: number,
): Promise<string[]> {
  return asBuilder(db, orgId, audience, [] as string[], async (tx) => {
    const rows = await tx.contact.findMany({
      where: { AND: [whereFor(audience), afterId ? { id: { gt: afterId } } : {}] },
      select: { id: true },
      orderBy: { id: "asc" },
      take,
    });
    return rows.map((r) => r.id);
  });
}

export function audienceSize(db: Db, orgId: string, audience: AudienceRef): Promise<number> {
  return asBuilder(db, orgId, audience, 0, (tx) => tx.contact.count({ where: whereFor(audience) }));
}

/** Is this contact still in the audience? (A live filter is checked again before each step.) */
export function stillInAudience(
  db: Db,
  orgId: string,
  audience: AudienceRef,
  contactId: string,
): Promise<boolean> {
  return asBuilder(db, orgId, audience, false, async (tx) => {
    return (
      (await tx.contact.count({ where: { AND: [whereFor(audience), { id: contactId }] } })) > 0
    );
  });
}

/**
 * Which of these contacts are in the audience right now (one query for a batch). The live
 * filter is checked again for every claimed batch, just before the contacts are messaged.
 */
export async function audienceMembersAmong(
  db: Db,
  orgId: string,
  audience: AudienceRef,
  contactIds: readonly string[],
): Promise<Set<string>> {
  if (!contactIds.length) return new Set();
  return asBuilder(db, orgId, audience, new Set<string>(), async (tx) => {
    const rows = await tx.contact.findMany({
      where: { AND: [whereFor(audience), { id: { in: [...contactIds] } }] },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  });
}

export type ExclusionReason =
  "NOT_IN_AUDIENCE" | "OPTED_OUT" | "ACTIVE_DEAL" | "RECENTLY_CONTACTED" | "EXCLUDED_AUDIENCE";

/**
 * Why a contact is left out before any channel check (or null): opted out of everything, an
 * open deal in a stage the company excludes, reached by another campaign in the last N days,
 * or in an excluded audience.
 */
export async function exclusionReason(
  db: Db,
  tx: TenantTx,
  orgId: string,
  input: {
    contactId: string;
    campaignId: string | null;
    excludeAudiences: AudienceRef[];
    now: Date;
    /** Already known members of the excluded audiences (a batch), instead of asking per contact. */
    excludedIds?: ReadonlySet<string>;
    settings?: OutboundSettings;
  },
): Promise<ExclusionReason | null> {
  const settings = input.settings ?? (await outboundSettings(tx, orgId));
  const contact = await tx.contact.findUnique({
    where: { id: input.contactId },
    select: { optedOutAll: true, mergedIntoId: true },
  });
  if (!contact || contact.mergedIntoId) return "NOT_IN_AUDIENCE";
  if (contact.optedOutAll) return "OPTED_OUT";
  if (settings.excludedDealStageIds.length) {
    const open = await tx.deal.count({
      where: {
        contacts: { some: { contactId: input.contactId } },
        stageId: { in: settings.excludedDealStageIds },
      },
    });
    if (open) return "ACTIVE_DEAL";
  }
  if (settings.recentContactDays > 0) {
    const since = new Date(input.now.getTime() - settings.recentContactDays * 86_400_000);
    const recent = await tx.outboundTouch.count({
      where: {
        contactId: input.contactId,
        campaignId: input.campaignId ? { not: input.campaignId } : { not: null },
        createdAt: { gte: since },
      },
    });
    if (recent) return "RECENTLY_CONTACTED";
  }
  if (input.excludedIds) {
    if (input.excludedIds.has(input.contactId)) return "EXCLUDED_AUDIENCE";
  } else {
    for (const a of input.excludeAudiences) {
      if (await stillInAudience(db, orgId, a, input.contactId)) return "EXCLUDED_AUDIENCE";
    }
  }
  return null;
}

export const campaignChannelToContact = (c: string): ContactChannel =>
  (c === "VOICE" ? "CALL" : c) as ContactChannel;

export interface EligibilityResult {
  audienceSize: number;
  checkedAt: string;
  channels: Array<{ channel: string; eligible: number; blocked: Record<string, number> }>;
  reachable: number;
  sample: Array<{ contactId: string; name: string; results: Record<string, string> }>;
  truncated: boolean;
}

/** The preview checks at most this many contacts (counts above it are not exact). */
export const ELIGIBILITY_LIMIT = 5_000;

/**
 * Eligibility preview: for every contact of the audience (in the builder's scope), the
 * exclusions and then canContact for each channel, judged at the campaign's first allowed time
 * (so the preview does not show everyone as "quiet hours" when opened at night). Counts per
 * channel and reason, and a sample of 20 with their individual results.
 */
export async function eligibilityPreview(
  db: Db,
  orgId: string,
  input: {
    audience: AudienceRef;
    excludeAudiences: AudienceRef[];
    channels: string[];
    purpose: "MARKETING" | "SERVICE";
    campaignId: string | null;
    startAt: Date;
    allowedDays: readonly number[];
    dnd?: DndRegistry;
  },
): Promise<EligibilityResult> {
  const at = await db.withOrg(orgId, async (tx) => {
    const w = await companyWindow(tx, orgId);
    const days = w.days.filter((d) => input.allowedDays.includes(d));
    return nextAllowedTime(input.startAt, { ...w, days }) ?? input.startAt;
  });
  const size = await audienceSize(db, orgId, input.audience);
  const blocked = new Map<string, Record<string, number>>();
  const eligible = new Map<string, number>();
  for (const c of input.channels) {
    blocked.set(c, {});
    eligible.set(c, 0);
  }
  const sample: EligibilityResult["sample"] = [];
  let reachable = 0;
  let checked = 0;
  let after: string | null = null;
  while (checked < ELIGIBILITY_LIMIT) {
    const ids = await audienceContactPage(db, orgId, input.audience, after, 250);
    if (!ids.length) break;
    after = ids[ids.length - 1]!;
    await db.withOrg(orgId, async (tx) => {
      for (const contactId of ids) {
        if (checked >= ELIGIBILITY_LIMIT) break;
        checked++;
        const results: Record<string, string> = {};
        const excluded = await exclusionReason(db, tx, orgId, {
          contactId,
          campaignId: input.campaignId,
          excludeAudiences: input.excludeAudiences,
          now: at,
        });
        let any = false;
        for (const channel of input.channels) {
          let reason: string = excluded ?? "OK";
          if (!excluded) {
            const d = await canContact(
              tx,
              contactId,
              campaignChannelToContact(channel),
              input.purpose,
              at,
              { dnd: input.dnd },
            );
            reason = d.allowed ? "OK" : (d.reason as ContactDecisionReason);
          }
          results[channel] = reason;
          if (reason === "OK") {
            eligible.set(channel, (eligible.get(channel) ?? 0) + 1);
            any = true;
          } else {
            const b = blocked.get(channel)!;
            b[reason] = (b[reason] ?? 0) + 1;
          }
        }
        if (any) reachable++;
        if (sample.length < 20) {
          const contact = await tx.contact.findUnique({
            where: { id: contactId },
            select: { name: true },
          });
          sample.push({ contactId, name: contact?.name ?? "", results });
        }
      }
    });
  }
  return {
    audienceSize: size,
    checkedAt: at.toISOString(),
    channels: input.channels.map((channel) => ({
      channel,
      eligible: eligible.get(channel) ?? 0,
      blocked: blocked.get(channel) ?? {},
    })),
    reachable,
    sample,
    truncated: size > checked,
  };
}
