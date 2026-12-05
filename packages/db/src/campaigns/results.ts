import type { TenantTx } from "../client.ts";
import { outboundSettings } from "./gate.ts";

/**
 * Campaign and journey results (Prompt 7). Everything runs as the person looking, so the counts
 * only include records they may see (record scope, ADR 0014).
 *
 * Attribution is LAST TOUCH: a reply or a site visit counts for the campaign or journey that
 * last reached the contact in the N days before it (default 14), a booking in the N days before
 * it (default 60). A result with no touch in its window counts for nobody. The rule and the
 * windows are shown on the results page.
 */

export interface AttributionCounts {
  replies: number;
  visits: number;
  bookings: number;
}

export interface CampaignResults {
  statusCounts: Record<string, number>;
  channelCounts: Record<string, number>;
  byLocale: Array<{ locale: string; enrolled: number; completed: number; replies: number }>;
  byVariant: Array<{
    variant: string;
    enrolled: number;
    completed: number;
    replies: number;
    visits: number;
    bookings: number;
  }>;
  attributed: AttributionCounts;
  windows: { replyDays: number; bookingDays: number };
  calls: { placed: number; answered: number; minutes: number };
  /** Why contacts were skipped, failed or opted out: status -> reason -> contacts. */
  reasons: Record<string, Record<string, number>>;
  /** Campaign messages by their latest delivery status (SENT, DELIVERED, READ, FAILED...). */
  delivery: Record<string, number>;
  /** Estimated cost in paise, as strings (money travels as strings in JSON). */
  cost: { messages: string; telephony: string; speech: string; model: string; total: string };
}

type Source = { campaignId: string } | { journeyId: string };

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

/** Last-touch results per kind (and per variant/locale of the winning touch). */
async function attributed(tx: TenantTx, source: Source, replyDays: number, bookingDays: number) {
  const campaignId = "campaignId" in source ? source.campaignId : null;
  const journeyId = "journeyId" in source ? source.journeyId : null;
  return tx.$queryRaw<
    Array<{ kind: string; variant: string | null; locale: string | null; contacts: bigint }>
  >`
    WITH reached AS (
      SELECT DISTINCT contact_id FROM outbound_touches
       WHERE (${campaignId}::uuid IS NOT NULL AND campaign_id = ${campaignId}::uuid)
          OR (${journeyId}::uuid IS NOT NULL AND journey_id = ${journeyId}::uuid)
    ),
    results AS (
      SELECT 'REPLY' AS kind, m.contact_id, m.created_at AS at
        FROM messages m JOIN reached r ON r.contact_id = m.contact_id
       WHERE m.direction = 'INBOUND'
      UNION ALL
      SELECT 'VISIT', v.contact_id, v.created_at
        FROM site_visits v JOIN reached r ON r.contact_id = v.contact_id
      UNION ALL
      SELECT 'BOOKING', b.applicant_contact_ids[1], b.created_at
        FROM bookings b JOIN reached r ON r.contact_id = b.applicant_contact_ids[1]
    )
    SELECT res.kind, last.variant, last.locale, count(DISTINCT res.contact_id) AS contacts
      FROM results res
      CROSS JOIN LATERAL (
        SELECT t.campaign_id, t.journey_id, t.variant, t.locale
          FROM outbound_touches t
         WHERE t.contact_id = res.contact_id
           AND t.created_at <= res.at
           AND t.created_at >= res.at - make_interval(days =>
                 CASE WHEN res.kind = 'BOOKING' THEN ${bookingDays}::int ELSE ${replyDays}::int END)
         ORDER BY t.created_at DESC
         LIMIT 1
      ) last
     WHERE (${campaignId}::uuid IS NOT NULL AND last.campaign_id = ${campaignId}::uuid)
        OR (${journeyId}::uuid IS NOT NULL AND last.journey_id = ${journeyId}::uuid)
     GROUP BY res.kind, last.variant, last.locale`;
}

function sum(rows: Array<{ kind: string; contacts: bigint }>, kind: string) {
  return rows.filter((r) => r.kind === kind).reduce((a, r) => a + n(r.contacts), 0);
}

