import type { ChannelConnection, MessageStatus, WebhookEvent } from "@prisma/client";
import { applyMessageStatus, markFailed, recordInbound, type TenantTx } from "@eigen/db";
import { normalizePhone } from "@eigen/shared";
import { mapMetaTemplateStatus, mapPlivoStatus } from "./adapters/index.ts";
import { deliverInline, fallbackAfterFailure, type NotifyDeps } from "./deliver.ts";
import type { MediaStore } from "./media.ts";

/**
 * Processes one stored provider call (webhook_events). Each part is idempotent: statuses only
 * move a message forward, incoming messages are unique per provider message id, and the event
 * row is marked PROCESSED, so a replay changes nothing.
 *
 * Payload formats are the providers' own (Meta WhatsApp Cloud API, Plivo SMS, a simple
 * bounce/complaint format for email); the FAKE provider and the simulator use the same ones.
 */
export async function processWebhookEvent(
  deps: NotifyDeps & { media: MediaStore | null },
  tx: TenantTx,
  event: WebhookEvent,
  connection: ChannelConnection,
): Promise<{ statuses: number; inbound: number; templates: number; ignored: number }> {
  const counts = { statuses: 0, inbound: 0, templates: 0, ignored: 0 };
  const payload = event.payload as Record<string, unknown>;
  if (connection.channel === "WHATSAPP") await whatsapp(deps, tx, connection, payload, counts);
  else if (connection.channel === "SMS") await sms(deps, tx, connection, payload, counts);
  else if (connection.channel === "EMAIL") await email(tx, connection, payload, counts);
  return counts;
}

type Counts = { statuses: number; inbound: number; templates: number; ignored: number };

async function applyProviderStatus(
  deps: NotifyDeps,
  tx: TenantTx,
  connection: ChannelConnection,
  providerMessageId: string,
  status: MessageStatus,
  at: Date,
  detail: string | null,
  source: string,
): Promise<boolean> {
  const message = await tx.message.findFirst({
    where: { connectionId: connection.id, providerMessageId, direction: "OUTBOUND" },
  });
  if (!message) return false;
  if (status === "FAILED") {
    const r = await markFailed(tx, message, { reason: detail ?? "provider reported failure" });
    if (r.applied) await fallbackAfterFailure(deps, tx, message, detail ?? "FAILED");
    return true;
  }
  await applyMessageStatus(tx, message, status, { source, at, detail });
  return true;
}

const unix = (s: unknown) => (s ? new Date(Number(s) * 1000) : new Date());

async function whatsapp(
  deps: NotifyDeps & { media: MediaStore | null },
  tx: TenantTx,
  connection: ChannelConnection,
  payload: Record<string, unknown>,
  counts: Counts,
) {
  const source = `webhook:${connection.provider.toLowerCase()}`;
  const entries =
    (payload.entry as Array<{
      changes?: Array<{ field?: string; value?: Record<string, unknown> }>;
    }>) ?? [];
  for (const entry of entries) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      if (change.field === "message_template_status_update") {
        const name = String(value.message_template_name ?? "");
        const language = String(value.message_template_language ?? "");
        const status = mapMetaTemplateStatus(String(value.event ?? ""));
        const versions = await tx.templateVersion.findMany({
          where: {
            channel: "WHATSAPP",
            waTemplateName: name,
            locale: language,
            status: { in: ["SUBMITTED", "APPROVED", "PAUSED"] },
          },
        });
        for (const v of versions) {
          if (v.status === status) continue;
          await tx.templateVersion.update({
            where: { id: v.id },
            data: {
              status,
              rejectionReason: status === "REJECTED" ? String(value.reason ?? "REJECTED") : null,
              approvedAt: status === "APPROVED" ? new Date() : v.approvedAt,
              waTemplateId: value.message_template_id
                ? String(value.message_template_id)
                : v.waTemplateId,
            },
          });
          counts.templates++;
        }
        continue;
      }
      for (const s of (value.statuses as Array<Record<string, unknown>>) ?? []) {
        const map: Record<string, MessageStatus> = {
          sent: "SENT",
          delivered: "DELIVERED",
          read: "READ",
          failed: "FAILED",
        };
        const status = map[String(s.status)];
        if (!status) {
          counts.ignored++;
          continue;
        }
        const error = (s.errors as Array<{ code?: number; title?: string }> | undefined)?.[0];
        const ok = await applyProviderStatus(
          deps,
          tx,
          connection,
          String(s.id),
          status,
          unix(s.timestamp),
          error ? `${error.code ?? ""} ${error.title ?? ""}`.trim() : null,
          source,
        );
        if (ok) counts.statuses++;
        else counts.ignored++;
      }
      const names = new Map(
        ((value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>) ?? []).map(
          (c) => [c.wa_id, c.profile?.name ?? null],
        ),
      );
      for (const m of (value.messages as Array<Record<string, unknown>>) ?? []) {
        const from = phoneOrNull(`+${String(m.from ?? "").replace(/^\+/, "")}`);
        if (!from) {
          counts.ignored++;
          continue;
        }
        const type = String(m.type ?? "text");
        const text =
          type === "text"
            ? String((m.text as { body?: string })?.body ?? "")
            : type === "button"
              ? String((m.button as { text?: string })?.text ?? "")
              : String((m[type] as { caption?: string } | undefined)?.caption ?? "");
        const mediaInfo = ["image", "document", "audio", "video"].includes(type)
          ? (m[type] as { id?: string; mime_type?: string } | undefined)
          : undefined;
        let media: { key: string; type: string } | null = null;
        if (mediaInfo?.id) {
          media = deps.media
            ? await deps.media.storeWhatsappMedia(
                tx,
                connection,
                mediaInfo.id,
                mediaInfo.mime_type ?? "application/octet-stream",
              )
            : {
                key: `provider:${mediaInfo.id}`,
                type: mediaInfo.mime_type ?? "application/octet-stream",
              };
        }
        const result = await recordInbound(tx, {
          organizationId: connection.organizationId,
          connection,
          channel: "WHATSAPP",
          from,
          profileName: names.get(String(m.from)) ?? null,
          text: text || null,
          providerMessageId: String(m.id),
          media,
          at: unix(m.timestamp),
        });
        if (result.created) counts.inbound++;
      }
    }
  }
}

