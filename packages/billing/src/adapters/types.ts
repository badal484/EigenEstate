/**
 * A payment provider. Only the adapters in this folder talk to a provider (Razorpay over HTTPS,
 * or the FAKE twin for local use and tests). Card data and UPI PINs never touch our servers:
 * people pay on the provider's own payment-link page.
 */
export interface PaymentLinkRequest {
  /** Our billing_payments id: the provider's reference, so a retry never creates a second link. */
  paymentId: string;
  amountMinor: bigint;
  currency: string;
  description: string;
  customer: { name: string; email?: string | null };
  /** Back to our app after paying. */
  callbackUrl?: string | null;
  expiresAt?: Date | null;
}

export interface PaymentProvider {
  readonly name: "RAZORPAY" | "FAKE";
  createCustomer(input: {
    name: string;
    email?: string | null;
    gstin?: string | null;
  }): Promise<{ id: string }>;
  createOrder(input: {
    receipt: string;
    amountMinor: bigint;
    currency: string;
  }): Promise<{ id: string }>;
  createPaymentLink(input: PaymentLinkRequest): Promise<{ id: string; url: string }>;
  fetchPayment(id: string): Promise<{ id: string; status: string; amountMinor: bigint }>;
  refund(input: {
    providerPaymentId: string;
    amountMinor: bigint;
    receipt: string;
  }): Promise<{ id: string }>;
}

export class ProviderError extends Error {
  constructor(
    readonly code: "NOT_CONFIGURED" | "REQUEST_FAILED" | "BAD_RESPONSE",
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "ProviderError";
  }
}
