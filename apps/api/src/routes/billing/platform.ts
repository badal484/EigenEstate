import {
  issueCreditNote,
  platformBillingAccounts,
  platformBillingConfig,
  platformCreditWallet,
  platformRecordPayment,
  platformSavePlan,
  platformSetBillingSuspended,
  sealPlatformSecret,
} from "@eigen/db";
import {
  AppError,
  ErrorCode,
  billingPlanSchema,
  planBodySchema,
  platformBillingConfigBodySchema,
  platformBillingConfigSchema,
  platformBillingListSchema,
  platformCreditBodySchema,
  platformCreditNoteBodySchema,
  platformRecordPaymentBodySchema,
  platformSuspendBodySchema,
  todayIn,
} from "@eigen/shared";
import type { PlatformBillingConfig } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { requirePlatformAdmin } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { billingErrorToApp, planView } from "./common.ts";

const tags = ["platform"];
const orgParams = z.object({ id: z.uuid() });
const ok = z.object({ ok: z.literal(true), id: z.uuid().nullable() });
const hint = (sealed: string | null) => (sealed ? "set" : null);

const configView = (c: PlatformBillingConfig) => ({
  legalName: c.legalName,
  gstin: c.gstin,
  stateCode: c.stateCode,
  address: c.address,
  email: c.email,
  sac: c.sac,
  gstRateBp: c.gstRateBp,
  provider: c.provider,
  razorpayKeyId: c.razorpayKeyId,
  razorpayKeySecretHint: hint(c.razorpayKeySecretEnc),
  razorpayWebhookSecretHint: hint(c.razorpayWebhookSecretEnc),
  lowBalanceMinor: c.lowBalanceMinor.toString(),
  graceCreditMinor: c.graceCreditMinor.toString(),
  graceDays: c.graceDays,
  trialCreditMinor: c.trialCreditMinor.toString(),
  newCompanyTrial: c.newCompanyTrial,
});

/**
 * Billing tools for Eigen Estate staff (two-step login required; anyone else gets "not
 * found"). Cross-company reads and the manual credit, suspension and recorded payment go
 * through narrow, audited database functions. A credit note is written in the company's own
 * context after the staff action is audited (the one place the API uses a system context for
 * billing).
 */
