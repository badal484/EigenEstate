import {
  CONTACT_CHANNELS,
  type ContactChannel,
  type ContactDecision,
  type ContactPurpose,
  DEFAULT_CONTACT_RULES,
  type ContactRules,
  decideContact,
  devCallsAnyHour,
  type DndStatus,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { CrmError } from "./errors.ts";

/**
 * National do-not-disturb (DND / NCPR) registry. A real provider is connected later
 * (Prompt 4 or 14); until then the "not configured" registry answers NOT_CHECKED, which
 * blocks MARKETING calls and SMS (the safe default).
 */
export interface DndRegistry {
  readonly name: string;
  check(e164: string): Promise<DndStatus>;
}
export const notConfiguredDndRegistry: DndRegistry = {
  name: "not-configured",
  check: async () => "NOT_CHECKED",
};
/** A stored registry result is trusted for this long. */
export const DND_CHECK_VALID_DAYS = 30;

export async function recordConsent(
  tx: TenantTx,
  orgId: string,
  input: {
    contactId: string;
    channel: ContactChannel;
    purpose: ContactPurpose;
    status: "GRANTED" | "WITHDRAWN";
    source: string;
    evidence: string;
    recordedAt?: Date;
  },
  actor: EventActor,
) {
  const contact = await tx.contact.findUnique({ where: { id: input.contactId } });
  if (!contact) throw new CrmError("NOT_FOUND");
  if (contact.mergedIntoId) throw new CrmError("CONTACT_MERGED");
  const record = await tx.consentRecord.create({
    data: {
      organizationId: orgId,
      contactId: input.contactId,
      channel: input.channel,
      purpose: input.purpose,
      status: input.status,
      source: input.source,
      evidence: input.evidence,
      recordedAt: input.recordedAt ?? new Date(),
      recordedByUserId: actor.userId ?? null,
    },
  });
  // createMany: no RETURNING (the advisor may write activities but never read them).
  await tx.activity.createMany({
    data: {
      organizationId: orgId,
      type: "CONSENT",
      contactId: input.contactId,
      channel: input.channel,
      purpose: input.purpose,
      metadata: { consentId: record.id, status: input.status },
      actorUserId: actor.userId ?? null,
    },
  });
  await emitEvent(tx, {
    type: input.status === "GRANTED" ? "consent.granted" : "consent.withdrawn",
    organizationId: orgId,
    payload: {
      consentId: record.id,
      contactId: input.contactId,
      channel: input.channel,
      purpose: input.purpose,
    },
    actor,
    entity: { type: "contact", id: input.contactId },
  });
  return record;
}

/** The source written on consent granted by the "Leads we add are consented" setting. */
export const CONSENT_ON_ADD_SOURCE = "Company confirmed (leads we add are consented)";

/**
 * "Leads we add are consented" (ADR 0072): when the company turned it on, a NEW contact gets
 * call, WhatsApp, SMS and email consent for service and marketing, recorded through
 * `recordConsent` like any other (append-only, withdrawable at once). The evidence names who
 * turned the setting on and when, and how the contact was added. Returns whether it granted.
 * Everything else in `canContact` still applies: opt-out, suppression, DND, quiet hours.
 */
export async function grantConsentOnAdd(
  tx: TenantTx,
  orgId: string,
  contactId: string,
  addedVia: string,
  actor: EventActor,
): Promise<boolean> {
  const s = await tx.crmSettings.findFirst({
    select: { consentOnAdd: true, consentOnAddByUserId: true, consentOnAddAt: true },
  });
  if (!s?.consentOnAdd) return false;
  const when = s.consentOnAddAt?.toISOString().slice(0, 10) ?? "unknown date";
  const evidence =
    `Company setting "Leads we add are consented" turned on by user ` +
    `${s.consentOnAddByUserId ?? "unknown"} on ${when}; contact added via ${addedVia}.`;
  for (const purpose of ["SERVICE", "MARKETING"] as const) {
    for (const channel of CONTACT_CHANNELS) {
      await recordConsent(
        tx,
        orgId,
        { contactId, channel, purpose, status: "GRANTED", source: CONSENT_ON_ADD_SOURCE, evidence },
        actor,
      );
    }
  }
  return true;
}

export async function contactRules(tx: TenantTx): Promise<ContactRules> {
  const s = await tx.crmSettings.findFirst();
  if (!s) return DEFAULT_CONTACT_RULES;
  return {
    quietEndsMinute: s.quietEndsMinute,
    quietStartsMinute: s.quietStartsMinute,
    avoidDays: s.avoidDays,
    maxMarketingPerWeek: s.maxMarketingPerWeek,
    timeZone: DEFAULT_TIMEZONE_IN,
  };
}
const DEFAULT_TIMEZONE_IN = "Asia/Kolkata";

export interface CanContactResult extends ContactDecision {
  contactId: string;
  channel: ContactChannel;
  purpose: ContactPurpose;
  /** The phone or email that would be used (null if none). */
  address: string | null;
}

/**
 * THE contact-permission check. Every module that calls, messages or emails a customer
 * (notification hub, AI advisor, voice agent, campaigns) must call this first and respect
 * the answer. It reads consent, suppression, opt-out, quiet hours, avoided days, the weekly
 * marketing limit and the DND registry.
 */
export async function canContact(
  tx: TenantTx,
  contactId: string,
  channel: ContactChannel,
  purpose: ContactPurpose,
  at: Date = new Date(),
  options: { dnd?: DndRegistry } = {},
): Promise<CanContactResult> {
  let contact = await tx.contact.findUnique({
    where: { id: contactId },
    include: { phones: true, emails: true },
  });
  if (!contact) throw new CrmError("NOT_FOUND");
  if (contact.mergedIntoId) {
    contact = await tx.contact.findUnique({
      where: { id: contact.mergedIntoId },
      include: { phones: true, emails: true },
    });
    if (!contact) throw new CrmError("NOT_FOUND");
  }
  const phone = contact.phones.find((p) => p.isPrimary)?.e164 ?? contact.phones[0]?.e164 ?? null;
  const email = contact.emails.find((e) => e.isPrimary)?.email ?? contact.emails[0]?.email ?? null;
  const address = channel === "EMAIL" ? email : phone;

  const suppressed = address
    ? (await tx.suppression.count({
        where: { kind: channel === "EMAIL" ? "EMAIL" : "PHONE", value: address, liftedAt: null },
      })) > 0
    : false;
  const latest = await tx.consentRecord.findFirst({
    where: { contactId: contact.id, channel, purpose },
    orderBy: [{ recordedAt: "desc" }, { createdAt: "desc" }],
  });
  const weekAgo = new Date(at.getTime() - 7 * 86_400_000);
  const marketingSentLast7Days =
    purpose === "MARKETING"
      ? await tx.activity.count({
          where: {
            contactId: contact.id,
            purpose: "MARKETING",
            type: { in: ["MESSAGE_SENT", "AUTOMATED_CALL"] },
            occurredAt: { gte: weekAgo, lte: at },
          },
        })
      : 0;

  let dnd: DndStatus = "NOT_CHECKED";
  if (purpose === "MARKETING" && (channel === "CALL" || channel === "SMS") && phone) {
    const stored = await tx.dndCheck.findFirst({
      where: {
        e164: phone,
        checkedAt: { gte: new Date(at.getTime() - DND_CHECK_VALID_DAYS * 86_400_000) },
      },
      orderBy: { checkedAt: "desc" },
    });
    if (stored) dnd = stored.status;
    else {
      const registry = options.dnd ?? notConfiguredDndRegistry;
      dnd = await registry.check(phone);
      if (dnd !== "NOT_CHECKED") {
        await tx.dndCheck.create({
          data: {
            organizationId: contact.organizationId,
            e164: phone,
            status: dnd,
            provider: registry.name,
            checkedAt: new Date(),
          },
        });
      }
    }
  }

  const facts = {
    optedOutOfEverything: contact.optedOutAll,
    address,
    suppressed,
    latestConsent: latest?.status ?? null,
    marketingSentLast7Days,
    dnd,
  };
  const rules = await contactRules(tx);
  let decision = decideContact(channel, purpose, at, facts, rules);
  if (
    !decision.allowed &&
    channel === "CALL" &&
    (decision.reason === "QUIET_HOURS" || decision.reason === "AVOID_DAY") &&
    devCallsAnyHour()
  ) {
    // Local testing only (never in production): judge the call as if it were midday on a
    // normal day, so every other rule (consent, opt-out, suppression, DND) still applies.
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: rules.timeZone }).format(at);
    const midday = new Date(`${day}T12:00:00+05:30`);
    decision = decideContact(channel, purpose, midday, facts, { ...rules, avoidDays: [] });
  }
  return { ...decision, contactId: contact.id, channel, purpose, address };
}
