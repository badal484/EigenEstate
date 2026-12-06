/**
 * Proactive alerts: the health job reads signals the product already keeps (connections, webhooks,
 * templates, blocked messages, campaigns, calls, documents, billing, the outbox, the advisor) for
 * one company, then keeps exactly one OPEN alert per problem: opened once, updated while it lasts,
 * resolved automatically when it clears. Runs in the company's system context (worker).
 */
import {
  ALERT_RULES,
  ALERT_TITLES,
  type AlertKind,
  alertDedupeKey,
  type AlertSignal,
  planAlerts,
} from "@eigen/shared";
import type { Prisma } from "@prisma/client";
import type { TenantTx } from "../client.ts";
import { emitEvent, SYSTEM_ACTOR } from "../outbox.ts";
import { walletBalance } from "../billing/wallet.ts";
import { createTicket } from "./tickets.ts";

const HOUR = 3_600_000;

/** Reads this company's health signals now. Each is a fact, never a guess. */
export async function collectSignals(
  tx: TenantTx,
  orgId: string,
  now = new Date(),
): Promise<AlertSignal[]> {
  const signals: AlertSignal[] = [];
  const day = new Date(now.getTime() - 24 * HOUR);

  const connections = await tx.channelConnection.findMany({
    where: { status: { not: "DISCONNECTED" } },
  });
  for (const c of connections) {
    if (c.circuitState === "OPEN") {
      signals.push({
        kind: "CIRCUIT_OPEN",
        subject: c.id,
        facts: {
          channel: c.channel,
          connection: c.name,
          lastError: c.lastError,
          pausedUntil: c.pausedUntil?.toISOString() ?? null,
        },
      });
    }
    if (
      c.channel === "WHATSAPP" &&
      c.qualityRating &&
      ["RED", "LOW"].includes(c.qualityRating.toUpperCase())
    ) {
      signals.push({
        kind: "WHATSAPP_QUALITY",
        subject: c.id,
        facts: { connection: c.name, quality: c.qualityRating },
      });
    }
  }
  const failedHooks = await tx.webhookEvent.groupBy({
    by: ["connectionId"],
    where: { status: "FAILED", receivedAt: { gte: day } },
    _count: { _all: true },
  });
  for (const h of failedHooks) {
    if (h._count._all >= 5)
      signals.push({
        kind: "WEBHOOK_FAILURES",
        subject: h.connectionId,
        facts: { failedLast24h: h._count._all },
      });
  }
  const rejected = await tx.templateVersion.findMany({
    where: { status: "REJECTED", updatedAt: { gte: new Date(now.getTime() - 30 * 24 * HOUR) } },
    include: { template: true },
  });
  for (const v of rejected) {
    // Resolved when a newer version of the same template and channel is approved.
    const newer = await tx.templateVersion.findFirst({
      where: {
        templateId: v.templateId,
        channel: v.channel,
        locale: v.locale,
        version: { gt: v.version },
        status: "APPROVED",
      },
    });
    if (!newer) {
      signals.push({
        kind: "TEMPLATE_REJECTED",
        subject: v.id,
        facts: {
          template: v.template.key,
          channel: v.channel,
          locale: v.locale,
          reason: v.rejectionReason,
        },
      });
    }
  }
  const dlt = await tx.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*) AS n FROM messages m
     WHERE m.status IN ('BLOCKED', 'FAILED') AND m.created_at >= ${day}
       AND m.reasons::text LIKE '%DLT%'`;
  if (Number(dlt[0]?.n ?? 0) > 0)
    signals.push({
      kind: "DLT_MISMATCH",
      subject: null,
      facts: { messagesLast24h: Number(dlt[0]!.n) },
    });

  const paused = await tx.campaign.findMany({
    where: { status: "PAUSED", pausedReason: { not: null } },
  });
  for (const c of paused) {
    if (c.pausedReason === "NO_CALLER_ID") {
      signals.push({ kind: "NO_CALLER_ID", subject: c.id, facts: { campaign: c.name } });
    } else if (
      [
        "BUDGET_REACHED",
        "COMPLAINTS",
        "FAILURES_HIGH",
        "OPT_OUTS_HIGH",
        "QUALITY_DROPPED",
      ].includes(c.pausedReason!)
    ) {
      signals.push({
        kind: "CAMPAIGN_AUTO_PAUSED",
        subject: c.id,
        facts: { campaign: c.name, reason: c.pausedReason },
      });
    }
  }
  const calls = await tx.call.groupBy({
    by: ["status"],
    where: { direction: "OUTBOUND", testMode: false, startedAt: { gte: day } },
    _count: { _all: true },
  });
  const totalCalls = calls.reduce((n, c) => n + c._count._all, 0);
  const failedCalls = calls
    .filter((c) => c.status === "FAILED")
    .reduce((n, c) => n + c._count._all, 0);
  if (totalCalls >= 10 && failedCalls * 2 >= totalCalls) {
    signals.push({
      kind: "CALL_FAILURE_SPIKE",
      subject: null,
      facts: { callsLast24h: totalCalls, failed: failedCalls },
    });
  }
  const slow = await tx.$queryRaw<Array<{ n: bigint; avg: number | null }>>`
    SELECT count(*) AS n, avg(t.total_ms)::float AS avg FROM call_turns t
     WHERE t.total_ms IS NOT NULL AND t.created_at >= ${day}`;
  if (Number(slow[0]?.n ?? 0) >= 20 && (slow[0]?.avg ?? 0) > 1500) {
    signals.push({
      kind: "VOICE_SLOW",
      subject: null,
      facts: { averageMs: Math.round(slow[0]!.avg!), turns: Number(slow[0]!.n) },
    });
  }
  const scanWait = await tx.document.count({
    where: { status: "PENDING_SCAN", createdAt: { lt: new Date(now.getTime() - 0.5 * HOUR) } },
  });
  if (scanWait > 0)
    signals.push({ kind: "SCANNER_DOWN", subject: null, facts: { waiting: scanWait } });
  const stuck = await tx.document.count({
    where: { status: "PROCESSING", updatedAt: { lt: new Date(now.getTime() - 2 * HOUR) } },
  });
  if (stuck > 0) signals.push({ kind: "DOCUMENT_STUCK", subject: null, facts: { waiting: stuck } });

  const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
  if (account) {
    const config = await tx.platformBillingConfig.findFirst();
    const balance = await walletBalance(tx, orgId);
    if (config && balance < config.lowBalanceMinor) {
      signals.push({
        kind: "WALLET_LOW",
        subject: null,
        facts: { balanceMinor: balance.toString() },
      });
    }
    if (account.status === "PAST_DUE" || account.status === "RESTRICTED") {
      signals.push({
        kind: "INVOICE_UNPAID",
        subject: null,
        facts: {
          status: account.status,
          since: account.pastDueSince?.toISOString().slice(0, 10) ?? null,
        },
      });
    }
  }
  const failedEvents = await tx.outboxEvent.count({
    where: { status: "FAILED", createdAt: { gte: new Date(now.getTime() - 7 * 24 * HOUR) } },
  });
  if (failedEvents > 0)
    signals.push({ kind: "NIGHTLY_CHECK_DIFF", subject: null, facts: { failedEvents } });

  const turns = await tx.advisorTurn.groupBy({
    by: ["grounding"],
    where: { createdAt: { gte: new Date(now.getTime() - 7 * 24 * HOUR) } },
    _count: { _all: true },
  });
  const checked = turns
    .filter((t) => t.grounding !== "NOT_NEEDED")
    .reduce((n, t) => n + t._count._all, 0);
  const failed = turns
    .filter((t) => t.grounding === "FAILED")
    .reduce((n, t) => n + t._count._all, 0);
  if (checked >= 20 && failed * 10 >= checked) {
    signals.push({
      kind: "GROUNDING_FAILURES",
      subject: null,
      facts: { checkedLast7d: checked, failed },
    });
  }
  return signals;
}

/**
 * Applies this run's signals: one open alert per problem (database unique index), updated while
 * it lasts and resolved when it clears. Serious problems open a ticket once, with the facts.
 */
export async function reconcileAlerts(
  tx: TenantTx,
  orgId: string,
  signals: readonly AlertSignal[],
  now = new Date(),
): Promise<{ opened: number; updated: number; resolved: number }> {
  const open = await tx.proactiveAlert.findMany({ where: { status: "OPEN" } });
  const plan = planAlerts(open, signals);
  for (const { id, signal } of plan.update) {
    await tx.proactiveAlert.update({
      where: { id },
      data: {
        facts: signal.facts as Prisma.InputJsonValue,
        lastSeenAt: now,
        occurrences: { increment: 1 },
      },
    });
  }
  for (const signal of plan.open) {
    const rule = ALERT_RULES[signal.kind];
    const created = await tx.proactiveAlert.createManyAndReturn({
      data: {
        organizationId: orgId,
        kind: signal.kind,
        dedupeKey: alertDedupeKey(signal.kind, signal.subject),
        severity: rule.severity,
        facts: signal.facts as Prisma.InputJsonValue,
        fixLink: rule.fixLink,
        permission: rule.permission,
        firstSeenAt: now,
        lastSeenAt: now,
      },
      skipDuplicates: true,
    });
    const alert = created[0];
    if (!alert) continue;
    await emitEvent(tx, {
      type: "proactive_alert.opened",
      organizationId: orgId,
      payload: { alertId: alert.id, kind: signal.kind, severity: rule.severity },
      actor: SYSTEM_ACTOR,
      entity: { type: "proactive_alert", id: alert.id },
    });
    if (rule.openTicket) {
      const ticket = await createTicket(tx, {
        orgId,
        subject: ALERT_TITLES[signal.kind as AlertKind].en,
        body: `Found automatically by the health check.\n\n${JSON.stringify(signal.facts, null, 2)}`,
        category: "OUTAGE",
        priority: "HIGH",
        source: "PROACTIVE",
        requesterUserId: null,
        diagnosis: { kind: signal.kind, facts: signal.facts } as Prisma.InputJsonValue,
        proactiveAlertId: alert.id,
        actor: SYSTEM_ACTOR,
        now,
      });
      await tx.proactiveAlert.update({ where: { id: alert.id }, data: { ticketId: ticket.id } });
    }
  }
  for (const id of plan.resolve) {
    const done = await tx.proactiveAlert.updateMany({
      where: { id, status: "OPEN" },
      data: { status: "RESOLVED", resolvedAt: now },
    });
    if (done.count) {
      const a = open.find((x) => x.id === id)!;
      await emitEvent(tx, {
        type: "proactive_alert.resolved",
        organizationId: orgId,
        payload: { alertId: id, kind: a.kind },
        actor: SYSTEM_ACTOR,
        entity: { type: "proactive_alert", id },
      });
    }
  }
  return { opened: plan.open.length, updated: plan.update.length, resolved: plan.resolve.length };
}
