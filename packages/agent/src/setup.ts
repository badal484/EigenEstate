import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { type Db, type EncryptionService, rateLimitTake } from "@eigen/db";
import {
  createFakeEmbeddings,
  createVoyageEmbeddings,
  type EmbeddingAdapter,
} from "./embeddings/index.ts";
import { createAnthropicModel } from "./model/anthropic.ts";
import { createRuleBasedModel } from "./model/fake.ts";
import type { ModelAdapter } from "./model/types.ts";
import type { AdvisorEngine, AdvisorLogger } from "./runtime/turn.ts";
import type { AdvisorServices } from "./tools/types.ts";

/** The configuration the API and the worker pass in (from their validated environment). */
export interface AdvisorConfig {
  ANTHROPIC_API_KEY?: string;
  ADVISOR_MODEL_PROVIDER: "auto" | "anthropic" | "fake";
  ADVISOR_MODEL: string;
  ADVISOR_EFFORT: "low" | "medium" | "high";
  ADVISOR_MAX_TOKENS: number;
  ADVISOR_USD_INR_RATE: number;
  VOYAGE_API_KEY?: string;
  EMBEDDING_PROVIDER: "auto" | "voyage" | "fake";
  ADVISOR_SECRET: string;
  API_PUBLIC_URL: string;
}

export function modelFromConfig(config: AdvisorConfig): ModelAdapter {
  const useReal =
    config.ADVISOR_MODEL_PROVIDER === "anthropic" ||
    (config.ADVISOR_MODEL_PROVIDER === "auto" && Boolean(config.ANTHROPIC_API_KEY));
  if (!useReal) return createRuleBasedModel();
  return createAnthropicModel({
    apiKey: config.ANTHROPIC_API_KEY,
    model: config.ADVISOR_MODEL,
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
    services: servicesFromConfig(config, db, options.encryption),
    usdToInr: config.ADVISOR_USD_INR_RATE,
    maxTokens: config.ADVISOR_MAX_TOKENS,
    log: options.log,
  };
}
