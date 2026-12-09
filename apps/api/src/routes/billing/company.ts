import {
  billableSeats,
  choosePlan,
  platformBillingConfig,
  requestInvoicePayment,
  requestTopup,
  topupQuote,
  TOPUP_MAX_MINOR,
  TOPUP_MIN_MINOR,
  walletBalance,
} from "@eigen/db";
import { readInvoicePdf } from "@eigen/billing";
import {
  AppError,
  billingDetailsBodySchema,
  billingDetailsSchema,
  billingOverviewSchema,
  billingPaymentSchema,
  billingPlanSchema,
  billingStatusSchema,
  calendarDateFromDb,
  choosePlanBodySchema,
  choosePlanResultSchema,
  ErrorCode,
  idParamsSchema,
  invoiceDetailSchema,
  invoiceSummarySchema,
  paiseInputSchema,
  topupBodySchema,
  topupQuoteSchema,
  walletSchema,
} from "@eigen/shared";
import type { BillingAccount, BillingPayment } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import {
  billingErrorToApp,
  billingStatusView,
  invoiceDetail,
  invoiceSummary,
  planView,
  usageView,
} from "./common.ts";

const tags = ["billing"];

const detailsView = (a: BillingAccount) => ({
  legalName: a.legalName,
  gstin: a.gstin,
  stateCode: a.stateCode,
  address: a.address,
  billingEmail: a.billingEmail,
});

export const paymentView = (p: BillingPayment) => ({
  id: p.id,
  purpose: p.purpose,
  status: p.status,
  amountMinor: p.amountMinor.toString(),
  walletCreditMinor: p.walletCreditMinor.toString(),
  invoiceId: p.invoiceId,
  linkUrl: p.linkUrl,
  failureReason: p.failureReason,
  paidAt: p.paidAt?.toISOString() ?? null,
});

/**
 * The company's billing (Prompt 9): plan, usage, wallet, invoices and payments. Reading needs
 * `billing.view`; choosing a plan, paying, topping up and changing details need `billing.manage`
 * (OWNER by default). Payments are made on the provider's page: card data and UPI PINs never
 * reach our servers, and nothing is credited until the provider's verified webhook says so.
 */
