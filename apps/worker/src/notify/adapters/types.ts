import type { MessageChannel, MessagePurpose } from "@eigen/shared";
import { safeFetch, SsrfError } from "@eigen/shared/node";

/** One message as the provider sees it. Built by the hub's delivery step. */
export interface OutgoingMessage {
  messageId: string;
  organizationId: string;
  channel: MessageChannel;
  purpose: MessagePurpose;
  /** Phone (E.164) or email address. */
  to: string;
  subject: string | null;
  text: string;
  html: string | null;
  /** WhatsApp: a pre-approved template (null: normal text inside the 24-hour window). */
  whatsappTemplate: { name: string; language: string; params: string[] } | null;
  /** WhatsApp: optional image or document attachment inside the 24-hour window. */
  media?: { url: string; contentType: string; fileName: string } | null;
  /** SMS: the DLT registration (required for every SMS in India). */
  dlt: { templateId: string; header: string | null } | null;
  /** Email: one-click unsubscribe for marketing (RFC 8058). */
  unsubscribe: { url: string; postUrl: string } | null;
  /** Where the provider reports delivery statuses. */
  statusCallbackUrl: string | null;
}

export interface SendOutcome {
  providerMessageId: string;
}

/**
 * A provider refused or could not be reached. `retryable`: try again later (timeouts, rate
 * limits, 5xx). Not retryable: the request itself is wrong (bad number, template not
 * approved, wrong credentials) and retrying would fail the same way.
 */
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface ChannelAdapter {
  readonly provider: string;
  send(message: OutgoingMessage): Promise<SendOutcome>;
}

export interface WhatsappTemplateSubmission {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  /** Body with {{1}}, {{2}}... */
  body: string;
  examples: string[];
}

/** Extra operations a WhatsApp provider offers (template approval and number health). */
export interface WhatsappAdmin {
  submitTemplate(
    t: WhatsappTemplateSubmission,
  ): Promise<{ providerTemplateId: string; status: string }>;
  templateStatuses(): Promise<
    Array<{ name: string; language: string; status: string; reason: string | null; id: string }>
  >;
  numberHealth(): Promise<{ qualityRating: string | null; messagingLimit: string | null }>;
}

/** HTTP status → retryable? (429 and 5xx are worth retrying; other 4xx are not). */
export const retryableStatus = (status: number) => status === 429 || status >= 500;

/** fetch with SSRF protection and a timeout; network errors become retryable ProviderErrors. */
export async function providerFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number },
): Promise<Response> {
  try {
    return await safeFetch(url, { ...init, timeoutMs: init.timeoutMs ?? 10_000 });
  } catch (error) {
    if (error instanceof SsrfError) {
      throw new ProviderError("BAD_URL", error.message, false);
    }
    throw new ProviderError(
      "NETWORK",
      error instanceof Error ? error.message : "network error",
      true,
    );
  }
}
