import { type ChannelAdapter, ProviderError, providerFetch, retryableStatus } from "./types.ts";

/**
 * Plivo SMS for India. Every SMS carries the DLT entity id, the registered template id and a
 * registered header (sender id); an SMS without them is never sent (the hub blocks it first).
 * CHECK Plivo's current India parameters (dlt_entity_id, dlt_template_id) before going live.
 */
export function createPlivoAdapter(deps: {
  apiUrl: string;
  settings: Record<string, unknown>;
  secrets: Record<string, string>;
}): ChannelAdapter {
  const authId = String(deps.settings.authId ?? "");
  const auth = Buffer.from(`${authId}:${deps.secrets.authToken ?? ""}`).toString("base64");
  return {
    provider: "PLIVO",
    async send(message) {
      if (!message.dlt) throw new ProviderError("DLT_MISSING", "SMS without a DLT template", false);
      const res = await providerFetch(
        `${deps.apiUrl}/v1/Account/${encodeURIComponent(authId)}/Message/`,
        {
          method: "POST",
          headers: { authorization: `Basic ${auth}`, "content-type": "application/json" },
          body: JSON.stringify({
            src: message.dlt.header ?? deps.settings.defaultHeader,
            dst: message.to.replace(/^\+/, ""),
            text: message.text,
            dlt_entity_id: deps.settings.dltEntityId,
            dlt_template_id: message.dlt.templateId,
            ...(message.statusCallbackUrl
              ? { url: message.statusCallbackUrl, method: "POST" }
              : {}),
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        message_uuid?: string[];
        error?: string;
      };
      if (!res.ok) {
        throw new ProviderError(
          `PLIVO_${res.status}`,
          body.error ?? `HTTP ${res.status}`,
          retryableStatus(res.status),
        );
      }
      const id = body.message_uuid?.[0];
      if (!id) throw new ProviderError("PLIVO_NO_ID", "no message id returned", true);
      return { providerMessageId: id };
    },
  };
}

/** Plivo delivery status → hub status (null: nothing to record). */
export function mapPlivoStatus(status: string): "SENT" | "DELIVERED" | "FAILED" | null {
  switch (status.toLowerCase()) {
    case "sent":
    case "queued":
      return "SENT";
    case "delivered":
      return "DELIVERED";
    case "failed":
    case "undelivered":
    case "rejected":
      return "FAILED";
    default:
      return null;
  }
}