async function sms(
  deps: NotifyDeps,
  tx: TenantTx,
  connection: ChannelConnection,
  payload: Record<string, unknown>,
  counts: Counts,
) {
  const source = `webhook:${connection.provider.toLowerCase()}`;
  // Plivo sends form fields: delivery reports have MessageUUID + Status; incoming SMS has
  // From, To, Text and MessageUUID.
  if (payload.Status && payload.MessageUUID) {
    const status = mapPlivoStatus(String(payload.Status));
    if (!status) {
      counts.ignored++;
      return;
    }
    const ok = await applyProviderStatus(
      deps,
      tx,
      connection,
      String(payload.MessageUUID),
      status,
      new Date(),
      payload.ErrorCode ? `error ${String(payload.ErrorCode)}` : null,
      source,
    );
    if (ok) counts.statuses++;
    else counts.ignored++;
    return;
  }
  if (payload.From && payload.MessageUUID) {
    const from = phoneOrNull(`+${String(payload.From).replace(/^\+/, "")}`);
    if (!from) {
      counts.ignored++;
      return;
    }
    const result = await recordInbound(tx, {
      organizationId: connection.organizationId,
      connection,
      channel: "SMS",
      from,
      text: payload.Text ? String(payload.Text) : null,
      providerMessageId: String(payload.MessageUUID),
      at: new Date(),
    });
    if (result.created) counts.inbound++;
    return;
  }
  counts.ignored++;
}

async function email(
  tx: TenantTx,
  connection: ChannelConnection,
  payload: Record<string, unknown>,
  counts: Counts,
) {
  // { "event": "bounce" | "complaint", "email": "...", "providerMessageId"?: "..." }
  const kind = String(payload.event ?? "");
  const address = String(payload.email ?? "")
    .trim()
    .toLowerCase();
  if (!["bounce", "complaint"].includes(kind) || !address.includes("@")) {
    counts.ignored++;
    return;
  }
  const existing = await tx.suppression.findFirst({
    where: { kind: "EMAIL", value: address, liftedAt: null },
  });
  if (!existing) {
    await tx.suppression.create({
      data: {
        organizationId: connection.organizationId,
        kind: "EMAIL",
        value: address,
        reason: kind === "bounce" ? "email bounced" : "spam complaint",
      },
    });
  }
  if (payload.providerMessageId) {
    const message = await tx.message.findFirst({
      where: { connectionId: connection.id, providerMessageId: String(payload.providerMessageId) },
    });
    if (message) await markFailed(tx, message, { reason: kind.toUpperCase() });
  }
  counts.statuses++;
}

export { deliverInline };

const phoneOrNull = (value: string): string | null => normalizePhone(value) ?? null;
