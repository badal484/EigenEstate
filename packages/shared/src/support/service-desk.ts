/** Buyer service desk: categories, default response targets, snag statuses. */
export const SERVICE_CATEGORIES = [
  "PAYMENT_QUERY",
  "DOCUMENT_REQUEST",
  "POSSESSION_AND_HANDOVER",
  "SNAG_DEFECT",
  "COMPLAINT",
  "CANCELLATION_OR_REFUND_REQUEST",
  "LOAN_SUPPORT",
  "GENERAL",
] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

export const SERVICE_STATUSES = ["NEW", "OPEN", "WAITING_ON_BUYER", "RESOLVED", "CLOSED"] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const SUPPORT_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type SupportPriorityLevel = (typeof SUPPORT_PRIORITIES)[number];

export const SNAG_STATUSES = [
  "REPORTED",
  "ACKNOWLEDGED",
  "FIXED",
  "VERIFIED_BY_BUYER",
  "REJECTED",
] as const;
export type SnagStatusValue = (typeof SNAG_STATUSES)[number];
/** Snags that no longer block handover. */
export const SNAG_DONE: readonly SnagStatusValue[] = ["VERIFIED_BY_BUYER", "REJECTED"];

export const SNAG_ROOMS = [
  "LIVING",
  "BEDROOM",
  "KITCHEN",
  "BATHROOM",
  "BALCONY",
  "UTILITY",
  "COMMON_AREA",
  "OTHER",
] as const;
export const SNAG_CATEGORIES = [
  "PLUMBING",
  "ELECTRICAL",
  "CIVIL",
  "PAINT",
  "CARPENTRY",
  "TILES",
  "DOORS_WINDOWS",
  "OTHER",
] as const;

/** First-response targets in business hours, unless the company sets its own. */
export const DEFAULT_SERVICE_TARGETS: Record<ServiceCategory, number> = {
  PAYMENT_QUERY: 8,
  DOCUMENT_REQUEST: 16,
  POSSESSION_AND_HANDOVER: 16,
  SNAG_DEFECT: 24,
  COMPLAINT: 4,
  CANCELLATION_OR_REFUND_REQUEST: 8,
  LOAN_SUPPORT: 16,
  GENERAL: 24,
};

export function serviceTargetHours(
  category: ServiceCategory,
  overrides: Partial<Record<string, unknown>> | null | undefined,
): number {
  const v = overrides?.[category];
  return typeof v === "number" && v > 0 && v <= 720 ? v : DEFAULT_SERVICE_TARGETS[category];
}

/** Starting priority: complaints with serious words and refund requests go to a person fast. */
export function servicePriority(category: ServiceCategory, flagged: boolean): SupportPriorityLevel {
  if (flagged) return "HIGH";
  if (category === "COMPLAINT" || category === "CANCELLATION_OR_REFUND_REQUEST") return "HIGH";
  return "NORMAL";
}

/** Support ticket targets by priority (business hours) when the plan has none. */
export const DEFAULT_TICKET_TARGETS: Record<SupportPriorityLevel, number> = {
  URGENT: 4,
  HIGH: 8,
  NORMAL: 24,
  LOW: 48,
};

export function ticketTargetHours(priority: SupportPriorityLevel, planTargets: unknown): number {
  const v = (planTargets as Record<string, unknown> | null)?.[priority];
  return typeof v === "number" && v > 0 ? v : DEFAULT_TICKET_TARGETS[priority];
}
