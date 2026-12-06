/**
 * The Help assistant's diagnostic tools. READ-ONLY: each runs inside the asking person's own
 * company context (withMember), so the database applies company isolation and their record
 * scope, and each checks the permission its data needs. They return facts and the screen with
 * the fix; they never change anything.
 */
import { hasPermission, type MembershipRole, type Permission, reasonMeaning } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { walletBalance } from "../billing/wallet.ts";

export const DIAGNOSTIC_TOOLS = [
  "why_was_message_not_sent",
  "why_is_campaign_paused",
  "call_problem",
  "document_stuck",
  "whatsapp_health",
  "billing_status",
  "integration_health",
] as const;
export type DiagnosticTool = (typeof DIAGNOSTIC_TOOLS)[number];

/** The permission each tool's data needs (on top of the database's record scope). */
export const DIAGNOSTIC_PERMISSION: Record<DiagnosticTool, Permission> = {
  why_was_message_not_sent: "messages.view",
  why_is_campaign_paused: "campaigns.view",
  call_problem: "voice.calls.view",
  document_stuck: "documents.view",
  whatsapp_health: "messages.view",
  billing_status: "billing.view",
  integration_health: "channels.manage",
};

export interface DiagnosticResult {
  /** False when the person's role may not see this; nothing else is returned. */
  allowed: boolean;
  found: boolean;
  facts: Record<string, unknown>;
  links: Array<{ label: string; href: string }>;
}

const denied: DiagnosticResult = { allowed: false, found: false, facts: {}, links: [] };
const none = (facts: Record<string, unknown> = {}): DiagnosticResult => ({
  allowed: true,
  found: false,
  facts,
  links: [],
});
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export interface DiagnosticInput {
  /** A specific record, when the person named one (message, campaign, call or document id). */
  id?: string;
  /** A customer the person asked about (name or part of a phone number). */
  contactQuery?: string;
}