export async function campaignResults(
  tx: TenantTx,
  orgId: string,
  campaignId: string,
): Promise<CampaignResults> {
  const s = await outboundSettings(tx, orgId);
  const [status, channel, variant, locale, calls, attr, reasons, delivery, cost] =
    await Promise.all([
      tx.campaignEnrollment.groupBy({
        by: ["status"],
        where: { campaignId },
        _count: { _all: true },
      }),
      tx.campaignEnrollment.groupBy({
        by: ["channel"],
        where: { campaignId, channel: { not: null } },
        _count: { _all: true },
      }),
      tx.campaignEnrollment.groupBy({
        by: ["variant", "status"],
        where: { campaignId },
        _count: { _all: true },
      }),
      tx.campaignEnrollment.groupBy({
        by: ["locale", "status"],
        where: { campaignId },
        _count: { _all: true },
      }),
      tx.$queryRaw<Array<{ placed: bigint; answered: bigint; seconds: bigint | null }>>`
      SELECT count(*) AS placed,
             count(*) FILTER (WHERE k.answered_at IS NOT NULL) AS answered,
             COALESCE(SUM(EXTRACT(EPOCH FROM (k.ended_at - k.answered_at)))
                      FILTER (WHERE k.answered_at IS NOT NULL AND k.ended_at IS NOT NULL), 0)::bigint AS seconds
        FROM outbound_touches t JOIN calls k ON k.id = t.call_id
       WHERE t.campaign_id = ${campaignId}::uuid`,
      attributed(tx, { campaignId }, s.attributionReplyDays, s.attributionBookingDays),
      tx.campaignEnrollment.groupBy({
        by: ["status", "reason"],
        where: { campaignId, status: { in: ["SKIPPED", "FAILED", "OPTED_OUT"] } },
        _count: { _all: true },
      }),
      tx.$queryRaw<Array<{ status: string; messages: bigint }>>`
      SELECT m.status::text AS status, count(*) AS messages
        FROM outbound_touches t JOIN messages m ON m.id = t.message_id
       WHERE t.campaign_id = ${campaignId}::uuid
       GROUP BY m.status`,
      tx.$queryRaw<Array<{ messages: bigint; telephony: bigint; speech: bigint; model: bigint }>>`
      SELECT COALESCE(SUM(m.cost_estimate_minor), 0)::bigint AS messages,
             COALESCE(SUM(k.telephony_minor), 0)::bigint AS telephony,
             COALESCE(SUM(k.stt_minor + k.tts_minor), 0)::bigint AS speech,
             COALESCE(SUM(k.model_minor), 0)::bigint AS model
        FROM outbound_touches t
        LEFT JOIN messages m ON m.id = t.message_id
        LEFT JOIN calls k ON k.id = t.call_id
       WHERE t.campaign_id = ${campaignId}::uuid`,
    ]);

  const variants = new Map<string, CampaignResults["byVariant"][number]>();
  for (const r of variant) {
    const key = r.variant ?? "-";
    const v = variants.get(key) ?? {
      variant: key,
      enrolled: 0,
      completed: 0,
      replies: 0,
      visits: 0,
      bookings: 0,
    };
    v.enrolled += r._count._all;
    if (r.status === "COMPLETED") v.completed += r._count._all;
    variants.set(key, v);
  }
  const locales = new Map<string, CampaignResults["byLocale"][number]>();
  for (const r of locale) {
    const key = r.locale ?? "-";
    const l = locales.get(key) ?? { locale: key, enrolled: 0, completed: 0, replies: 0 };
    l.enrolled += r._count._all;
    if (r.status === "COMPLETED") l.completed += r._count._all;
    locales.set(key, l);
  }
  for (const a of attr) {
    const v = variants.get(a.variant ?? "-");
    if (v) {
      if (a.kind === "REPLY") v.replies += n(a.contacts);
      if (a.kind === "VISIT") v.visits += n(a.contacts);
      if (a.kind === "BOOKING") v.bookings += n(a.contacts);
    }
    const l = locales.get(a.locale ?? "-");
    if (l && a.kind === "REPLY") l.replies += n(a.contacts);
  }
  const c = calls[0];
  const byReason: Record<string, Record<string, number>> = {};
  for (const r of reasons) {
    const bucket = (byReason[r.status] ??= {});
    const key = r.reason ?? "-";
    bucket[key] = (bucket[key] ?? 0) + r._count._all;
  }
  const k = cost[0];
  const costs = {
    messages: BigInt(k?.messages ?? 0),
    telephony: BigInt(k?.telephony ?? 0),
    speech: BigInt(k?.speech ?? 0),
    model: BigInt(k?.model ?? 0),
  };
  return {
    statusCounts: Object.fromEntries(status.map((r) => [r.status, r._count._all])),
    channelCounts: Object.fromEntries(channel.map((r) => [r.channel ?? "-", r._count._all])),
    byLocale: [...locales.values()],
    byVariant: [...variants.values()].filter((v) => v.variant !== "-" || variants.size === 1),
    attributed: {
      replies: sum(attr, "REPLY"),
      visits: sum(attr, "VISIT"),
      bookings: sum(attr, "BOOKING"),
    },
    windows: { replyDays: s.attributionReplyDays, bookingDays: s.attributionBookingDays },
    calls: {
      placed: n(c?.placed),
      answered: n(c?.answered),
      minutes: Math.ceil(n(c?.seconds) / 60),
    },
    reasons: byReason,
    delivery: Object.fromEntries(delivery.map((d) => [d.status, n(d.messages)])),
    cost: {
      messages: costs.messages.toString(),
      telephony: costs.telephony.toString(),
      speech: costs.speech.toString(),
      model: costs.model.toString(),
      total: (costs.messages + costs.telephony + costs.speech + costs.model).toString(),
    },
  };
}

