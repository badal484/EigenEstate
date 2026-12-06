/**
 * Buyer service requests through the AI advisor (WhatsApp, chat, voice). Only a VERIFIED buyer
 * may create or read requests, and only their own (the database's advisor scope). The advisor
 * confirms the reference and the promised reply time from the company's settings; it never
 * promises a refund or an outcome, and serious complaints and refund requests go to a person.
 */
import {
  checkEntitlement,
  createServiceRequest,
  serviceCalendar,
  serviceDeskSettings,
} from "@eigen/db";
import {
  addBusinessHours,
  findServiceReference,
  SERVICE_CATEGORIES,
  serviceTargetHours,
  speakCode,
  speakDateTime,
} from "@eigen/shared";
import { z } from "zod";
import { defineTool, ToolFailure } from "./types.ts";

const requestView = z.object({
  reference: z.string(),
  category: z.enum(SERVICE_CATEGORIES),
  status: z.string(),
  promisedBy: z.string().nullable(),
  lastUpdate: z.string().nullable(),
  /** For voice: the reference read out character by character, and the promised time in words. */
  speakable: z.string(),
});

export const createServiceRequestTool = defineTool({
  name: "create_service_request",
  description:
    "Record a verified buyer's request to the company (payment question, document request, possession, a snag or defect, complaint, cancellation or refund request, loan support). Returns the reference and the promised reply time to tell the buyer. Photos the buyer sent in this conversation are added to it. Never promise an outcome, a refund or an amount.",
  input: z.object({
    category: z.enum(SERVICE_CATEGORIES),
    subject: z.string().trim().min(3).max(200),
    description: z.string().max(4000).default(""),
  }),
  output: z.object({
    reference: z.string().nullable(),
    promisedBy: z.string().nullable(),
    speakable: z.string(),
    photosAdded: z.number().int(),
    note: z.string(),
  }),
  permission: "advisor.service.manage",
  needsContact: true,
  needsVerified: true,
  async run(ctx, input) {
    const contactId = ctx.session.contactId!;
    const entitled = await checkEntitlement(ctx.tx, ctx.orgId, "SERVICE_DESK", { now: ctx.now });
    if (!entitled.allowed) {
      // No service desk in the plan: the details go to a person as a task (handover).
      ctx.effects.handover = {
        reason: "OTHER",
        summary: `${input.category}: ${input.subject}`.slice(0, 500),
        needs: input.description.slice(0, 500) || null,
      };
      return {
        reference: null,
        promisedBy: null,
        speakable: "",
        photosAdded: 0,
        note: "No service desk in this company's plan: a person will follow up. Do not give a reference or a time.",
      };
    }
    // Photos sent in this conversation in the last two hours go on a request made in the same
    // session (one request for one leaking tap, however many photos).
    const since = new Date(ctx.now.getTime() - 2 * 3_600_000);
    const existing = await ctx.tx.serviceRequest.findFirst({
      where: {
        advisorSessionId: ctx.session.id,
        category: input.category,
        status: { in: ["NEW", "OPEN"] },
        createdAt: { gte: since },
      },
    });
    const request =
      existing ??
      (await createServiceRequest(ctx.tx, {
        orgId: ctx.orgId,
        contactId,
        category: input.category,
        subject: input.subject,
        description: input.description,
        source:
          ctx.session.channel === "VOICE"
            ? "VOICE"
            : ctx.session.channel === "WHATSAPP"
              ? "WHATSAPP"
              : "WEB_CHAT",
        advisorSessionId: ctx.session.id,
        actor: ctx.actor,
        now: ctx.now,
      }));
    const photos = await ctx.tx.message.findMany({
      where: {
        contactId,
        direction: "INBOUND",
        mediaKey: { not: null },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "asc" },
      take: 10,
    });
    let photosAdded = 0;
    for (const p of photos) {
      const already = await ctx.tx.serviceRequestMessage.findFirst({
        where: { requestId: request.id, notificationMessageId: p.id },
      });
      if (already) continue;
      await ctx.tx.serviceRequestMessage.create({
        data: {
          organizationId: ctx.orgId,
          requestId: request.id,
          author: "BUYER",
          body: "[photo]",
          notificationMessageId: p.id,
          createdAt: ctx.now,
        },
      });
      photosAdded++;
    }
    const settings = await serviceDeskSettings(ctx.tx, ctx.orgId);
    const promised =
      request.dueAt ??
      addBusinessHours(
        serviceCalendar(settings),
        ctx.now,
        serviceTargetHours(request.category, settings.targets as Record<string, unknown>),
      );
    if (
      request.flagTerms.length ||
      input.category === "COMPLAINT" ||
      input.category === "CANCELLATION_OR_REFUND_REQUEST"
    ) {
      ctx.effects.handover = {
        reason: input.category === "CANCELLATION_OR_REFUND_REQUEST" ? "OTHER" : "COMPLAINT",
        summary: `${request.reference}: ${input.subject}`.slice(0, 500),
        needs: null,
      };
    }
    const locale = ctx.session.locale;
    return {
      reference: request.reference,
      promisedBy: promised.toISOString(),
      speakable: `${speakCode(request.reference, locale)}. ${speakDateTime(promised.toISOString(), locale, ctx.now)}`,
      photosAdded,
      note:
        input.category === "CANCELLATION_OR_REFUND_REQUEST"
          ? "A person will review the request with the booking and the agreed terms. Never mention or estimate any amount, and promise nothing."
          : "Tell the buyer the reference and the time. Promise nothing else.",
    };
  },
});

export const getServiceRequestStatus = defineTool({
  name: "get_service_request_status",
  description:
    "The status of the verified buyer's own service requests (by reference if they give one, else the latest). Read the speakable text on calls.",
  input: z.object({ reference: z.string().max(40).optional() }),
  output: z.object({ requests: z.array(requestView) }),
  permission: "advisor.service.manage",
  needsContact: true,
  needsVerified: true,
  async run(ctx, input) {
    const reference = input.reference ? findServiceReference(input.reference) : null;
    if (input.reference && !reference) throw new ToolFailure("NOT_FOUND");
    // The database shows the advisor only this buyer's requests.
    const rows = await ctx.tx.serviceRequest.findMany({
      where: reference ? { reference } : {},
      orderBy: { createdAt: "desc" },
      take: reference ? 1 : 3,
    });
    const locale = ctx.session.locale;
    const requests = [];
    for (const r of rows) {
      const last = await ctx.tx.serviceRequestMessage.findFirst({
        where: { requestId: r.id, internal: false, author: { in: ["STAFF", "AI"] } },
        orderBy: { createdAt: "desc" },
      });
      requests.push({
        reference: r.reference,
        category: r.category,
        status: r.status,
        promisedBy: r.dueAt?.toISOString() ?? null,
        lastUpdate: last?.body.slice(0, 300) ?? null,
        speakable: `${speakCode(r.reference, locale)}: ${r.status.toLowerCase().replace(/_/g, " ")}${r.dueAt ? `, ${speakDateTime(r.dueAt.toISOString(), locale, ctx.now)}` : ""}`,
      });
    }
    return { requests };
  },
});
