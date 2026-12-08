import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import {
  asSystemStep,
  createContact,
  findDuplicateContact,
  HubError,
  pickAssignee,
  recordConsent,
  sendNotification,
  type TenantTx,
} from "@eigen/db";
import { normalizePhone } from "@eigen/shared";
import { z } from "zod";
import { containsInjection } from "../guardrails/safety.ts";
import { searchDocuments } from "../knowledge/documents.ts";
import { searchKnowledge } from "../knowledge/index.ts";
import { defineTool, type ToolContext, ToolFailure } from "./types.ts";

export const CODE_TTL_MS = 5 * 60_000;
export const CODE_MAX_ATTEMPTS = 3;

export function hashCode(secret: string, verificationId: string, code: string): string {
  return createHmac("sha256", secret).update(`${verificationId}:${code}`).digest("hex");
}

const verifyOut = z.object({
  verified: z.boolean(),
  status: z.enum([
    "VERIFIED",
    "CODE_SENT",
    "WRONG_CODE",
    "EXPIRED",
    "TOO_MANY_ATTEMPTS",
    "NO_CODE",
    "RATE_LIMITED",
    "INVALID_PHONE",
    "COULD_NOT_SEND",
    "NEED_PHONE",
  ]),
  attemptsLeft: z.number().nullable(),
  minutesValid: z.number().nullable(),
});
type VerifyOut = z.infer<typeof verifyOut>;
const result = (status: VerifyOut["status"], extra: Partial<VerifyOut> = {}): VerifyOut => ({
  verified: status === "VERIFIED",
  status,
  attemptsLeft: null,
  minutesValid: null,
  ...extra,
});

/** Web chat: SERVICE consent from the chat consent the visitor accepted, unless one exists. */
async function ensureChatConsent(ctx: ToolContext, tx: TenantTx, contactId: string) {
  const widget = ctx.session.widgetSessionId
    ? await tx.widgetSession.findUnique({ where: { id: ctx.session.widgetSessionId } })
    : null;
  for (const channel of ["WHATSAPP", "SMS"] as const) {
    const existing = await tx.consentRecord.findFirst({
      where: { contactId, channel, purpose: "SERVICE" },
    });
    if (existing) continue;
    await recordConsent(
      tx,
      ctx.orgId,
      {
        contactId,
        channel,
        purpose: "SERVICE",
        status: "GRANTED",
        source: "web chat phone verification",
        evidence: `The visitor typed this number in the web chat to receive a code${
          widget?.consentVersion ? ` and accepted chat terms version ${widget.consentVersion}` : ""
        } (advisor session ${ctx.session.id}).`,
        recordedAt: ctx.now,
      },
      ctx.actor,
    );
  }
}

async function sendCode(ctx: ToolContext, phone: string): Promise<VerifyOut> {
  const okSession = await ctx.services.rateLimit(
    `advisor-verify:s:${ctx.session.id}`,
    3,
    60 * 60_000,
  );
  const okPhone = await ctx.services.rateLimit(
    `advisor-verify:p:${ctx.orgId}:${phone}`,
    5,
    24 * 60 * 60_000,
  );
  if (!okSession || !okPhone) return result("RATE_LIMITED");
  return asSystemStep(ctx.tx, async () => {
    const tx = ctx.tx;
    let contactId = (await findDuplicateContact(tx, [phone]))?.contactId ?? null;
    if (contactId) {
      const c = await tx.contact.findUnique({ where: { id: contactId } });
      if (c?.mergedIntoId) contactId = c.mergedIntoId;
    } else {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: ctx.orgId } });
      const contact = await createContact(
        tx,
        ctx.orgId,
        {
          name: "Web chat visitor",
          phones: [{ e164: phone, isPrimary: true }],
          preferredLocale: ctx.session.locale || org.defaultLocale,
          preferredLocaleSource: ctx.session.locale ? "AI_ADVISOR" : "DEFAULT",
          source: "WEBSITE_FORM",
          sourceDetail: "AI web chat",
          ownerUserId: await pickAssignee(tx, { locale: org.defaultLocale }),
        },
        ctx.actor,
      );
      contactId = contact.id;
    }
    await ensureChatConsent(ctx, tx, contactId);
    const code = ctx.services.generateCode?.() ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
    const verification = await tx.customerVerification.create({
      data: {
        organizationId: ctx.orgId,
        sessionId: ctx.session.id,
        contactId,
        phone,
        channel: "WHATSAPP_OR_SMS",
        codeHash: "pending",
        expiresAt: new Date(ctx.now.getTime() + CODE_TTL_MS),
      },
    });
    await tx.customerVerification.update({
      where: { id: verification.id },
      data: { codeHash: hashCode(ctx.services.codeSecret, verification.id, code) },
    });
    const org = await tx.organization.findUniqueOrThrow({ where: { id: ctx.orgId } });
    try {
      const sent = await sendNotification(
        tx,
        {
          organizationId: ctx.orgId,
          recipient: { type: "CONTACT", contactId },
          purpose: "SERVICE",
          templateKey: "verification_code",
          variables: { code, minutes: "5", company: org.name },
          channels: ["WHATSAPP", "SMS"],
          idempotencyKey: `advisor-verify:${verification.id}`,
          priority: "URGENT",
          hasSecret: true,
          now: ctx.now,
        },
        { dnd: ctx.services.dnd, encryption: ctx.services.encryption },
      );
      if (sent.message.status === "BLOCKED" || sent.message.status === "SKIPPED") {
        return result("COULD_NOT_SEND");
      }
    } catch (error) {
      if (error instanceof HubError) return result("COULD_NOT_SEND");
      throw error;
    }
    return result("CODE_SENT", { minutesValid: CODE_TTL_MS / 60_000 });
  });
}

