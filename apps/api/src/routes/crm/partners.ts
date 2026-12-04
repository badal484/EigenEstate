import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  createContact,
  createEnquiry,
  emitEvent,
  pickAssignee,
  recordConsent,
  type TenantTx,
} from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  attributionBodySchema,
  attributionSchema,
  ErrorCode,
  firmBodySchema,
  firmSchema,
  idParamsSchema,
  leadRegistrationBodySchema,
  leadRegistrationResultSchema,
  leadRegistrationSchema,
} from "@eigen/shared";
import { actorOf, type MemberAuth, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertNoAadhaar, found, tags } from "./common.ts";
import { partnerFirmOf } from "./contacts.ts";

type FirmRow = Prisma.ChannelPartnerFirmGetPayload<object>;
const firmView = (f: FirmRow, memberCount: number) => ({
  id: f.id,
  name: f.name,
  contactPerson: f.contactPerson,
  phone: f.phone as z.infer<typeof firmSchema>["phone"],
  email: f.email,
  reraAgentNumber: f.reraAgentNumber,
  reraState: f.reraState,
  gstin: f.gstin,
  pan: f.pan,
  status: f.status,
  commissionTerms: f.commissionTerms,
  memberCount,
  createdAt: f.createdAt.toISOString(),
});

const registrationView = (r: Prisma.LeadRegistrationGetPayload<object>) => ({
  id: r.id,
  firmId: r.firmId,
  contactId: r.contactId,
  enquiryId: r.enquiryId,
  projectId: r.projectId,
  registeredAt: r.registeredAt.toISOString(),
  protectionEndsAt: r.protectionEndsAt.toISOString(),
});

async function memberCounts(tx: TenantTx) {
  const rows = await tx.membership.groupBy({
    by: ["channelPartnerFirmId"],
    where: { channelPartnerFirmId: { not: null }, status: "ACTIVE" },
    _count: true,
  });
  return new Map(rows.map((r) => [r.channelPartnerFirmId!, r._count]));
}

/**
 * Registers a customer for a partner firm. The database serialises registrations of the same
 * phone and answers FREE / ALREADY_YOURS / PROTECTED; a refusal never says who holds the lead.
 */
export async function registerLead(
  tx: TenantTx,
  m: MemberAuth,
  firmId: string,
  b: z.infer<typeof leadRegistrationBodySchema>,
): Promise<z.infer<typeof leadRegistrationResultSchema>> {
  const firm = found(await tx.channelPartnerFirm.findUnique({ where: { id: firmId } }));
  if (firm.status !== "EMPANELLED") throw new AppError(ErrorCode.FORBIDDEN);
  if (b.projectId) found(await tx.project.findUnique({ where: { id: b.projectId } }));
  const rows = await tx.$queryRaw<
    Array<{ status: string; protection_ends_at: Date | null; contact_id: string | null }>
  >`SELECT * FROM crm_lead_protection(${b.phone}, ${firmId}::uuid)`;
  const answer = rows[0]!;
  if (answer.status === "ALREADY_YOURS") {
    return { result: "ALREADY_YOURS", protectionEndsAt: answer.protection_ends_at!.toISOString() };
  }
  if (answer.status === "PROTECTED") {
    await emitEvent(tx, {
      type: "lead.registration_rejected",
      organizationId: m.orgId,
      payload: { firmId, reason: "PROTECTED" },
      actor: actorOf(m.auth),
    });
    return { result: "NOT_ACCEPTED" };
  }
  const actor = actorOf(m.auth);
  let contactId = answer.contact_id;
  if (!contactId) {
    const c = await createContact(
      tx,
      m.orgId,
      {
        name: b.name,
        phones: [{ e164: b.phone, isPrimary: true }],
        emails: b.email ? [{ email: b.email }] : [],
        source: "CHANNEL_PARTNER",
        channelPartnerFirmId: firmId,
        ownerUserId: null,
      },
      actor,
    );
    contactId = c.id;
  }
  const settings = await tx.crmSettings.findFirst();
  const owner = await pickAssignee(tx, { projectId: b.projectId, locale: null, city: null });
  // The enquiry carries the firm, which also makes the contact visible to the firm.
  const enquiry = await createEnquiry(
    tx,
    m.orgId,
    {
      contactId,
      purpose: b.purpose,
      source: "CHANNEL_PARTNER",
      sourceDetail: null,
      ownerUserId: owner,
      channelPartnerFirmId: firmId,
      requirement: b.requirement,
      projectIds: b.projectId ? [b.projectId] : [],
      listingIds: [],
    },
    actor,
  );
  const reg = await tx.leadRegistration.create({
    data: {
      organizationId: m.orgId,
      firmId,
      registeredByUserId: m.userId,
      contactId,
      enquiryId: enquiry.id,
      projectId: b.projectId,
      e164: b.phone,
      protectionEndsAt: new Date(Date.now() + (settings?.protectionDays ?? 60) * 86_400_000),
    },
  });
  for (const channel of ["CALL", "WHATSAPP"] as const) {
    await recordConsent(
      tx,
      m.orgId,
      {
        contactId,
        channel,
        purpose: "SERVICE",
        status: "GRANTED",
        source: "channel partner registration",
        evidence: b.consentEvidence,
      },
      actor,
    );
  }
  await emitEvent(tx, {
    type: "lead.registered",
    organizationId: m.orgId,
    payload: { registrationId: reg.id, firmId, contactId, projectId: b.projectId },
    actor,
  });
  return { result: "REGISTERED", registration: registrationView(reg) };
}

