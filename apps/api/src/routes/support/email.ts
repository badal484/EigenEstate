import { addServiceMessage, addTicketMessage, createServiceRequest, createTicket } from "@eigen/db";
import {
  AppError,
  ErrorCode,
  findServiceReference,
  serviceEmailBodySchema,
  supportEmailBodySchema,
} from "@eigen/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppContext } from "../../lib/context.ts";
import { supportCall } from "./common.ts";

const tags = ["support"];
const result = z.object({ kind: z.enum(["NEW", "REPLY"]), id: z.uuid() });
const EMAIL_ACTOR = { type: "SYSTEM" as const, label: "email-in" };

/**
 * Email in (Prompt 10), development simulators for the inbound email adapter (never registered
 * in production; the provider adapter is on the launch checklist). Support email: the sender
 * must be an active member; "#1234" in the subject replies on that ticket. Service email: the
 * address names the company; the sender must be a known buyer email; a reference in the subject
 * replies on that request. The company comes from the address, never from the body.
 */
export const supportEmailRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    if (env.NODE_ENV === "production") return;

    app.post(
      "/dev/support/email-in",
      {
        schema: {
          tags,
          summary: "Simulate an email to support (development)",
          body: supportEmailBodySchema,
          response: { 200: result },
        },
      },
      async (req) => {
        const b = req.body;
        const senders = await db.prisma.$queryRaw<
          Array<{ user_id: string; organization_id: string }>
        >`
          SELECT user_id, organization_id FROM support_email_sender(${b.from})`;
        const sender = senders[0];
        if (!sender) throw new AppError(ErrorCode.NOT_FOUND);
        const number = Number(b.subject.match(/#(\d{3,9})/)?.[1] ?? NaN);
        return supportCall(() =>
          db.withContext({ actor: "system", orgId: sender.organization_id }, async (tx) => {
            const existing = Number.isFinite(number)
              ? await tx.supportTicket.findFirst({ where: { number, status: { not: "MERGED" } } })
              : null;
            if (existing) {
              await addTicketMessage(tx, {
                ticketId: existing.id,
                author: "CUSTOMER",
                authorUserId: sender.user_id,
                body: b.text,
                actor: EMAIL_ACTOR,
              });
              return { kind: "REPLY" as const, id: existing.id };
            }
            const t = await createTicket(tx, {
              orgId: sender.organization_id,
              subject: b.subject,
              body: b.text,
              category: "OTHER",
              priority: "NORMAL",
              source: "EMAIL",
              requesterUserId: sender.user_id,
              actor: EMAIL_ACTOR,
            });
            return { kind: "NEW" as const, id: t.id };
          }),
        );
      },
    );

    app.post(
      "/dev/service/email-in",
      {
        schema: {
          tags: ["service-desk"],
          summary: "Simulate a buyer's email to the service address (development)",
          body: serviceEmailBodySchema,
          response: { 200: result },
        },
      },
      async (req) => {
        const b = req.body;
        const rows = await db.prisma.$queryRaw<Array<{ org: string | null }>>`
          SELECT service_desk_org_for_email(${b.to}) AS org`;
        const orgId = rows[0]?.org;
        if (!orgId) throw new AppError(ErrorCode.NOT_FOUND);
        return supportCall(() =>
          db.withContext({ actor: "system", orgId }, async (tx) => {
            const email = await tx.contactEmail.findFirst({
              where: { email: { equals: b.from, mode: "insensitive" } },
            });
            if (!email) throw new AppError(ErrorCode.NOT_FOUND);
            const reference = findServiceReference(b.subject);
            const existing = reference
              ? await tx.serviceRequest.findFirst({
                  where: { reference, contactId: email.contactId },
                })
              : null;
            if (existing) {
              await addServiceMessage(tx, {
                orgId,
                requestId: existing.id,
                author: "BUYER",
                body: b.text,
                actor: EMAIL_ACTOR,
              });
              return { kind: "REPLY" as const, id: existing.id };
            }
            const r = await createServiceRequest(tx, {
              orgId,
              contactId: email.contactId,
              category: "GENERAL",
              subject: b.subject,
              description: b.text,
              source: "EMAIL",
              actor: EMAIL_ACTOR,
            });
            return { kind: "NEW" as const, id: r.id };
          }),
        );
      },
    );
  };