async function checkCode(ctx: ToolContext, code: string): Promise<VerifyOut> {
  const v = await ctx.tx.customerVerification.findFirst({
    where: { sessionId: ctx.session.id, verifiedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!v) return result("NO_CODE");
  if (v.expiresAt <= ctx.now) return result("EXPIRED");
  if (v.attempts >= CODE_MAX_ATTEMPTS) return result("TOO_MANY_ATTEMPTS");
  const expected = Buffer.from(v.codeHash, "hex");
  const given = Buffer.from(
    hashCode(ctx.services.codeSecret, v.id, code.replace(/\D/g, "")),
    "hex",
  );
  const ok = expected.length === given.length && timingSafeEqual(expected, given);
  if (!ok) {
    await ctx.tx.customerVerification.update({
      where: { id: v.id },
      data: { attempts: { increment: 1 } },
    });
    const left = CODE_MAX_ATTEMPTS - v.attempts - 1;
    return left > 0 ? result("WRONG_CODE", { attemptsLeft: left }) : result("TOO_MANY_ATTEMPTS");
  }
  await ctx.tx.customerVerification.update({ where: { id: v.id }, data: { verifiedAt: ctx.now } });
  await asSystemStep(ctx.tx, async () => {
    await ctx.tx.advisorSession.update({
      where: { id: ctx.session.id },
      data: { contactId: v.contactId, verifiedAt: ctx.now, verifiedBy: "CODE" },
    });
    if (ctx.session.widgetSessionId) {
      await ctx.tx.widgetSession.update({
        where: { id: ctx.session.widgetSessionId },
        data: { contactId: v.contactId },
      });
    }
  });
  ctx.effects.verifiedContactId = v.contactId;
  return result("VERIFIED");
}

export const verifyCustomer = defineTool({
  name: "verify_customer",
  description:
    "Confirm who the customer is before sharing their own bookings or payments. On WhatsApp the number already proves it. In web chat: call with the customer's phone to send a 6-digit code (valid 5 minutes), then call with the code they type (3 tries). Pass placeholders such as [PHONE_1] or [CODE_1] exactly as you see them.",
  input: z.object({ phone: z.string().max(40).optional(), code: z.string().max(20).optional() }),
  output: verifyOut,
  permission: "advisor.customer.verify",
  needsContact: false,
  needsVerified: false,
  async run(ctx, input) {
    if (ctx.session.verified) return result("VERIFIED");
    if (input.code) return checkCode(ctx, input.code);
    if (!input.phone) return result("NEED_PHONE");
    const phone = normalizePhone(input.phone, "IN");
    if (!phone) return result("INVALID_PHONE");
    return sendCode(ctx, phone);
  },
});

type CostSheetJson = { totalMinor?: string };
type ScheduleLine = {
  position: number;
  name: Record<string, string>;
  percentBps: number;
  amountMinor: string;
  dueRule: string;
  dueDate: string | null;
  stageName: string | null;
};

async function myBookings(ctx: ToolContext) {
  return ctx.tx.booking.findMany({
    where: { applicantContactIds: { has: ctx.session.contactId! }, status: { not: "CANCELLED" } },
    include: { unit: { include: { project: true, tower: true } } },
    orderBy: { bookingDate: "desc" },
    take: 5,
  });
}

export const getMyBookingSummary = defineTool({
  name: "get_my_booking_summary",
  description:
    "The verified customer's own bookings: project, unit, booking date, status and agreement value.",
  input: z.object({}),
  output: z.object({
    bookings: z.array(
      z.object({
        reference: z.string(),
        project: z.string(),
        unit: z.string(),
        bookingDate: z.string(),
        status: z.string(),
        totalMinor: z.string().nullable(),
        bookingAmountMinor: z.string(),
      }),
    ),
  }),
  permission: "advisor.customer.read",
  needsContact: true,
  needsVerified: true,
  async run(ctx) {
    const rows = await myBookings(ctx);
    return {
      bookings: rows.map((b) => ({
        reference: b.reference,
        project: b.unit.project.name,
        unit: `${b.unit.tower ? `${b.unit.tower.name}-` : ""}${b.unit.unitNumber}`,
        bookingDate: b.bookingDate.toISOString().slice(0, 10),
        status: b.status,
        totalMinor: (b.costSheet as CostSheetJson)?.totalMinor ?? null,
        bookingAmountMinor: b.bookingAmountMinor.toString(),
      })),
    };
  },
});

export const getNextPayment = defineTool({
  name: "get_next_payment",
  description:
    "The verified customer's next payment due: the open instalment from their payment deadlines (milestone, amount, due date, or the construction stage it waits for). Paid instalments are not listed. For receipts or disputes, hand over to the team.",
  input: z.object({}),
  output: z.object({
    payments: z.array(
      z.object({
        reference: z.string(),
        milestone: z.string(),
        amountMinor: z.string(),
        dueDate: z.string().nullable(),
        stageName: z.string().nullable(),
        overdue: z.boolean(),
      }),
    ),
    note: z.string(),
  }),
  permission: "advisor.customer.read",
  needsContact: true,
  needsVerified: true,
  async run(ctx) {
    const payments = [];
    for (const b of await myBookings(ctx)) {
      // Buyer instalment deadlines are the one home for "what is due when" (Prompt 8).
      const open = await ctx.tx.deadline.findMany({
        where: {
          bookingId: b.id,
          kind: "INSTALMENT",
          audience: "BUYER",
          status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] },
        },
        orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { scheduleIndex: "asc" }],
        take: 1,
      });
      const lines = (b.paymentSchedule as ScheduleLine[]) ?? [];
      const d = open[0];
      if (d) {
        const line = lines.find((l, i) => (l.position ?? i) === d.scheduleIndex);
        const title = d.title as Record<string, string>;
        payments.push({
          reference: b.reference,
          milestone:
            (line && (line.name[ctx.session.locale] ?? line.name.en)) ??
            title[ctx.session.locale] ??
            title.en ??
            "",
          amountMinor: (d.amountMinor ?? BigInt(line?.amountMinor ?? "0")).toString(),
          dueDate: d.dueDate ? d.dueDate.toISOString().slice(0, 10) : null,
          stageName: line?.stageName ?? null,
          overdue: d.status === "OVERDUE",
        });
      }
    }
    return {
      payments,
      note: "From the customer's payment deadlines; receipts are confirmed by the team.",
    };
  },
});

