/**
 * Channels, purposes and statuses of the notification hub (the ONE place every message
 * leaves Eigen Estate). Pure definitions shared by the API, worker and web app.
 */
export const MESSAGE_CHANNELS = ["EMAIL", "WHATSAPP", "SMS", "IN_APP", "VOICE"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];
/** Channels that reach customers (contacts). */
export const CUSTOMER_CHANNELS = ["WHATSAPP", "SMS", "EMAIL", "VOICE"] as const;
export type CustomerChannel = (typeof CUSTOMER_CHANNELS)[number];
/** Channels a company connects to a provider. */
export const CONNECTABLE_CHANNELS = ["EMAIL", "WHATSAPP", "SMS"] as const;
export type ConnectableChannel = (typeof CONNECTABLE_CHANNELS)[number];

export const MESSAGE_PURPOSES = ["SERVICE", "MARKETING", "ACCOUNT"] as const;
export type MessagePurpose = (typeof MESSAGE_PURPOSES)[number];

/** BULK: campaign and journey sends (lowest; delivered after every other due message). */
export const MESSAGE_PRIORITIES = ["NORMAL", "URGENT", "BULK"] as const;
export type MessagePriority = (typeof MESSAGE_PRIORITIES)[number];

export const MESSAGE_STATUSES = [
  "SCHEDULED",
  "QUEUED",
  "SENDING",
  "SENT",
  "DELIVERED",
  "READ",
  "FAILED",
  "BLOCKED",
  "SKIPPED",
  "CANCELLED",
  "RECEIVED",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const CONNECTION_PROVIDERS = ["FAKE", "SMTP", "SES", "META", "PLIVO", "EIGEN"] as const;
export type ConnectionProvider = (typeof CONNECTION_PROVIDERS)[number];
/** Which providers can serve which channel. */
export const PROVIDERS_BY_CHANNEL: Record<ConnectableChannel, readonly ConnectionProvider[]> = {
  EMAIL: ["FAKE", "SMTP", "SES", "EIGEN"],
  WHATSAPP: ["FAKE", "META"],
  SMS: ["FAKE", "PLIVO"],
};

export const TEMPLATE_APPROVAL_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "REJECTED",
  "PAUSED",
] as const;
export type TemplateApprovalStatus = (typeof TEMPLATE_APPROVAL_STATUSES)[number];
export const WHATSAPP_CATEGORIES = ["UTILITY", "MARKETING", "AUTHENTICATION"] as const;
export type WhatsappCategory = (typeof WHATSAPP_CATEGORIES)[number];
export const DLT_CONTENT_TYPES = [
  "TRANSACTIONAL",
  "SERVICE_IMPLICIT",
  "SERVICE_EXPLICIT",
  "PROMOTIONAL",
] as const;
export type DltContentType = (typeof DLT_CONTENT_TYPES)[number];

export const CONVERSATION_STATUSES = ["OPEN", "PENDING", "CLOSED"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const NOTIFICATION_KINDS = [
  "LEAD_ASSIGNED",
  "SITE_VISIT_SOON",
  "TASK_DUE",
  "CUSTOMER_MESSAGE",
  "MESSAGE_FAILED",
  "SYSTEM_ALERT",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const NOTIFICATION_DELIVERIES = ["IN_APP", "EMAIL", "BOTH", "DIGEST"] as const;
export type NotificationDelivery = (typeof NOTIFICATION_DELIVERIES)[number];
/** What a person gets when they have not chosen anything. */
export const DEFAULT_NOTIFICATION_DELIVERY: Record<NotificationKind, NotificationDelivery> = {
  LEAD_ASSIGNED: "IN_APP",
  SITE_VISIT_SOON: "BOTH",
  TASK_DUE: "IN_APP",
  CUSTOMER_MESSAGE: "IN_APP",
  MESSAGE_FAILED: "IN_APP",
  SYSTEM_ALERT: "BOTH",
};
/** Default daily summary time: 18:00 India time. */
export const DEFAULT_DIGEST_MINUTE = 18 * 60;

/** The consent channel canContact() checks for a hub channel (null: no customer consent). */
export function consentChannelFor(
  channel: MessageChannel,
): "CALL" | "WHATSAPP" | "SMS" | "EMAIL" | null {
  switch (channel) {
    case "VOICE":
      return "CALL";
    case "IN_APP":
      return null;
    default:
      return channel;
  }
}

/** Progress order of outgoing statuses. A message never moves back down this list. */
const RANK: Partial<Record<MessageStatus, number>> = {
  SCHEDULED: 1,
  QUEUED: 2,
  SENDING: 3,
  SENT: 4,
  DELIVERED: 5,
  READ: 6,
};
const FINAL: ReadonlySet<MessageStatus> = new Set(["BLOCKED", "SKIPPED", "CANCELLED", "RECEIVED"]);

/**
 * May a message in `current` move to `next`? Status updates can arrive out of order
 * (DELIVERED before SENT), so a lower status is ignored, never applied.
 * - BLOCKED, SKIPPED, CANCELLED and RECEIVED are final.
 * - FAILED is accepted until the message is delivered.
 * - After FAILED, a late provider success (SENT, DELIVERED, READ) is still recorded, and a
 *   retry or fallback may queue it again.
 * - Going back from SENDING to QUEUED/SCHEDULED is a retry before anything was sent.
 */
export function canMoveTo(current: MessageStatus, next: MessageStatus): boolean {
  if (current === next || FINAL.has(current)) return false;
  const from = RANK[current] ?? 0;
  const to = RANK[next];
  if (next === "FAILED") return current !== "FAILED" && from < RANK.DELIVERED!;
  if (next === "BLOCKED" || next === "SKIPPED" || next === "CANCELLED")
    return from <= RANK.SENDING!;
  if (next === "RECEIVED" || to === undefined) return false;
  if (current === "FAILED") return true;
  if (to > from) return true;
  return current === "SENDING" && (next === "QUEUED" || next === "SCHEDULED");
}
