/**
 * Proactive alert rules: what each health problem is, how serious, who sees it and where the
 * fix is. One OPEN alert per (company, dedupe key); serious ones also open a ticket with the
 * diagnosis; when many companies have the same problem, staff are alerted (platform incident).
 */
import type { Permission } from "../permissions.ts";

export const ALERT_KINDS = [
  "CIRCUIT_OPEN",
  "WEBHOOK_FAILURES",
  "WHATSAPP_QUALITY",
  "WHATSAPP_LIMIT",
  "TEMPLATE_REJECTED",
  "DLT_MISMATCH",
  "CAMPAIGN_AUTO_PAUSED",
  "NO_CALLER_ID",
  "CALL_FAILURE_SPIKE",
  "DOCUMENT_STUCK",
  "SCANNER_DOWN",
  "WALLET_LOW",
  "INVOICE_UNPAID",
  "NIGHTLY_CHECK_DIFF",
  "GROUNDING_FAILURES",
  "VOICE_SLOW",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export type AlertSeverityLevel = "INFO" | "WARNING" | "SERIOUS";

export interface AlertRule {
  severity: AlertSeverityLevel;
  /** Shown to people with this permission. */
  permission: Permission;
  /** The screen with the fix. */
  fixLink: string;
  /** Serious problems also open a ticket for our staff, with the diagnosis. */
  openTicket: boolean;
}

export const ALERT_RULES: Record<AlertKind, AlertRule> = {
  CIRCUIT_OPEN: {
    severity: "SERIOUS",
    permission: "channels.manage",
    fixLink: "/settings/channels",
    openTicket: true,
  },
  WEBHOOK_FAILURES: {
    severity: "WARNING",
    permission: "channels.manage",
    fixLink: "/settings/channels",
    openTicket: false,
  },
  WHATSAPP_QUALITY: {
    severity: "WARNING",
    permission: "channels.manage",
    fixLink: "/settings/channels",
    openTicket: false,
  },
  WHATSAPP_LIMIT: {
    severity: "WARNING",
    permission: "channels.manage",
    fixLink: "/settings/channels",
    openTicket: false,
  },
  TEMPLATE_REJECTED: {
    severity: "WARNING",
    permission: "templates.manage",
    fixLink: "/settings/templates",
    openTicket: false,
  },
  DLT_MISMATCH: {
    severity: "WARNING",
    permission: "templates.manage",
    fixLink: "/settings/templates",
    openTicket: false,
  },
  CAMPAIGN_AUTO_PAUSED: {
    severity: "WARNING",
    permission: "campaigns.manage",
    fixLink: "/campaigns",
    openTicket: false,
  },
  NO_CALLER_ID: {
    severity: "SERIOUS",
    permission: "voice.manage",
    fixLink: "/settings/voice/numbers",
    openTicket: false,
  },
  CALL_FAILURE_SPIKE: {
    severity: "SERIOUS",
    permission: "voice.manage",
    fixLink: "/voice/health",
    openTicket: true,
  },
  DOCUMENT_STUCK: {
    severity: "WARNING",
    permission: "documents.review",
    fixLink: "/documents",
    openTicket: false,
  },
  SCANNER_DOWN: {
    severity: "SERIOUS",
    permission: "documents.upload",
    fixLink: "/documents",
    openTicket: true,
  },
  WALLET_LOW: {
    severity: "WARNING",
    permission: "billing.view",
    fixLink: "/billing/wallet",
    openTicket: false,
  },
  INVOICE_UNPAID: {
    severity: "WARNING",
    permission: "billing.view",
    fixLink: "/billing/invoices",
    openTicket: false,
  },
  NIGHTLY_CHECK_DIFF: {
    severity: "WARNING",
    permission: "settings.security.view",
    fixLink: "/settings/audit",
    openTicket: true,
  },
  GROUNDING_FAILURES: {
    severity: "WARNING",
    permission: "advisor.manage",
    fixLink: "/advisor/knowledge",
    openTicket: false,
  },
  VOICE_SLOW: {
    severity: "WARNING",
    permission: "voice.manage",
    fixLink: "/voice/health",
    openTicket: false,
  },
};

/** Companies with the same open problem before staff are alerted (a likely outage on our side). */
export const MANY_COMPANIES_THRESHOLD = 5;

/** The key that keeps one open alert per problem, e.g. "TEMPLATE_REJECTED:<template id>". */
export function alertDedupeKey(kind: AlertKind, subject?: string | null): string {
  return subject ? `${kind}:${subject}` : kind;
}

/** A signal found by the health job this run. */
export interface AlertSignal {
  kind: AlertKind;
  subject?: string | null;
  facts: Record<string, unknown>;
}

/**
 * De-duplication: which open alerts to update, which to open and which to resolve, given this
 * run's signals. Pure, so the rule is tested without a database.
 */
export function planAlerts(
  open: ReadonlyArray<{ id: string; dedupeKey: string }>,
  signals: readonly AlertSignal[],
): { open: AlertSignal[]; update: Array<{ id: string; signal: AlertSignal }>; resolve: string[] } {
  const byKey = new Map<string, AlertSignal>();
  for (const s of signals) byKey.set(alertDedupeKey(s.kind, s.subject), s);
  const openKeys = new Map(open.map((a) => [a.dedupeKey, a.id]));
  const result = {
    open: [] as AlertSignal[],
    update: [] as Array<{ id: string; signal: AlertSignal }>,
    resolve: [] as string[],
  };
  for (const [key, signal] of byKey) {
    const id = openKeys.get(key);
    if (id) result.update.push({ id, signal });
    else result.open.push(signal);
  }
  for (const [key, id] of openKeys) if (!byKey.has(key)) result.resolve.push(id);
  return result;
}