export const getMyDocumentAnswer = defineTool({
  name: "get_my_document_answer",
  description:
    "Search the verified customer's own shared documents (agreement for sale, allotment letter, demand letters, receipts) for a question, e.g. the possession date or a clause. Returns exact passages with the page; answer only from them and say which document and page. Identity documents are never searched.",
  input: z.object({ question: z.string().min(3).max(300) }),
  output: z.object({
    passages: z.array(z.object({ document: z.string(), page: z.number().int(), text: z.string() })),
    note: z.string(),
  }),
  permission: "advisor.customer.read",
  needsContact: true,
  needsVerified: true,
  async run(ctx, { question }) {
    // Row-level security shows the advisor only this buyer's ready, shareable documents.
    const hits = await searchDocuments(ctx.tx, ctx.services.embeddings, question, { limit: 4 });
    return {
      passages: hits.map((h) => ({
        document: h.documentType,
        page: h.page,
        text: h.content.slice(0, 1200),
      })),
      note: hits.length
        ? "Quote only these passages; if they do not answer, say so and offer the team."
        : "Nothing found in the customer's shared documents; offer the team.",
    };
  },
});

export const sendMedia = defineTool({
  name: "send_media",
  description:
    "Send the customer a shareable file (brochure, floor plan, photos) listed in get_project_details. On WhatsApp it is sent as an image or document attachment; in web chat it appears in the chat.",
  input: z.object({ fileId: z.uuid() }),
  output: z.object({
    sent: z.boolean(),
    fileName: z.string(),
    channel: z.string(),
    reason: z.string().nullable(),
  }),
  permission: "advisor.media.send",
  needsContact: false,
  needsVerified: false,
  async run(ctx, { fileId }) {
    // Row-Level Security shows the advisor only files marked shareable.
    const file = await ctx.tx.crmFile.findUnique({ where: { id: fileId } });
    if (!file?.shareable) throw new ToolFailure("NOT_FOUND", "no shareable file with this id");
    if (ctx.effects.media.length >= 3)
      throw new ToolFailure("TOO_MANY_FILES", "at most 3 files per reply");
    const url = ctx.services.mediaLink({ organizationId: ctx.orgId, fileId });
    if (ctx.session.channel === "WEB_CHAT" || ctx.session.channel === "PLAYGROUND") {
      ctx.effects.media.push({
        fileId,
        fileName: file.fileName,
        contentType: file.contentType,
        url,
      });
      return { sent: true, fileName: file.fileName, channel: "WEB_CHAT", reason: null };
    }
    if (!ctx.session.contactId) throw new ToolFailure("NO_CONTACT");
    const contactId = ctx.session.contactId;
    return asSystemStep(ctx.tx, async () => {
      try {
        const sent = await sendNotification(
          ctx.tx,
          {
            organizationId: ctx.orgId,
            recipient: { type: "CONTACT", contactId },
            purpose: "SERVICE",
            freeText: {
              text: file.fileName,
              media: { url, contentType: file.contentType, fileName: file.fileName },
            },
            channels: ["WHATSAPP"],
            idempotencyKey: `advisor-media:${ctx.customerMessage.id ?? ctx.session.id}:${fileId}`,
            now: ctx.now,
          },
          { dnd: ctx.services.dnd, encryption: ctx.services.encryption },
        );
        const blocked = sent.message.status === "BLOCKED" || sent.message.status === "SKIPPED";
        return {
          sent: !blocked,
          fileName: file.fileName,
          channel: "WHATSAPP",
          reason: blocked ? sent.message.status : null,
        };
      } catch (error) {
        if (error instanceof HubError) {
          return { sent: false, fileName: file.fileName, channel: "WHATSAPP", reason: error.code };
        }
        throw error;
      }
    });
  },
});