export const billingRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/billing/status",
      {
        schema: {
          tags,
          summary: "Billing status for banners (any member)",
          response: { 200: billingStatusSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        return db.withMember(m, (tx) => billingStatusView(tx, m.orgId));
      },
    );

    app.get(
      "/billing",
      {
        schema: { tags, summary: "Billing overview", response: { 200: billingOverviewSchema } },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        return db.withMember(m, async (tx) => {
          const account = found(
            await tx.billingAccount.findUnique({ where: { organizationId: m.orgId } }),
          );
          const [plan, nextPlan, seats, status, config] = await Promise.all([
            tx.billingPlan.findUniqueOrThrow({ where: { id: account.planId } }),
            account.nextPlanId
              ? tx.billingPlan.findUnique({ where: { id: account.nextPlanId } })
              : null,
            billableSeats(tx, m.orgId),
            billingStatusView(tx, m.orgId),
            platformBillingConfig(tx),
          ]);
          const usage = await usageView(tx, m.orgId, plan);
          return {
            status,
            plan: planView(plan),
            interval: account.interval,
            nextPlan: nextPlan ? planView(nextPlan) : null,
            nextInterval: account.nextInterval,
            periodStart: account.periodStart ? calendarDateFromDb(account.periodStart) : null,
            periodEnd: account.periodEnd ? calendarDateFromDb(account.periodEnd) : null,
            seats,
            period: usage.period,
            usage: usage.usage,
            details: detailsView(account),
            provider: config.provider,
          };
        });
      },
    );

    app.get(
      "/billing/plans",
      {
        schema: {
          tags,
          summary: "Plans that can be chosen",
          response: { 200: z.object({ items: z.array(billingPlanSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        const plans = await db.withMember(m, (tx) =>
          tx.billingPlan.findMany({
            where: { active: true, isPublic: true, NOT: { code: "TRIAL" } },
            orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
          }),
        );
        return { items: plans.map(planView) };
      },
    );

    app.post(
      "/billing/plan",
      {
        schema: {
          tags,
          summary:
            "Choose a plan (a first plan starts when its payment is made; otherwise an upgrade starts now and other changes at the next invoice)",
          body: choosePlanBodySchema,
          response: { 200: choosePlanResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.manage");
        return db
          .withMember(m, async (tx) => {
            const result = await choosePlan(tx, {
              orgId: m.orgId,
              planId: req.body.planId,
              interval: req.body.interval,
              actor: actorOf(m.auth),
              userId: m.userId,
            });
            const payment = result.paymentId
              ? { id: result.paymentId }
              : result.invoiceId
                ? await requestInvoicePayment(tx, {
                    orgId: m.orgId,
                    invoiceId: result.invoiceId,
                    actor: actorOf(m.auth),
                    userId: m.userId,
                  })
                : null;
            return { ...result, paymentId: payment?.id ?? null };
          })
          .catch(billingErrorToApp);
      },
    );

    app.get(
      "/billing/usage",
      {
        schema: {
          tags,
          summary: "This month's usage against the plan",
          response: {
            200: z.object({
              period: z.string(),
              usage: billingOverviewSchema.shape.usage,
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        return db.withMember(m, async (tx) => {
          const account = found(
            await tx.billingAccount.findUnique({ where: { organizationId: m.orgId } }),
          );
          const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id: account.planId } });
          return usageView(tx, m.orgId, plan);
        });
      },
    );

    app.get(
      "/billing/wallet",
      {
        schema: {
          tags,
          summary: "Wallet balance and its entries (newest first)",
          querystring: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
          response: { 200: walletSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        return db.withMember(m, async (tx) => {
          const [balance, config, entries] = await Promise.all([
            walletBalance(tx, m.orgId),
            platformBillingConfig(tx),
            tx.walletEntry.findMany({
              where: { organizationId: m.orgId },
              orderBy: { createdAt: "desc" },
              take: req.query.limit,
            }),
          ]);
          return {
            balanceMinor: balance.toString(),
            lowBalanceMinor: config.lowBalanceMinor.toString(),
            graceCreditMinor: config.graceCreditMinor.toString(),
            entries: entries.map((e) => ({
              id: e.id,
              kind: e.kind,
              amountMinor: e.amountMinor.toString(),
              reason: e.reason,
              sourceType: e.sourceType,
              note: e.note,
              createdAt: e.createdAt.toISOString(),
            })),
          };
        });
      },
    );

    app.get(
      "/billing/wallet/quote",
      {
        schema: {
          tags,
          summary: "What a top-up costs with GST",
          querystring: z.object({ creditMinor: paiseInputSchema }),
          response: { 200: topupQuoteSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        const credit = BigInt(req.query.creditMinor);
        if (credit < TOPUP_MIN_MINOR || credit > TOPUP_MAX_MINOR) {
          throw new AppError(ErrorCode.BILLING_AMOUNT_INVALID);
        }
        const q = await db.withMember(m, (tx) => topupQuote(tx, m.orgId, credit));
        return {
          creditMinor: q.creditMinor.toString(),
          taxMinor: q.taxMinor.toString(),
          totalMinor: q.totalMinor.toString(),
        };
      },
    );

    app.post(
      "/billing/wallet/topup",
      {
        schema: {
          tags,
          summary: "Ask for a wallet top-up payment link (credited only after a verified payment)",
          body: topupBodySchema,
          response: { 200: billingPaymentSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.manage");
        const payment = await db
          .withMember(m, (tx) =>
            requestTopup(tx, {
              orgId: m.orgId,
              creditMinor: BigInt(req.body.creditMinor),
              actor: actorOf(m.auth),
              userId: m.userId,
              requestId: req.body.requestId,
            }),
          )
          .catch(billingErrorToApp);
        return paymentView(payment);
      },
    );

    app.get(
      "/billing/payments/:id",
      {
        schema: {
          tags,
          summary: "A payment request (the screen waits here for its link and its result)",
          params: idParamsSchema,
          response: { 200: billingPaymentSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        const p = await db.withMember(m, (tx) =>
          tx.billingPayment.findUnique({ where: { id: req.params.id } }),
        );
        return paymentView(found(p));
      },
    );

    app.get(
      "/billing/invoices",
      {
        schema: {
          tags,
          summary: "Invoices and credit notes (newest first)",
          response: { 200: z.object({ items: z.array(invoiceSummarySchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        const rows = await db.withMember(m, (tx) =>
          tx.invoice.findMany({
            where: { organizationId: m.orgId },
            orderBy: [{ issueDate: "desc" }, { number: "desc" }],
            take: 200,
          }),
        );
        return { items: rows.map(invoiceSummary) };
      },
    );

    app.get(
      "/billing/invoices/:id",
      {
        schema: {
          tags,
          summary: "One invoice or credit note",
          params: idParamsSchema,
          response: { 200: invoiceDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        return db.withMember(m, async (tx) => {
          const invoice = found(await tx.invoice.findUnique({ where: { id: req.params.id } }));
          const notes = await tx.invoice.findMany({
            where: { creditNoteForId: invoice.id },
            orderBy: { issueDate: "asc" },
          });
          return invoiceDetail(invoice, notes);
        });
      },
    );

    app.get(
      "/billing/invoices/:id/pdf",
      {
        schema: {
          tags,
          summary: "The invoice PDF (stored encrypted; decrypted for this download only)",
          params: idParamsSchema,
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "billing.view");
        const { invoice, bytes } = await db.withMember(m, async (tx) => {
          const invoice = found(await tx.invoice.findUnique({ where: { id: req.params.id } }));
          if (!invoice.pdfKey) throw new AppError(ErrorCode.DOCUMENT_NOT_READY);
          const bytes = await readInvoicePdf(tx, {
            orgId: m.orgId,
            pdfKey: invoice.pdfKey,
            store: ctx.documents.store,
            encryption: ctx.encryption,
          });
          return { invoice, bytes };
        });
        return reply
          .header("content-type", "application/pdf")
          .header("cache-control", "private, no-store")
          .header(
            "content-disposition",
            `attachment; filename="${invoice.number.replace(/\//g, "-")}.pdf"`,
          )
          .send(bytes);
      },
    );

    app.post(
      "/billing/invoices/:id/pay",
      {
        schema: {
          tags,
          summary: "Ask for a payment link for an open invoice",
          params: idParamsSchema,
          response: { 200: billingPaymentSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.manage");
        const payment = await db
          .withMember(m, async (tx) => {
            found(await tx.invoice.findUnique({ where: { id: req.params.id } }));
            return requestInvoicePayment(tx, {
              orgId: m.orgId,
              invoiceId: req.params.id,
              actor: actorOf(m.auth),
              userId: m.userId,
            });
          })
          .catch(billingErrorToApp);
        return paymentView(payment);
      },
    );

    app.get(
      "/billing/details",
      {
        schema: {
          tags,
          summary: "Billing details printed on invoices",
          response: { 200: billingDetailsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.view");
        const account = await db.withMember(m, (tx) =>
          tx.billingAccount.findUnique({ where: { organizationId: m.orgId } }),
        );
        return detailsView(found(account));
      },
    );

    app.put(
      "/billing/details",
      {
        schema: {
          tags,
          summary: "Change billing details (used from the next invoice; issued ones never change)",
          body: billingDetailsBodySchema,
          response: { 200: billingDetailsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "billing.manage");
        const account = await db.withMember(m, (tx) =>
          tx.billingAccount.update({
            where: { organizationId: m.orgId },
            data: {
              legalName: req.body.legalName,
              gstin: req.body.gstin,
              stateCode: req.body.stateCode,
              address: req.body.address,
              billingEmail: req.body.billingEmail,
            },
          }),
        );
        return detailsView(account);
      },
    );
  };