/** Runs one tool for a person; the caller passes their role (the matrix decides access). */
export async function runDiagnostic(
  tx: TenantTx,
  input: {
    orgId: string;
    role: MembershipRole;
    tool: DiagnosticTool;
    args: DiagnosticInput;
    now?: Date;
  },
): Promise<DiagnosticResult> {
  if (!hasPermission(input.role, DIAGNOSTIC_PERMISSION[input.tool])) return denied;
  const now = input.now ?? new Date();
  switch (input.tool) {
    case "why_was_message_not_sent":
      return messageNotSent(tx, input.args);
    case "why_is_campaign_paused":
      return campaignPaused(tx, input.args);
    case "call_problem":
      return callProblem(tx, input.args);
    case "document_stuck":
      return documentStuck(tx, input.args);
    case "whatsapp_health":
      return whatsappHealth(tx);
    case "billing_status":
      return billingStatus(tx, input.orgId);
    case "integration_health":
      return integrationHealth(tx, now);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function contactIds(tx: TenantTx, query: string | undefined): Promise<string[] | null> {
  if (!query?.trim()) return null;
  const q = query.trim();
  const digits = q.replace(/\D/g, "");
  const contacts = await tx.contact.findMany({
    where:
      digits.length >= 4
        ? { phones: { some: { e164: { contains: digits.slice(-10) } } } }
        : { name: { contains: q, mode: "insensitive" } },
    select: { id: true },
    take: 5,
  });
  return contacts.map((c) => c.id);
}

async function messageNotSent(tx: TenantTx, args: DiagnosticInput): Promise<DiagnosticResult> {
  const ids = await contactIds(tx, args.contactQuery);
  const message = await tx.message.findFirst({
    where: {
      ...(args.id && UUID.test(args.id) ? { id: args.id } : {}),
      ...(ids ? { contactId: { in: ids } } : {}),
      recipientType: "CONTACT",
      status: { in: ["BLOCKED", "FAILED", "SKIPPED", "QUEUED", "SCHEDULED"] },
    },
    orderBy: { createdAt: "desc" },
    include: { statusEvents: { orderBy: { occurredAt: "asc" } } },
  });
  if (!message) return none({ searchedFor: args.contactQuery ?? args.id ?? "latest" });
  const reasons = Array.isArray(message.reasons)
    ? (message.reasons as Array<{ reason?: string; detail?: string }>)
    : [];
  const codes = [
    ...new Set(
      [
        ...reasons.map((r) => r.reason ?? ""),
        ...message.statusEvents.map((e) => e.detail ?? ""),
      ].filter((c) => /^[A-Z][A-Z_]{2,}$/.test(c)),
    ),
  ];
  const meanings = codes.map((c) => reasonMeaning(c));
  return {
    allowed: true,
    found: true,
    facts: {
      messageId: message.id,
      channel: message.channel,
      purpose: message.purpose,
      template: message.templateKey,
      status: message.status,
      createdAt: iso(message.createdAt),
      timeline: message.statusEvents.map((e) => ({
        status: e.status,
        detail: e.detail,
        at: iso(e.occurredAt),
      })),
      reasons: meanings.map((m) => ({ code: m.code, meaning: m.en, meaningHi: m.hi })),
    },
    links: [
      { label: "message", href: `/messages/${message.id}` },
      ...meanings.filter((m) => m.fix).map((m) => ({ label: `fix:${m.code}`, href: m.fix! })),
    ],
  };
}

async function campaignPaused(tx: TenantTx, args: DiagnosticInput): Promise<DiagnosticResult> {
  const campaign = await tx.campaign.findFirst({
    where:
      args.id && UUID.test(args.id)
        ? { id: args.id }
        : { status: { in: ["PAUSED", "RUNNING", "SCHEDULED"] } },
    orderBy: { updatedAt: "desc" },
  });
  if (!campaign) return none();
  const settings = await tx.outboundSettings.findFirst();
  const fix =
    campaign.pausedReason === "NO_CALLER_ID"
      ? "/settings/voice/numbers"
      : campaign.pausedReason === "BUDGET_REACHED"
        ? `/campaigns/${campaign.id}/edit`
        : `/campaigns/${campaign.id}`;
  return {
    allowed: true,
    found: true,
    facts: {
      campaign: campaign.name,
      status: campaign.status,
      pausedReason: campaign.pausedReason,
      budgetMinor: campaign.budgetMinor?.toString() ?? null,
      spentMinor: campaign.spentMinor.toString(),
      allowedDays: campaign.allowedDays,
      stopAllOutbound: settings?.stopAll ?? false,
      callingWindow: settings
        ? {
            startMinute: settings.callStartMinute,
            endMinute: settings.callEndMinute,
            timezone: "Asia/Kolkata",
          }
        : null,
    },
    links: [
      { label: "campaign", href: `/campaigns/${campaign.id}` },
      { label: "fix", href: fix },
      ...(settings?.stopAll ? [{ label: "fix:STOP_ALL", href: "/settings/outbound" }] : []),
    ],
  };
}

async function callProblem(tx: TenantTx, args: DiagnosticInput): Promise<DiagnosticResult> {
  const call = await tx.call.findFirst({
    where:
      args.id && UUID.test(args.id)
        ? { id: args.id }
        : { status: { in: ["FAILED", "NO_ANSWER", "BUSY"] } },
    orderBy: { startedAt: "desc" },
  });
  if (!call) return none();
  const speed = await tx.callTurn.aggregate({
    where: { callId: call.id, totalMs: { not: null } },
    _avg: { totalMs: true },
    _count: { _all: true },
  });
  const failure = call.failureReason ?? "";
  const fix = failure.includes("NO_CALLING_NUMBER")
    ? "/settings/voice/numbers"
    : failure.includes("BILLING")
      ? "/billing"
      : failure.includes("STOP_ALL") || failure.includes("WINDOW")
        ? "/settings/outbound"
        : failure.startsWith("BLOCKED")
          ? "/contacts"
          : "/voice/health";
  return {
    allowed: true,
    found: true,
    facts: {
      callId: call.id,
      status: call.status,
      outcome: call.outcome,
      failureReason: call.failureReason,
      startedAt: iso(call.startedAt),
      durationSeconds: call.durationSeconds,
      averageReplyMs: speed._avg.totalMs ? Math.round(speed._avg.totalMs) : null,
      turns: speed._count._all,
    },
    links: [
      { label: "call", href: `/voice/calls/${call.id}` },
      { label: "fix", href: fix },
    ],
  };
}

const DOC_MEANING: Record<string, string> = {
  PENDING_SCAN: "Waiting for the virus scan. If it waits long, the scanner may be down.",
  NEEDS_PASSWORD: "The PDF is password-protected. Enter the password once on the document page.",
  NEEDS_BETTER_COPY: "The copy is blurry or dark. Upload a clearer photo or scan.",
  WAITING_ALLOWANCE: "This month's page allowance is used up, or billing paused processing.",
  HELD: "It arrived by email from an unknown sender and waits for a person.",
  FAILED: "Reading failed.",
  INFECTED: "The scanner found a threat. It is kept encrypted and never opened.",
  PROCESSING: "It is being read.",
};

async function documentStuck(tx: TenantTx, args: DiagnosticInput): Promise<DiagnosticResult> {
  const doc = await tx.document.findFirst({
    where:
      args.id && UUID.test(args.id)
        ? { id: args.id }
        : { status: { notIn: ["READY", "DUPLICATE"] } },
    orderBy: { updatedAt: "desc" },
  });
  if (!doc) return none();
  const fix = doc.status === "WAITING_ALLOWANCE" ? "/billing/usage" : `/documents/${doc.id}`;
  return {
    allowed: true,
    found: true,
    facts: {
      documentId: doc.id,
      fileName: doc.fileName,
      status: doc.status,
      stage: doc.stage,
      failureReason: doc.failureReason,
      meaning: DOC_MEANING[doc.status] ?? null,
      waitingSince: iso(doc.updatedAt),
    },
    links: [
      { label: "document", href: `/documents/${doc.id}` },
      { label: "fix", href: fix },
    ],
  };
}

async function whatsappHealth(tx: TenantTx): Promise<DiagnosticResult> {
  const connections = await tx.channelConnection.findMany({ where: { channel: "WHATSAPP" } });
  const templates = await tx.templateVersion.findMany({
    where: { channel: "WHATSAPP" },
    include: { template: true },
    orderBy: { updatedAt: "desc" },
    take: 30,
  });
  return {
    allowed: true,
    found: connections.length > 0,
    facts: {
      connections: connections.map((c) => ({
        name: c.name,
        status: c.status,
        circuit: c.circuitState,
        quality: c.qualityRating,
        lastError: c.lastError,
        lastErrorAt: iso(c.lastErrorAt),
      })),
      templates: templates.map((t) => ({
        template: t.template.key,
        locale: t.locale,
        status: t.status,
        rejectionReason: t.rejectionReason,
      })),
    },
    links: [
      { label: "channels", href: "/settings/channels" },
      { label: "templates", href: "/settings/templates" },
    ],
  };
}

async function billingStatus(tx: TenantTx, orgId: string): Promise<DiagnosticResult> {
  const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
  if (!account) return none();
  const plan = await tx.billingPlan.findUnique({ where: { id: account.planId } });
  const unpaid = await tx.invoice.findMany({
    where: { kind: "INVOICE", status: "ISSUED" },
    orderBy: { issueDate: "asc" },
  });
  return {
    allowed: true,
    found: true,
    facts: {
      plan: plan?.code ?? null,
      status: account.status,
      statusReason: account.statusReason,
      trialEndsAt: iso(account.trialEndsAt),
      walletMinor: (await walletBalance(tx, orgId)).toString(),
      unpaidInvoices: unpaid.map((i) => ({
        number: i.number,
        totalMinor: i.totalMinor.toString(),
        dueDate: i.dueDate?.toISOString().slice(0, 10) ?? null,
      })),
    },
    links: [
      { label: "billing", href: "/billing" },
      ...(unpaid.length ? [{ label: "fix", href: "/billing/invoices" }] : []),
    ],
  };
}

async function integrationHealth(tx: TenantTx, now: Date): Promise<DiagnosticResult> {
  const day = new Date(now.getTime() - 24 * 3_600_000);
  const connections = await tx.channelConnection.findMany();
  const webhooks = await tx.webhookEvent.groupBy({
    by: ["connectionId", "status"],
    where: { receivedAt: { gte: day } },
    _count: { _all: true },
  });
  const failedEvents = await tx.outboxEvent.count({
    where: { status: "FAILED", createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
  });
  const alerts = await tx.proactiveAlert.findMany({
    where: { status: "OPEN" },
    orderBy: { lastSeenAt: "desc" },
  });
  return {
    allowed: true,
    found: true,
    facts: {
      connections: connections.map((c) => ({
        name: c.name,
        channel: c.channel,
        status: c.status,
        circuit: c.circuitState,
        consecutiveFailures: c.consecutiveFailures,
        lastError: c.lastError,
        webhooksLast24h: Object.fromEntries(
          webhooks.filter((w) => w.connectionId === c.id).map((w) => [w.status, w._count._all]),
        ),
      })),
      nightlyCheck: { failedEventsLast7d: failedEvents },
      openAlerts: alerts.map((a) => ({ kind: a.kind, since: iso(a.firstSeenAt), fix: a.fixLink })),
    },
    links: [
      { label: "channels", href: "/settings/channels" },
      ...alerts.map((a) => ({ label: `fix:${a.kind}`, href: a.fixLink })),
    ],
  };
}
