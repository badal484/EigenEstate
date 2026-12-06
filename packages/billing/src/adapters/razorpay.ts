import { type PaymentLinkRequest, type PaymentProvider, ProviderError } from "./types.ts";

/**
 * Razorpay (test mode locally; live keys only in production, from the encrypted platform
 * configuration). Basic auth with the key id and secret. Idempotency: the payment link carries
 * our payment id as `reference_id` (Razorpay refuses a second link with the same reference, and
 * we then fetch the existing one); orders and refunds carry our id as the receipt.
 * Tests replace `fetch` (no network).
 */
export function razorpayProvider(options: {
  keyId: string;
  keySecret: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}): PaymentProvider {
  const base = options.baseUrl ?? "https://api.razorpay.com/v1";
  const doFetch = options.fetch ?? fetch;
  const auth = `Basic ${Buffer.from(`${options.keyId}:${options.keySecret}`).toString("base64")}`;

  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new ProviderError("REQUEST_FAILED", (err as Error).message);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new ProviderError("BAD_RESPONSE", `status ${res.status}`);
    }
    if (!res.ok) {
      const description =
        (json as { error?: { description?: string } } | null)?.error?.description ?? "";
      throw new ProviderError("REQUEST_FAILED", `${res.status} ${description}`.trim());
    }
    return json as T;
  }

  const paise = (value: unknown) => {
    if (typeof value !== "number" || !Number.isInteger(value)) {
      throw new ProviderError("BAD_RESPONSE", "amount");
    }
    return BigInt(value);
  };

  return {
    name: "RAZORPAY",
    async createCustomer(input) {
      const r = await call<{ id: string }>("POST", "/customers", {
        name: input.name.slice(0, 50),
        email: input.email ?? undefined,
        gstin: input.gstin ?? undefined,
        fail_existing: "0",
      });
      return { id: r.id };
    },
    async createOrder(input) {
      const r = await call<{ id: string }>("POST", "/orders", {
        amount: Number(input.amountMinor),
        currency: input.currency,
        receipt: input.receipt.slice(0, 40),
      });
      return { id: r.id };
    },
    async createPaymentLink(input: PaymentLinkRequest) {
      const body = {
        amount: Number(input.amountMinor),
        currency: input.currency,
        description: input.description.slice(0, 2048),
        reference_id: input.paymentId,
        customer: { name: input.customer.name, email: input.customer.email ?? undefined },
        notify: { sms: false, email: false },
        reminder_enable: false,
        notes: { eigen_payment_id: input.paymentId },
        callback_url: input.callbackUrl ?? undefined,
        callback_method: input.callbackUrl ? "get" : undefined,
        expire_by: input.expiresAt ? Math.floor(input.expiresAt.getTime() / 1000) : undefined,
      };
      try {
        const r = await call<{ id: string; short_url: string }>("POST", "/payment_links", body);
        return { id: r.id, url: r.short_url };
      } catch (err) {
        if (!(err instanceof ProviderError) || !/reference/i.test(err.message)) throw err;
        // A retry after a lost response: the link exists already.
        const list = await call<{ payment_links?: Array<{ id: string; short_url: string }> }>(
          "GET",
          `/payment_links?reference_id=${encodeURIComponent(input.paymentId)}`,
        );
        const found = list.payment_links?.[0];
        if (!found) throw err;
        return { id: found.id, url: found.short_url };
      }
    },
    async fetchPayment(id) {
      const r = await call<{ id: string; status: string; amount: number }>(
        "GET",
        `/payments/${encodeURIComponent(id)}`,
      );
      return { id: r.id, status: r.status, amountMinor: paise(r.amount) };
    },
    async refund(input) {
      const r = await call<{ id: string }>(
        "POST",
        `/payments/${encodeURIComponent(input.providerPaymentId)}/refund`,
        { amount: Number(input.amountMinor), speed: "normal", receipt: input.receipt.slice(0, 40) },
      );
      return { id: r.id };
    },
  };
}
