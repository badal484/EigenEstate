import type { ModelUsage } from "./types.ts";

/**
 * Prices per million tokens in US dollars (Anthropic list prices, checked 2026-12; Gemini 3.x
 * from aistudio.google.com/docs/pricing, Standard tier, checked 2026-12-06: 3.6 and 3.8 Flash
 * double on 1 January 2027). Used only
 * for estimates and budgets; the provider's invoice is the truth. Unknown models are priced
 * like the most expensive known model so that budgets err on the safe side.
 */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5, cacheRead: 0.025, cacheWrite: 0 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4, cacheRead: 0.01, cacheWrite: 0 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite: 0 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite: 0 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, cacheRead: 0.075, cacheWrite: 0 },
  "gemini-2.5-pro": { input: 1.25, output: 10, cacheRead: 0.31, cacheWrite: 0 },
  "gemini-2.0-flash": { input: 0.1, output: 0.4, cacheRead: 0.025, cacheWrite: 0 },
};
const FALLBACK_PRICE: ModelPrice = MODEL_PRICES["claude-fable-5-2"]!;

/** Estimated cost in paise (rounded up), with the dollar rate from config. */
export function estimateCostPaise(model: string, usage: ModelUsage, usdToInr: number): bigint {
  if (model.startsWith("fake")) return 0n;
  const price = MODEL_PRICES[model.replace(/^(anthropic|gemini):/, "")] ?? FALLBACK_PRICE;
  const dollars =
    (usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheReadTokens * price.cacheRead +
      usage.cacheWriteTokens * price.cacheWrite) /
    1_000_000;
  return BigInt(Math.ceil(dollars * usdToInr * 100));
}