export interface JourneyResults {
  statusCounts: Record<string, number>;
  exitReasons: Record<string, number>;
  steps: Array<{ stepId: string; outcomes: Record<string, number> }>;
  attributed: AttributionCounts;
  windows: { replyDays: number; bookingDays: number };
}

export async function journeyResults(
  tx: TenantTx,
  orgId: string,
  journeyId: string,
): Promise<JourneyResults> {
  const s = await outboundSettings(tx, orgId);
  const [status, exits, steps, attr] = await Promise.all([
    tx.journeyEnrollment.groupBy({ by: ["status"], where: { journeyId }, _count: { _all: true } }),
    tx.journeyEnrollment.groupBy({
      by: ["exitReason"],
      where: { journeyId, exitReason: { not: null } },
      _count: { _all: true },
    }),
    tx.journeyStepRun.groupBy({
      by: ["stepId", "outcome"],
      where: { journeyId },
      _count: { _all: true },
    }),
    attributed(tx, { journeyId }, s.attributionReplyDays, s.attributionBookingDays),
  ]);
  const byStep = new Map<string, Record<string, number>>();
  for (const r of steps) {
    const o = byStep.get(r.stepId) ?? {};
    o[r.outcome] = (o[r.outcome] ?? 0) + r._count._all;
    byStep.set(r.stepId, o);
  }
  return {
    statusCounts: Object.fromEntries(status.map((r) => [r.status, r._count._all])),
    exitReasons: Object.fromEntries(exits.map((r) => [r.exitReason ?? "-", r._count._all])),
    steps: [...byStep.entries()].map(([stepId, outcomes]) => ({ stepId, outcomes })),
    attributed: {
      replies: sum(attr, "REPLY"),
      visits: sum(attr, "VISIT"),
      bookings: sum(attr, "BOOKING"),
    },
    windows: { replyDays: s.attributionReplyDays, bookingDays: s.attributionBookingDays },
  };
}

/** "+9198•••••210": enough to recognise a number in an export, not to call it. */
export function maskPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  if (e164.length < 9) return "•".repeat(e164.length);
  return `${e164.slice(0, 5)}•••••${e164.slice(-3)}`;
}
