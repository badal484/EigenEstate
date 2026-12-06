import type { TenantTx } from "@eigen/db";
import { openPlatformSecret, platformBillingConfig } from "@eigen/db";
import { FAKE_WEBHOOK_SECRET, fakeProvider } from "./adapters/fake.ts";
import { razorpayProvider } from "./adapters/razorpay.ts";
import { type PaymentProvider, ProviderError } from "./adapters/types.ts";

export interface BillingProviderEnv {
  NODE_ENV: string;
  MASTER_ENCRYPTION_KEY: string;
  APP_BASE_URL: string;
  /** Tests: Razorpay's HTTP replaced (no network). */
  razorpayFetch?: typeof fetch;
  razorpayBaseUrl?: string;
}

/** The provider chosen in the platform billing settings (FAKE is refused in production). */
export async function paymentProviderFor(
  tx: TenantTx,
  env: BillingProviderEnv,
): Promise<PaymentProvider> {
  const config = await platformBillingConfig(tx);
  if (config.provider === "FAKE") {
    if (env.NODE_ENV === "production")
      throw new ProviderError("NOT_CONFIGURED", "FAKE in production");
    return fakeProvider({ appBaseUrl: env.APP_BASE_URL });
  }
  if (!config.razorpayKeyId || !config.razorpayKeySecretEnc)
    throw new ProviderError("NOT_CONFIGURED");
  return razorpayProvider({
    keyId: config.razorpayKeyId,
    keySecret: openPlatformSecret(env.MASTER_ENCRYPTION_KEY, config.razorpayKeySecretEnc),
    fetch: env.razorpayFetch,
    baseUrl: env.razorpayBaseUrl,
  });
}

/** The webhook secret for a provider (FAKE uses a fixed local secret; never in production). */
export async function webhookSecretFor(
  tx: TenantTx,
  provider: "RAZORPAY" | "FAKE",
  env: Pick<BillingProviderEnv, "NODE_ENV" | "MASTER_ENCRYPTION_KEY">,
): Promise<string | null> {
  if (provider === "FAKE") return env.NODE_ENV === "production" ? null : FAKE_WEBHOOK_SECRET;
  const config = await platformBillingConfig(tx);
  if (!config.razorpayWebhookSecretEnc) return null;
  return openPlatformSecret(env.MASTER_ENCRYPTION_KEY, config.razorpayWebhookSecretEnc);
}
