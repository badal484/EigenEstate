import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { type Db, type EncryptionService, rateLimitTake } from "@eigen/db";
import {
  createFakeEmbeddings,
  createVoyageEmbeddings,
  type EmbeddingAdapter,
} from "./embeddings/index.ts";
import { createAnthropicModel } from "./model/anthropic.ts";
import { createRuleBasedModel } from "./model/fake.ts";
import { createGeminiModel, DEFAULT_GEMINI_MODEL } from "./model/gemini.ts";
import type { ModelAdapter } from "./model/types.ts";
import type { AdvisorEngine, AdvisorLogger } from "./runtime/turn.ts";
import type { AdvisorServices } from "./tools/types.ts";

export type AdvisorProvider = "anthropic" | "gemini" | "fake";

/** The configuration the API and the worker pass in (from their validated environment). */
export interface AdvisorConfig {
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ADVISOR_MODEL_PROVIDER: "auto" | AdvisorProvider;
  ADVISOR_MODEL: string;
  ADVISOR_PROMPT_VERSION?: string;
  ADVISOR_EFFORT: "low" | "medium" | "high";
  ADVISOR_MAX_TOKENS: number;
  ADVISOR_USD_INR_RATE: number;
  VOYAGE_API_KEY?: string;
  EMBEDDING_PROVIDER: "auto" | "voyage" | "fake";
  ADVISOR_SECRET: string;
  API_PUBLIC_URL: string;
}

/**
 * Resolves which model provider to use from config:
 * explicit provider wins; "auto" prefers Gemini when only GEMINI_API_KEY is set or when
 * both keys are set and ADVISOR_MODEL is a Gemini model, otherwise Anthropic, otherwise fake.
 */
export function resolveAdvisorProvider(
  config: Pick<
    AdvisorConfig,
    "ADVISOR_MODEL_PROVIDER" | "ANTHROPIC_API_KEY" | "GEMINI_API_KEY" | "ADVISOR_MODEL"
  >,
): AdvisorProvider {
  if (config.ADVISOR_MODEL_PROVIDER !== "auto") return config.ADVISOR_MODEL_PROVIDER;
  const hasAnthropic = Boolean(config.ANTHROPIC_API_KEY?.trim());
  const hasGemini = Boolean(config.GEMINI_API_KEY?.trim());
  if (hasAnthropic && hasGemini) {
    return config.ADVISOR_MODEL.startsWith("gemini-") ? "gemini" : "anthropic";
  }
  if (hasAnthropic) return "anthropic";
  if (hasGemini) return "gemini";
  return "fake";
}

/** Picks a matching default model name if ADVISOR_MODEL still holds the other provider's default. */
export function resolveAdvisorModelName(
  config: Pick<AdvisorConfig, "ADVISOR_MODEL">,
  provider: AdvisorProvider,
): string {
  const model = config.ADVISOR_MODEL.trim();
  if (provider === "gemini") {
    return !model || model.startsWith("claude-") ? DEFAULT_GEMINI_MODEL : model;
  }
  if (provider === "anthropic") {
    return !model || model.startsWith("gemini-") ? "claude-opus-5-5" : model;
  }
  return "fake-rules";
}

export function modelFromConfig(config: AdvisorConfig): ModelAdapter {
  const provider = resolveAdvisorProvider(config);
  if (provider === "fake") return createRuleBasedModel();
  const model = resolveAdvisorModelName(config, provider);
  if (provider === "gemini") {
    return createGeminiModel({
      apiKey: config.GEMINI_API_KEY,
      model,
      maxTokens: config.ADVISOR_MAX_TOKENS,
      effort: config.ADVISOR_EFFORT,
    });
  }
  return createAnthropicModel({
    apiKey: config.ANTHROPIC_API_KEY,
    model,
    maxTokens: config.ADVISOR_MAX_TOKENS,
    effort: config.ADVISOR_EFFORT,
  });
}

export function embeddingsFromConfig(config: AdvisorConfig): EmbeddingAdapter {
  const useReal =
    config.EMBEDDING_PROVIDER === "voyage" ||
    (config.EMBEDDING_PROVIDER === "auto" && Boolean(config.VOYAGE_API_KEY));
  return useReal && config.VOYAGE_API_KEY
    ? createVoyageEmbeddings({ apiKey: config.VOYAGE_API_KEY })
    : createFakeEmbeddings();
}

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString();
const sign = (secret: string, purpose: string, body: string) =>
  createHmac("sha256", secret).update(`${purpose}.${body}`).digest("base64url");

/** A signed, expiring token (purpose-bound): "<body>.<signature>". */
export function signToken(
  secret: string,
  purpose: string,
  data: Record<string, unknown>,
  ttlMs: number,
) {
  const body = b64(JSON.stringify({ ...data, exp: Date.now() + ttlMs }));
  return `${body}.${sign(secret, purpose, body)}`;
}

export function verifyToken<T extends Record<string, unknown>>(
  secret: string,
  purpose: string,
  token: string,
): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(secret, purpose, body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(unb64(body)) as T & { exp: number };
    return typeof data.exp === "number" && data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

/** Shared files reach customers through a link that works for 7 days. */
export const MEDIA_LINK_TTL_MS = 7 * 24 * 60 * 60_000;

export function servicesFromConfig(
  config: AdvisorConfig,
  db: Db,
  encryption?: Pick<EncryptionService, "encrypt">,
): AdvisorServices {
  return {
    embeddings: embeddingsFromConfig(config),
    mediaLink: ({ organizationId, fileId }) =>
      `${config.API_PUBLIC_URL}/api/v1/public/advisor/media?token=${signToken(
        config.ADVISOR_SECRET,
        "advisor-media",
        { o: organizationId, f: fileId },
        MEDIA_LINK_TTL_MS,
      )}`,
    rateLimit: (key, limit, windowMs) =>
      rateLimitTake(db, createHash("sha256").update(key).digest("hex"), limit, windowMs),
    codeSecret: config.ADVISOR_SECRET,
    encryption,
  };
}

export function engineFromConfig(
  config: AdvisorConfig,
  db: Db,
  options: {
    log?: AdvisorLogger;
    model?: ModelAdapter;
    encryption?: Pick<EncryptionService, "encrypt">;
  } = {},
): AdvisorEngine {
  return {
    db,
    model: options.model ?? modelFromConfig(config),
    promptVersion:
      process.env.NODE_ENV === "production" ? undefined : config.ADVISOR_PROMPT_VERSION,
    services: servicesFromConfig(config, db, options.encryption),
    usdToInr: config.ADVISOR_USD_INR_RATE,
    maxTokens: config.ADVISOR_MAX_TOKENS,
    log: options.log,
  };
}
