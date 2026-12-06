import {
  buildRazorpayWebhook,
  FAKE_WEBHOOK_SECRET,
  receiveBillingWebhook,
  signWebhook,
} from "@eigen/billing";
import { AppError, ErrorCode } from "@eigen/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";

const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const out = z.object({ ok: z.literal(true), duplicate: z.boolean() });

/**
 * The payment provider's webhook (Prompt 9). The signature is checked over the exact bytes
 * received; only a verified delivery is stored (raw, once per event id) and the worker
 * processes it later. Nothing here changes a payment, an invoice or the wallet.
 *
 * In development the FAKE provider's payment page posts to `/billing/fake-pay/:linkId`, which
 * builds a webhook in Razorpay's format, signs it with the local FAKE secret and sends it
 * through the same verification and processing path. That route does not exist in production.
 */
export const billingWebhookRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    app.removeContentTypeParser(["application/json"]);
    app.addContentTypeParser(["application/json"], { parseAs: "buffer" }, (_req, body, done) =>
      done(null, body),
    );

    app.post(
      "/public/billing/webhooks/razorpay",
      {
        config: { rateLimit: { max: 600, timeWindow: 60_000 } },
        schema: {
          tags: ["public"],
          summary: "Razorpay webhook (X-Razorpay-Signature over the raw body)",
          response: { 200: out },
        },
      },
      async (req) => {
        const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
        const receipt = await receiveBillingWebhook(db, {
          provider: "RAZORPAY",
          rawBody: raw,
          signature: header(req.headers["x-razorpay-signature"]),
          eventIdHeader: header(req.headers["x-razorpay-event-id"]),
          env,
        });
        if (!receipt.ok) {
          req.log.warn({ reason: receipt.reason }, "billing webhook rejected");
          throw new AppError(ErrorCode.WEBHOOK_SIGNATURE_INVALID);
        }
        return { ok: true as const, duplicate: receipt.duplicate };
      },
    );
  };

/** Development only (never registered in production): see billingWebhookRoutes. */
export const fakePayRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    if (env.NODE_ENV === "production") return;

    app.post(
      "/billing/fake-pay/:linkId",
      {
        schema: {
          tags: ["billing"],
          summary: "Development only: pay or fail a FAKE payment link",
          params: z.object({ linkId: z.string().regex(/^plink_fake_[a-f0-9]{1,40}$/) }),
          body: z.object({ outcome: z.enum(["PAID", "FAILED"]) }),
          response: { 200: out },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.manage");
        const payment = found(
          await db.withMember(m, (tx) =>
            tx.billingPayment.findUnique({ where: { providerLinkId: req.params.linkId } }),
          ),
        );
        if (payment.provider !== "FAKE") throw new AppError(ErrorCode.NOT_FOUND);
        const now = new Date();
        const rawBody = buildRazorpayWebhook({
          event: req.body.outcome === "PAID" ? "payment_link.paid" : "payment.failed",
          linkId: req.params.linkId,
          paymentId: `pay_fake_${payment.id.replace(/-/g, "").slice(0, 14)}_${now.getTime()}`,
          ourPaymentId: payment.id,
          amountMinor: payment.amountMinor,
          at: now,
          reason: req.body.outcome === "FAILED" ? "payment_cancelled" : undefined,
        });
        const receipt = await receiveBillingWebhook(db, {
          provider: "FAKE",
          rawBody,
          signature: signWebhook(rawBody, FAKE_WEBHOOK_SECRET),
          eventIdHeader: undefined,
          env,
        });
        if (!receipt.ok) throw new AppError(ErrorCode.PAYMENT_PROVIDER_NOT_CONFIGURED);
        return { ok: true as const, duplicate: receipt.duplicate };
      },
    );
  };
