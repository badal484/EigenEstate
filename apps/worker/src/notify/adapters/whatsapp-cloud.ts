import {
  type ChannelAdapter,
  ProviderError,
  providerFetch,
  retryableStatus,
  type WhatsappAdmin,
} from "./types.ts";

/**
 * Meta WhatsApp Cloud API. Messages: POST {graph}/{phone-number-id}/messages. Templates:
 * {graph}/{waba-id}/message_templates. Statuses and incoming messages arrive by webhook.
 * CHECK against Meta's current API version and error codes before going live.
 */
export function createWhatsappCloudAdapter(deps: {
  graphUrl: string;
  settings: Record<string, unknown>;
  secrets: Record<string, string>;
}): ChannelAdapter & WhatsappAdmin {
  const phoneNumberId = String(deps.settings.phoneNumberId ?? "");
  const wabaId = String(deps.settings.wabaId ?? "");
  const headers = {
    authorization: `Bearer ${deps.secrets.accessToken ?? ""}`,
    "content-type": "application/json",
  };

  async function call(path: string, init: RequestInit = {}) {
    const res = await providerFetch(`${deps.graphUrl}/${path}`, { ...init, headers });
    const body = (await res.json().catch(() => ({}))) as {
      error?: { code?: number; message?: string };
    } & Record<string, unknown>;
    if (!res.ok) {
      const code = body.error?.code;
      // 131047: outside the 24-hour window; 132xxx: template problems; 131026: undeliverable.
      throw new ProviderError(
        `META_${code ?? res.status}`,
        body.error?.message ?? `HTTP ${res.status}`,
        retryableStatus(res.status) || code === 130429 || code === 131056,
      );
    }
    return body;
  }

  return {
    provider: "META",
    async send(message) {
      const to = message.to.replace(/^\+/, "");
      const payload = message.whatsappTemplate
        ? {
            messaging_product: "whatsapp",
            to,
            type: "template",
            template: {
              name: message.whatsappTemplate.name,
              language: { code: message.whatsappTemplate.language },
              components: message.whatsappTemplate.params.length
                ? [
                    {
                      type: "body",
                      parameters: message.whatsappTemplate.params.map((text) => ({
                        type: "text",
                        text,
                      })),
                    },
                  ]
                : [],
            },
          }
        : message.media
          ? message.media.contentType.startsWith("image/")
            ? {
                messaging_product: "whatsapp",
                to,
                type: "image",
                image: {
                  link: message.media.url,
                  ...(message.text ? { caption: message.text } : {}),
                },
              }
            : {
                messaging_product: "whatsapp",
                to,
                type: "document",
                document: {
                  link: message.media.url,
                  filename: message.media.fileName,
                  ...(message.text ? { caption: message.text } : {}),
                },
              }
          : { messaging_product: "whatsapp", to, type: "text", text: { body: message.text } };
      const body = await call(`${phoneNumberId}/messages`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const id = (body.messages as Array<{ id: string }> | undefined)?.[0]?.id;
      if (!id) throw new ProviderError("META_NO_ID", "no message id returned", true);
      return { providerMessageId: id };
    },
    async submitTemplate(t) {
      const body = await call(`${wabaId}/message_templates`, {
        method: "POST",
        body: JSON.stringify({
          name: t.name,
          language: t.language,
          category: t.category,
          components: [
            {
              type: "BODY",
              text: t.body,
              ...(t.examples.length ? { example: { body_text: [t.examples] } } : {}),
            },
          ],
        }),
      });
      return {
        providerTemplateId: String(body.id ?? ""),
        status: String(body.status ?? "PENDING"),
      };
    },
    async templateStatuses() {
      const body = await call(
        `${wabaId}/message_templates?fields=name,language,status,rejected_reason,id&limit=200`,
      );
      return ((body.data as Array<Record<string, string>>) ?? []).map((t) => ({
        name: t.name ?? "",
        language: t.language ?? "",
        status: t.status ?? "",
        reason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
        id: t.id ?? "",
      }));
    },
    async numberHealth() {
      const body = await call(`${phoneNumberId}?fields=quality_rating,messaging_limit_tier`);
      return {
        qualityRating: (body.quality_rating as string) ?? null,
        messagingLimit: (body.messaging_limit_tier as string) ?? null,
      };
    },
  };
}

/** Meta template status → our approval status. */
export function mapMetaTemplateStatus(
  status: string,
): "SUBMITTED" | "APPROVED" | "REJECTED" | "PAUSED" {
  switch (status.toUpperCase()) {
    case "APPROVED":
      return "APPROVED";
    case "REJECTED":
    case "DISABLED":
      return "REJECTED";
    case "PAUSED":
      return "PAUSED";
    default:
      return "SUBMITTED";
  }
}