export const partnerRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/crm/partner-firms",
      {
        schema: { tags, summary: "Channel partner firms", response: { 200: z.array(firmSchema) } },
      },
      async (req) => {
        const m = requireMember(req, "partners.view");
        return db.withMember(m, async (tx) => {
          const [firms, counts] = await Promise.all([
            tx.channelPartnerFirm.findMany({ orderBy: { name: "asc" } }),
            memberCounts(tx),
          ]);
          return firms.map((f) => firmView(f, counts.get(f.id) ?? 0));
        });
      },
    );

    app.post(
      "/crm/partner-firms",
      {
        schema: {
          tags,
          summary: "Add a partner firm",
          body: firmBodySchema,
          response: { 201: firmSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "partners.manage");
        assertNoAadhaar({
          name: req.body.name,
          commissionTerms: req.body.commissionTerms,
          contactPerson: req.body.contactPerson,
        });
        const f = await db.withMember(m, async (tx) => {
          const f = await tx.channelPartnerFirm.create({
            data: { ...req.body, organizationId: m.orgId },
          });
          await emitEvent(tx, {
            type: "partner_firm.created",
            organizationId: m.orgId,
            payload: { firmId: f.id },
            actor: actorOf(m.auth),
          });
          return f;
        });
        return reply.status(201).send(firmView(f, 0));
      },
    );

    app.get(
      "/crm/partner-firms/:id",
      {
        schema: {
          tags,
          summary: "A partner firm",
          params: idParamsSchema,
          response: { 200: firmSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "org.view");
        return db.withMember(m, async (tx) => {
          const f = found(await tx.channelPartnerFirm.findUnique({ where: { id: req.params.id } }));
          return firmView(f, (await memberCounts(tx)).get(f.id) ?? 0);
        });
      },
    );

    app.put(
      "/crm/partner-firms/:id",
      {
        schema: {
          tags,
          summary: "Change a partner firm (status, RERA, commission terms...)",
          params: idParamsSchema,
          body: firmBodySchema,
          response: { 200: firmSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "partners.manage");
        assertNoAadhaar({
          name: req.body.name,
          commissionTerms: req.body.commissionTerms,
          contactPerson: req.body.contactPerson,
        });
        return db.withMember(m, async (tx) => {
          const before = found(
            await tx.channelPartnerFirm.findUnique({ where: { id: req.params.id } }),
          );
          const after = await tx.channelPartnerFirm.update({
            where: { id: before.id },
            data: req.body,
          });
          await emitEvent(tx, {
            type: "partner_firm.updated",
            organizationId: m.orgId,
            payload: {
              firmId: before.id,
              changedFields: (Object.keys(req.body) as Array<keyof FirmRow>).filter(
                (k) => before[k] !== after[k],
              ),
            },
            actor: actorOf(m.auth),
          });
          return firmView(after, (await memberCounts(tx)).get(after.id) ?? 0);
        });
      },
    );

    app.post(
      "/crm/lead-registrations",
      {
        schema: {
          tags,
          summary:
            "Register a customer for a partner firm (protected for the company's window, default 60 days)",
          body: leadRegistrationBodySchema,
          response: { 200: leadRegistrationResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "leads.register");
        assertNoAadhaar({
          name: req.body.name,
          requirement: req.body.requirement,
          consentEvidence: req.body.consentEvidence,
        });
        return db.withMember(m, async (tx) => {
          const own = await partnerFirmOf(tx, m);
          const firmId = own ?? req.body.firmId;
          if (!firmId) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, {
              details: [{ path: "firmId", message: "REQUIRED" }],
            });
          }
          if (own && req.body.firmId && req.body.firmId !== own)
            throw new AppError(ErrorCode.FORBIDDEN);
          return registerLead(tx, m, firmId, req.body);
        });
      },
    );

    app.get(
      "/crm/lead-registrations",
      {
        schema: {
          tags,
          summary: "Lead registrations (partners: their firm's) with protection end dates",
          querystring: z.object({ firmId: z.uuid().optional() }),
          response: { 200: z.array(leadRegistrationSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const rows = await db.withMember(m, (tx) =>
          tx.leadRegistration.findMany({
            where: { firmId: req.query.firmId },
            orderBy: { registeredAt: "desc" },
            take: 500,
          }),
        );
        return rows.map(registrationView);
      },
    );

    app.get(
      "/crm/deals/:id/attribution",
      {
        schema: {
          tags,
          summary: "Channel partner attribution evidence for a deal (append-only)",
          params: idParamsSchema,
          response: { 200: z.array(attributionSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.deals.view");
        return db.withMember(m, async (tx) => {
          const d = found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.attributionEvidence.findMany({
            where: { dealId: d.id },
            orderBy: { recordedAt: "asc" },
          });
          return rows.map((r) => ({
            id: r.id,
            dealId: r.dealId,
            firmId: r.firmId,
            kind: r.kind,
            details: (r.details ?? {}) as Record<string, unknown>,
            recordedByUserId: r.recordedByUserId,
            recordedAt: r.recordedAt.toISOString(),
          }));
        });
      },
    );

    app.post(
      "/crm/deals/:id/attribution",
      {
        schema: {
          tags,
          summary: "Add attribution evidence (never edited or deleted)",
          params: idParamsSchema,
          body: attributionBodySchema,
          response: { 201: attributionSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "partners.manage");
        assertNoAadhaar({ note: req.body.note });
        const r = await db.withMember(m, async (tx) => {
          const d = found(await tx.deal.findUnique({ where: { id: req.params.id } }));
          found(await tx.channelPartnerFirm.findUnique({ where: { id: req.body.firmId } }));
          const r = await tx.attributionEvidence.create({
            data: {
              organizationId: m.orgId,
              dealId: d.id,
              firmId: req.body.firmId,
              kind: req.body.kind,
              details: { note: req.body.note },
              recordedByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "attribution.recorded",
            organizationId: m.orgId,
            payload: { evidenceId: r.id, dealId: d.id, firmId: r.firmId, kind: r.kind },
            actor: actorOf(m.auth),
          });
          return r;
        });
        return reply.status(201).send({
          id: r.id,
          dealId: r.dealId,
          firmId: r.firmId,
          kind: r.kind,
          details: (r.details ?? {}) as Record<string, unknown>,
          recordedByUserId: r.recordedByUserId,
          recordedAt: r.recordedAt.toISOString(),
        });
      },
    );

    app.get(
      "/crm/partner-portal",
      {
        schema: {
          tags,
          summary: "A partner's own view: their firm, registrations and pipeline counts",
          response: {
            200: z.object({
              firm: firmSchema,
              registrations: z.array(leadRegistrationSchema),
              counts: z.object({
                enquiries: z.number().int(),
                openDeals: z.number().int(),
                siteVisitsDone: z.number().int(),
                bookings: z.number().int(),
              }),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "leads.register");
        return db.withMember(m, async (tx) => {
          const firmId = await partnerFirmOf(tx, m);
          if (!firmId) throw new AppError(ErrorCode.FORBIDDEN);
          const firm = found(await tx.channelPartnerFirm.findUnique({ where: { id: firmId } }));
          const [registrations, enquiries, openDeals, siteVisitsDone, bookings, counts] =
            await Promise.all([
              tx.leadRegistration.findMany({
                where: { firmId },
                orderBy: { registeredAt: "desc" },
                take: 200,
              }),
              tx.enquiry.count({ where: { channelPartnerFirmId: firmId } }),
              tx.deal.count({ where: { channelPartnerFirmId: firmId, stage: { type: "OPEN" } } }),
              tx.siteVisit.count({ where: { channelPartnerFirmId: firmId, status: "DONE" } }),
              tx.booking.count({ where: { channelPartnerFirmId: firmId, status: "ACTIVE" } }),
              memberCounts(tx),
            ]);
          return {
            firm: firmView(firm, counts.get(firm.id) ?? 0),
            registrations: registrations.map(registrationView),
            counts: { enquiries, openDeals, siteVisitsDone, bookings },
          };
        });
      },
    );
  };
