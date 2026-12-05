import type { MessageChannel, WhatsappCategory } from "./channels.ts";

/**
 * Estimated cost per message in paise, for billing estimates (Prompt 10). These are rough
 * figures for India; CHECK THEM against each provider's current price list before relying
 * on them. Free-form WhatsApp replies inside the 24-hour window are free (service).
 */
export const ESTIMATED_COST_PAISE = {
  EMAIL: 1n,
  SMS: 20n,
  IN_APP: 0n,
  VOICE: 0n,
  WHATSAPP: { MARKETING: 88n, UTILITY: 13n, AUTHENTICATION: 13n, SERVICE: 0n },
} as const;

export function estimateCostPaise(
  channel: MessageChannel,
  waCategory: WhatsappCategory | null | undefined,
  options: { freeForm?: boolean } = {},
): bigint {
  if (channel !== "WHATSAPP") return ESTIMATED_COST_PAISE[channel];
  if (options.freeForm || !waCategory) return ESTIMATED_COST_PAISE.WHATSAPP.SERVICE;
  return ESTIMATED_COST_PAISE.WHATSAPP[waCategory];
}