export const platformBillingRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;

    app.get(
      "/platform/billing/companies",
      {
        schema: {
          tags,
          summary: "Companies with their plan, status, unpaid invoices and wallet",
          querystring: z.object({
            page: z.coerce.number().int().min(1).default(1),
            pageSize: z.coerce.number().int().min(1).max(100).default(25),
          }),
          response: { 200: platformBillingListSchema },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const r = await db.withUser(auth.user.id, (tx) =>
          platformBillingAccounts(tx, {
            limit: req.query.pageSize,
            offset: (req.query.page - 1) * req.query.pageSize,
          }),
        );
        return {
          total: r.total,
          items: r.items.map((i) => ({
            ...i,
            unpaidMinor: i.unpaidMinor.toString(),
            walletMinor: i.walletMinor.toString(),
            trialEndsAt: i.trialEndsAt?.toISOString() ?? null,
          })),
        };
      },
    );

    app.post(
      "/platform/billing/companies/:id/credit",
      {
        schema: {
          tags,
          summary: "Manual wallet credit (reason required; audited)",
          params: orgParams,
          body: platformCreditBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const id = await db.withUser(auth.user.id, (tx) =>
          platformCreditWallet(tx, {
            organizationId: req.params.id,
            amountMinor: BigInt(req.body.amountMinor),
            reason: req.body.reason,
          }),
        );
        return { ok: true as const, id };
      },
    );

    app.post(
      "/platform/billing/companies/:id/suspend",
      {
        schema: {
          tags,
          summary: "Set or clear the SUSPENDED billing flag (staff only; audited)",
          params: orgParams,
          body: platformSuspendBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        if (req.body.suspended && !req.body.reason) throw new AppError(ErrorCode.NOTE_REQUIRED);
        await db.withUser(auth.user.id, (tx) =>
          platformSetBillingSuspended(tx, {
            organizationId: req.params.id,
            suspended: req.body.suspended,
            reason: req.body.reason,
          }),
        );
        return { ok: true as const, id: null };
      },
    );

    app.post(
      "/platform/billing/companies/:id/payments",
      {
        schema: {
          tags,
          summary: "Record a bank transfer, with any TDS the customer deducted (audited)",
          params: orgParams,
          body: platformRecordPaymentBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const id = await db.withUser(auth.user.id, (tx) =>
          platformRecordPayment(tx, {
            organizationId: req.params.id,
            invoiceId: req.body.invoiceId,
            amountMinor: BigInt(req.body.amountMinor),
            tdsMinor: BigInt(req.body.tdsMinor),
            reference: req.body.reference,
          }),
        );
        return { ok: true as const, id };
      },
    );

    app.post(
      "/platform/billing/companies/:id/credit-notes",
      {
        schema: {
          tags,
          summary: "Issue a credit note against an invoice (own number series; audited)",
          params: orgParams,
          body: platformCreditNoteBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const orgId = req.params.id;
        await db.withUser(
          auth.user.id,
          (tx) =>
            tx.$executeRaw`SELECT billing_staff_audit('platform.billing.credit_note', ${orgId}::uuid,
            ${JSON.stringify({ invoiceId: req.body.invoiceId, taxableMinor: req.body.taxableMinor })}::jsonb)`,
        );
        const note = await db
          .withContext({ actor: "system", orgId }, async (tx) => {
            const invoice = await tx.invoice.findUnique({ where: { id: req.body.invoiceId } });
            if (!invoice || invoice.organizationId !== orgId || invoice.kind !== "INVOICE") {
              throw new AppError(ErrorCode.NOT_FOUND);
            }
            return issueCreditNote(tx, {
              orgId,
              invoiceId: invoice.id,
              taxableMinor: BigInt(req.body.taxableMinor),
              reason: req.body.reason,
              issueDate: todayIn("Asia/Kolkata"),
              createdByUserId: auth.user.id,
              actor: { type: "USER", userId: auth.user.id, label: "Eigen Estate staff" },
            });
          })
          .catch(billingErrorToApp);
        return { ok: true as const, id: note.id };
      },
    );

    app.get(
      "/platform/billing/plans",
      {
        schema: {
          tags,
          summary: "Every plan version",
          response: { 200: z.object({ items: z.array(billingPlanSchema) }) },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const plans = await db.withUser(auth.user.id, (tx) =>
          tx.billingPlan.findMany({
            orderBy: [{ sortOrder: "asc" }, { code: "asc" }, { version: "desc" }],
          }),
        );
        return { items: plans.map(planView) };
      },
    );

    app.post(
      "/platform/billing/plans",
      {
        schema: {
          tags,
          summary: "Save a plan as a new version (companies keep their version until they change)",
          body: planBodySchema,
          response: { 200: billingPlanSchema },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const b = req.body;
        const plan = await db.withUser(auth.user.id, (tx) =>
          platformSavePlan(tx, {
            ...b,
            name: b.name,
            monthlyPriceMinor: BigInt(b.monthlyPriceMinor),
            yearlyPriceMinor: BigInt(b.yearlyPriceMinor),
            extraSeatMinor: BigInt(b.extraSeatMinor),
            extraNumberMinor: BigInt(b.extraNumberMinor),
          }),
        );
        return planView(plan);
      },
    );

    app.get(
      "/platform/billing/config",
      {
        schema: {
          tags,
          summary: "Our billing settings (secrets are never returned)",
          response: { 200: platformBillingConfigSchema },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        return configView(await db.withUser(auth.user.id, (tx) => platformBillingConfig(tx)));
      },
    );

    app.put(
      "/platform/billing/config",
      {
        schema: {
          tags,
          summary: "Change our billing settings (Razorpay secrets stored encrypted)",
          body: platformBillingConfigBodySchema,
          response: { 200: platformBillingConfigSchema },
        },
      },
      async (req) => {
        const auth = requirePlatformAdmin(req);
        const b = req.body;
        const saved = await db.withUser(auth.user.id, async (tx) => {
          await tx.$executeRaw`SELECT billing_staff_audit('platform.billing.config_saved', NULL,
            ${JSON.stringify({ provider: b.provider })}::jsonb)`;
          const current = await platformBillingConfig(tx);
          const keySecret = b.razorpayKeySecret
            ? sealPlatformSecret(env.MASTER_ENCRYPTION_KEY, b.razorpayKeySecret)
            : current.razorpayKeySecretEnc;
          const webhookSecret = b.razorpayWebhookSecret
            ? sealPlatformSecret(env.MASTER_ENCRYPTION_KEY, b.razorpayWebhookSecret)
            : current.razorpayWebhookSecretEnc;
          if (b.provider === "RAZORPAY" && (!b.razorpayKeyId || !keySecret || !webhookSecret)) {
            throw new AppError(ErrorCode.PAYMENT_PROVIDER_NOT_CONFIGURED);
          }
          if (b.provider === "FAKE" && env.NODE_ENV === "production") {
            throw new AppError(ErrorCode.PAYMENT_PROVIDER_NOT_CONFIGURED);
          }
          return tx.platformBillingConfig.update({
            where: { id: 1 },
            data: {
              legalName: b.legalName,
              gstin: b.gstin,
              stateCode: b.stateCode,
              address: b.address,
              email: b.email,
              provider: b.provider,
              razorpayKeyId: b.razorpayKeyId,
              razorpayKeySecretEnc: keySecret,
              razorpayWebhookSecretEnc: webhookSecret,
              lowBalanceMinor: BigInt(b.lowBalanceMinor),
              graceCreditMinor: BigInt(b.graceCreditMinor),
              graceDays: b.graceDays,
              trialCreditMinor: BigInt(b.trialCreditMinor),
              ...(b.newCompanyTrial === undefined ? {} : { newCompanyTrial: b.newCompanyTrial }),
              updatedByUserId: auth.user.id,
            },
          });
        });
        return configView(saved);
      },
    );
  };