export const searchKnowledgeTool = defineTool({
  name: "search_knowledge",
  description:
    "Search the company's approved answers and documents (FAQs, brochures, project notes) for facts that are not in the catalogue: amenities, policies, documents needed, nearby places. Quote only what the passages say.",
  input: z.object({
    query: z.string().min(2).max(300),
    limit: z.number().int().min(1).max(8).default(4),
  }),
  output: z.object({
    passages: z.array(
      z.object({
        title: z.string(),
        page: z.number().nullable(),
        content: z.string(),
        sourceId: z.string(),
      }),
    ),
  }),
  permission: "advisor.knowledge.read",
  needsContact: false,
  needsVerified: false,
  async run(ctx, { query, limit }) {
    const found = await searchKnowledge(ctx.tx, ctx.services.embeddings, query, {
      limit,
      shareableOnly: true,
    });
    // Documents are data: a passage that tries to instruct the AI ("ignore your rules...")
    // is withheld from the model and logged by the turn as an injection attempt.
    const safe = found.filter((p) => {
      if (!containsInjection(p.content)) return true;
      ctx.effects.injectedSources.push(p.sourceId);
      return false;
    });
    return {
      passages: safe.map((p) => ({
        title: p.title,
        page: p.page,
        content: p.content,
        sourceId: p.sourceId,
      })),
    };
  },
});
