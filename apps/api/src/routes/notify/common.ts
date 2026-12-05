import type {
  ChannelConnection,
  Message,
  MessageStatusEvent,
  TemplateVersion,
} from "@prisma/client";
import type { HubOptions, TenantTx } from "@eigen/db";
import {
  checkDltMatch,
  type ConnectionView,
  type MessageDetail,
  type MessageSummary,
  type TemplateVersionView,
  whatsappWindowEndsAt,
} from "@eigen/shared";
import { signToken, type UnsubscribeToken } from "@eigen/shared/node";
import type { AppContext } from "../../lib/context.ts";

export const tags = ["messages"];

/** "+91 •••• 12345" / "r•••@example.com": enough to recognise, not enough to copy. */
export function maskAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  if (address.includes("@")) {
    const [user, domain] = address.split("@");
    return `${user!.slice(0, 1)}•••@${domain}`;
  }
  return `${address.slice(0, 3)} •••• ${address.slice(-5)}`;
}

const isoOrNull = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const preview = (text: string | null) =>
  text ? text.replace(/\s+/g, " ").trim().slice(0, 140) : null;

export function messageSummary(m: Message, contactName: string | null): MessageSummary {
  return {
    id: m.id,
    direction: m.direction,
    recipientType: m.recipientType,
    contactId: m.contactId,
    contactName,
    userId: m.userId,
    purpose: m.purpose,
    priority: m.priority,
    templateKey: m.templateKey,
    channel: m.channel,
    locale: m.locale,
    languageFallbackFrom: m.languageFallbackFrom,
    status: m.status,
    reasons: Array.isArray(m.reasons) ? (m.reasons as MessageSummary["reasons"]) : [],
    toAddress: maskAddress(m.toAddress),
    preview: preview(m.bodyText),
    costEstimateMinor: m.costEstimateMinor.toString(),
    currency: m.currency,
    scheduledFor: isoOrNull(m.scheduledFor),
    createdAt: m.createdAt.toISOString(),
    sentAt: isoOrNull(m.sentAt),
    deliveredAt: isoOrNull(m.deliveredAt),
    readAt: isoOrNull(m.readAt),
    failedAt: isoOrNull(m.failedAt),
  };
}

export function messageDetail(
  m: Message & { statusEvents?: MessageStatusEvent[] },
  contactName: string | null,
): MessageDetail {
  return {
    ...messageSummary(m, contactName),
    subject: m.subject,
    bodyText: m.bodyText,
    bodyHtml: m.bodyHtml,
    contentDeleted: !!m.contentDeletedAt,
    hasSecret: m.hasSecret,
    provider: m.provider,
    providerMessageId: m.providerMessageId,
    attempts: m.attempts,
    conversationId: m.conversationId,
    dealId: m.dealId,
    siteVisitId: m.siteVisitId,
    enquiryId: m.enquiryId,
    mediaType: m.mediaType,
    hasMedia: !!m.mediaKey && !m.mediaKey.startsWith("provider:"),
    history: (m.statusEvents ?? [])
      .sort(
        (a, b) =>
          a.occurredAt.getTime() - b.occurredAt.getTime() ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      )
      .map((e) => ({
        status: e.status,
        detail: e.detail,
        source: e.source,
        applied: e.applied,
        occurredAt: e.occurredAt.toISOString(),
      })),
  };
}

export async function contactNames(tx: TenantTx, ids: Iterable<string | null | undefined>) {
  const unique = [...new Set([...ids].filter((x): x is string => !!x))];
  if (!unique.length) return new Map<string, string>();
  const rows = await tx.contact.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export function versionView(v: TemplateVersion): TemplateVersionView {
  const dlt = v.channel === "SMS" ? checkDltMatch(v.body, v.dltText) : null;
  return {
    id: v.id,
    channel: v.channel,
    locale: v.locale,
    version: v.version,
    status: v.status,
    subject: v.subject,
    body: v.body,
    variables: Array.isArray(v.variables) ? (v.variables as TemplateVersionView["variables"]) : [],
    waCategory: v.waCategory,
    waTemplateName: v.waTemplateName,
    dltTemplateId: v.dltTemplateId,
    dltHeader: v.dltHeader,
    dltContentType: v.dltContentType,
    dltText: v.dltText,
    dltMatch: dlt ? (dlt.ok ? "OK" : dlt.reason) : null,
    rejectionReason: v.rejectionReason,
    approvedAt: isoOrNull(v.approvedAt),
    createdAt: v.createdAt.toISOString(),
  };
}

export function connectionView(ctx: AppContext, c: ChannelConnection): ConnectionView {
  const kind = c.channel.toLowerCase();
  return {
    id: c.id,
    channel: c.channel as ConnectionView["channel"],
    provider: c.provider,
    name: c.name,
    status: c.status,
    settings: (c.settings ?? {}) as ConnectionView["settings"],
    secretHints: Object.fromEntries(
      Object.entries((c.secretHints ?? {}) as Record<string, string>).map(([k, v]) => [
        k,
        `••••${v}`,
      ]),
    ),
    circuitState: c.circuitState,
    pausedUntil: isoOrNull(c.pausedUntil),
    lastError: c.lastError,
    lastErrorAt: isoOrNull(c.lastErrorAt),
    qualityRating: c.qualityRating,
    webhookUrl: `${ctx.env.API_PUBLIC_URL}/api/v1/public/webhooks/${kind}/${c.id}`,
    createdAt: c.createdAt.toISOString(),
  };
}

export const windowEnds = (lastInboundAt: Date | null, channel: string) =>
  channel === "WHATSAPP" ? isoOrNull(whatsappWindowEndsAt(lastInboundAt)) : null;

/** Hub options for requests made by the API (signed unsubscribe link for marketing email). */
export function apiHubOptions(ctx: AppContext): HubOptions {
  return {
    unsubscribeUrl: ({ organizationId, contactId }) => {
      const token = signToken(
        { o: organizationId, c: contactId, ch: "EMAIL" } satisfies UnsubscribeToken,
        ctx.unsubscribeKey,
      );
      return `${ctx.env.APP_BASE_URL}/unsubscribe?t=${encodeURIComponent(token)}`;
    },
  };
}

/** HubError (from @eigen/db) → API error code. */
export function hubErrorCode(code: string): "NOT_FOUND" | "PURPOSE_MISMATCH" | "VALIDATION_FAILED" {
  if (code === "TEMPLATE_NOT_FOUND" || code === "RECIPIENT_NOT_FOUND") return "NOT_FOUND";
  if (code === "PURPOSE_MISMATCH") return "PURPOSE_MISMATCH";
  return "VALIDATION_FAILED";
}
