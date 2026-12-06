import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PaymentEvent } from "@eigen/db";

/**
 * Razorpay webhooks: the X-Razorpay-Signature header is the hex HMAC-SHA256 of the RAW body with
 * the webhook secret. Anything else is refused. X-Razorpay-Event-Id identifies a delivery, so a
 * replay is stored and processed only once.
 */
export function signWebhook(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  signature: string | undefined | null,
  secret: string | null | undefined,
): boolean {
  if (!signature || !secret || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(signWebhook(rawBody, secret), "hex");
  const given = Buffer.from(signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const entity = <T extends z.ZodRawShape>(shape: T) => z.object({ entity: z.object(shape) });
const webhookSchema = z.object({
  event: z.string().max(100),
  created_at: z.number().int().nonnegative(),
  payload: z
    .object({
      payment_link: entity({
        id: z.string().max(100),
        reference_id: z.string().max(100).nullish(),
      }).optional(),
      payment: entity({
        id: z.string().max(100),
        amount: z.number().int().nonnegative(),
        error_code: z.string().max(100).nullish(),
        error_reason: z.string().max(200).nullish(),
        notes: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).nullish(),
      }).optional(),
    })
    .passthrough(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads a verified Razorpay webhook into our own words (null: an event we do not use). */
export function parseRazorpayWebhook(
  rawBody: string,
  provider: "RAZORPAY" | "FAKE",
): (PaymentEvent & { eventType: string }) | null {
  const parsed = webhookSchema.safeParse(JSON.parse(rawBody));
  if (!parsed.success) return null;
  const w = parsed.data;
  const link = w.payload.payment_link?.entity;
  const payment = w.payload.payment?.entity;
  const notes = payment?.notes && !Array.isArray(payment.notes) ? payment.notes : {};
  const ourId =
    typeof notes.eigen_payment_id === "string" && UUID.test(notes.eigen_payment_id)
      ? notes.eigen_payment_id
      : link?.reference_id && UUID.test(link.reference_id)
        ? link.reference_id
        : null;
  const base = {
    provider,
    eventType: w.event,
    linkId: link?.id ?? null,
    providerPaymentId: payment?.id ?? null,
    ourPaymentId: ourId,
    amountMinor: payment ? BigInt(payment.amount) : null,
    occurredAt: new Date(w.created_at * 1000),
  };
  switch (w.event) {
    case "payment_link.paid":
      return { ...base, kind: "PAID" };
    case "payment.failed":
      return {
        ...base,
        kind: "FAILED",
        reason: (payment?.error_reason ?? payment?.error_code ?? "FAILED").slice(0, 100),
      };
    case "payment_link.expired":
    case "payment_link.cancelled":
      return { ...base, kind: "EXPIRED", reason: w.event };
    default:
      return null;
  }
}

/** The event id of a delivery: the header, or a hash of the body when it is missing. */
export function webhookEventId(header: string | undefined | null, rawBody: string): string {
  if (header && /^[A-Za-z0-9_\-:.]{1,200}$/.test(header)) return header;
  return `sha256:${createHmac("sha256", "event-id").update(rawBody).digest("hex")}`;
}

/** A webhook body in Razorpay's format (the FAKE provider and tests). */
export function buildRazorpayWebhook(input: {
  event: "payment_link.paid" | "payment.failed" | "payment_link.expired";
  linkId: string;
  paymentId: string;
  ourPaymentId: string;
  amountMinor: bigint;
  at: Date;
  reason?: string;
}): string {
  return JSON.stringify({
    entity: "event",
    event: input.event,
    created_at: Math.floor(input.at.getTime() / 1000),
    payload: {
      payment_link: { entity: { id: input.linkId, reference_id: input.ourPaymentId } },
      payment: {
        entity: {
          id: input.paymentId,
          amount: Number(input.amountMinor),
          error_reason: input.reason ?? null,
          notes: { eigen_payment_id: input.ourPaymentId },
        },
      },
    },
  });
}
