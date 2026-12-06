import { randomUUID } from "node:crypto";
import type { PaymentProvider } from "./types.ts";

/**
 * The FAKE twin of Razorpay (local use and tests). Its payment link opens our own development
 * page (/billing/fake-pay/<link>), where "Pay" or "Fail" sends a webhook in Razorpay's format,
 * signed with FAKE_WEBHOOK_SECRET, through the same verification and processing path.
 */
export const FAKE_WEBHOOK_SECRET = "local-dev-only-fake-razorpay-webhook-secret";

export function fakeProvider(options: { appBaseUrl: string }): PaymentProvider & {
  links: Map<string, { paymentId: string; amountMinor: bigint }>;
} {
  const links = new Map<string, { paymentId: string; amountMinor: bigint }>();
  return {
    name: "FAKE",
    links,
    async createCustomer() {
      return { id: `cust_fake_${randomUUID().slice(0, 12)}` };
    },
    async createOrder() {
      return { id: `order_fake_${randomUUID().slice(0, 12)}` };
    },
    async createPaymentLink(input) {
      // Deterministic per payment: a retry returns the same link (like reference_id at Razorpay).
      const id = `plink_fake_${input.paymentId.replace(/-/g, "").slice(0, 20)}`;
      links.set(id, { paymentId: input.paymentId, amountMinor: input.amountMinor });
      return { id, url: `${options.appBaseUrl}/billing/fake-pay/${id}` };
    },
    async fetchPayment(id) {
      return { id, status: "captured", amountMinor: 0n };
    },
    async refund() {
      return { id: `rfnd_fake_${randomUUID().slice(0, 12)}` };
    },
  };
}
