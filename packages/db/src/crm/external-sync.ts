/**
 * Hook for companies that also keep another CRM (Salesforce, Zoho, LeadSquared...).
 *
 * Design (see docs/architecture.md, "External CRM sync"):
 * - Our confirmed facts go OUT: a worker handler listens to outbox events (contact.created,
 *   deal.stage_changed, booking.created...) and calls `pushFacts`. Pushing is idempotent per
 *   event id, so a retried event never creates a duplicate on the other side.
 * - Outside changes come IN only as suggestions: `pullChanges` returns what changed over
 *   there; each change becomes a review item for a person (sync rule 4). Nothing from the
 *   other CRM overwrites our data silently.
 *
 * Only the "none" adapter exists today. A real adapter is added per provider later.
 */

/** One fact we send out, taken from an outbox event. */
export interface ExternalFact {
  eventId: string;
  type: string;
  organizationId: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

/** One change found in the other CRM, to be shown to a person as a suggestion. */
export interface ExternalChange {
  externalId: string;
  entity: "CONTACT" | "ENQUIRY" | "DEAL";
  /** Our record, when the other side knows it. */
  localId: string | null;
  field: string;
  value: unknown;
  changedAt: Date;
}

export interface ExternalCrmAdapter {
  readonly name: string;
  /** Sends facts out. Must be safe to call twice with the same event ids. */
  pushFacts(organizationId: string, facts: readonly ExternalFact[]): Promise<{ pushed: number }>;
  /** Reads changes made in the other CRM since `since`. Never writes to our tables. */
  pullChanges(organizationId: string, since: Date): Promise<ExternalChange[]>;
}

/** Default: the company keeps no other CRM. Sends nothing, receives nothing. */
export const noneExternalCrmAdapter: ExternalCrmAdapter = {
  name: "none",
  async pushFacts() {
    return { pushed: 0 };
  },
  async pullChanges() {
    return [];
  },
};
