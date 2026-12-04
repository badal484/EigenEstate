import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  changeRequirement,
  createEnquiry,
  CrmError,
  emitEvent,
  pickAssignee,
  resolveSuggestion,
  type TenantTx,
} from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  assignBodySchema,
  enquiryBodySchema,
  enquiryPatchSchema,
  enquirySchema,
  ENQUIRY_STATUSES,
  idParamsSchema,
  type MatchCandidate,
  matchSchema,
  okSchema,
  pagedSchema,
  pageQuerySchema,
  rankMatches,
  type Requirement,
  requirementChangeBodySchema,
  requirementSchema,
  requirementVersionSchema,
  suggestionSchema,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertActiveMember, assertNoAadhaar, bigOut, found, tags, userNames } from "./common.ts";
import { canAssign, chooseOwner, partnerFirmOf } from "./contacts.ts";
import { unitCostSheet } from "./properties.ts";

const enquiryInclude = {
  contact: { select: { name: true, city: true, preferredLocale: true } },
  interests: true,
  _count: { select: { suggestions: { where: { status: "PENDING" } } } },
} as const satisfies Prisma.EnquiryInclude;
type EnquiryRow = Prisma.EnquiryGetPayload<{ include: typeof enquiryInclude }>;

function enquiryView(e: EnquiryRow, names: Map<string, string>) {
  return {
    id: e.id,
    contactId: e.contactId,
    contactName: e.contact.name,
    purpose: e.purpose,
    status: e.status,
    lostReason: e.lostReason,
    source: e.source,
    sourceDetail: e.sourceDetail,
    ownerUserId: e.ownerUserId,
    ownerName: e.ownerUserId ? (names.get(e.ownerUserId) ?? null) : null,
    channelPartnerFirmId: e.channelPartnerFirmId,
    requirement: requirementSchema.parse(e.requirement ?? {}),
    requirementVersion: e.requirementVersion,
    pendingSuggestions: e._count.suggestions,
    projectIds: e.interests.map((i) => i.projectId).filter((x): x is string => !!x),
    listingIds: e.interests.map((i) => i.listingId).filter((x): x is string => !!x),
    createdAt: e.createdAt.toISOString(),
  };
}

/** Units (priced) and listings that fit a requirement, closest first. */
export async function findMatches(tx: TenantTx, requirement: Requirement, purpose: string) {
  const candidates: Array<MatchCandidate & { title: string }> = [];
  const rent = purpose === "RENT";
  if (!rent) {
    const units = await tx.unit.findMany({
      where: { status: "AVAILABLE" },
      include: { project: true, tower: true },
      take: 2000,
    });
    for (const u of units) {
      let price: bigint | null = null;
      try {
        price = (await unitCostSheet(tx, u)).sheet.totalMinor;
      } catch {
        price = null; // no price list yet: still listed, without a budget match
      }
      candidates.push({
        kind: "UNIT",
        id: u.id,
        title: `${u.project.name} ${u.tower ? `${u.tower.name}-` : ""}${u.unitNumber}`,
        priceMinor: price,
        unitType: u.unitType,
        areaHundredths: u.carpetAreaHundredths,
        locality: u.project.locality,
        city: u.project.city,
      });
    }
  }
  const listings = await tx.listing.findMany({
    where: { status: "ACTIVE", kind: rent ? "RENT" : "RESALE" },
    take: 2000,
  });
  for (const l of listings) {
    candidates.push({
      kind: "LISTING",
      id: l.id,
      title: l.title,
      priceMinor: rent ? l.monthlyRentMinor : l.askingPriceMinor,
      unitType: l.unitType,
      areaHundredths: l.carpetAreaHundredths,
      locality: l.locality,
      city: l.city,
    });
  }
  const req: Requirement = rent
    ? {
        ...requirement,
        budgetMinMinor: requirement.rentMinMinor,
        budgetMaxMinor: requirement.rentMaxMinor,
      }
    : requirement;
  const byId = new Map(candidates.map((c) => [c.id, c]));
  return rankMatches(req, candidates, 50).map((r) => ({
    kind: r.candidate.kind,
    id: r.candidate.id,
    title: byId.get(r.candidate.id)!.title,
    priceMinor: bigOut(r.candidate.priceMinor),
    unitType: r.candidate.unitType,
    areaHundredths: r.candidate.areaHundredths,
    locality: r.candidate.locality,
    city: r.candidate.city,
    score: r.score,
    reasons: r.reasons,
  }));
}

const listQuery = pageQuerySchema.extend({
  status: z.enum(ENQUIRY_STATUSES).optional(),
  ownerUserId: z.uuid().optional(),
  contactId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
});

export const enquiryRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const load = async (tx: TenantTx, id: string) =>
      found(await tx.enquiry.findUnique({ where: { id }, include: enquiryInclude }));
    const view = async (tx: TenantTx, e: EnquiryRow) =>
      enquiryView(e, await userNames(tx, [e.ownerUserId]));

    app.get(
      "/crm/enquiries",
      {
        schema: {
          tags,
          summary: "Enquiries I can see",
          querystring: listQuery,
          response: { 200: pagedSchema(enquirySchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const q = req.query;
        const where: Prisma.EnquiryWhereInput = {
          status: q.status,
          ownerUserId: q.ownerUserId,
          contactId: q.contactId,
          ...(q.q ? { contact: { name: { contains: q.q, mode: "insensitive" } } } : {}),
        };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.enquiry.findMany({
              where,
              include: enquiryInclude,
              orderBy: { createdAt: "desc" },
              take: q.limit,
              skip: q.offset,
            }),
            tx.enquiry.count({ where }),
          ]);
          const names = await userNames(
            tx,
            rows.map((r) => r.ownerUserId),
          );
          return { items: rows.map((r) => enquiryView(r, names)), total };
        });
      },
    );

    app.post(
      "/crm/enquiries",
      {
        schema: {
          tags,
          summary: "Add an enquiry for a contact (assigned by the rules if no owner is given)",
          body: enquiryBodySchema,
          response: { 201: enquirySchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.contacts.edit");
        const b = req.body;
        assertNoAadhaar({ sourceDetail: b.sourceDetail, requirement: b.requirement });
        return reply.status(201).send(
          await db.withMember(m, async (tx) => {
            const contact = found(await tx.contact.findUnique({ where: { id: b.contactId } }));
            if (contact.mergedIntoId) throw new CrmError("CONTACT_MERGED");
            const firm = (await partnerFirmOf(tx, m)) ?? b.channelPartnerFirmId ?? null;
            let owner = await chooseOwner(tx, m, b.ownerUserId, canAssign(m));
            if (b.ownerUserId === undefined && canAssign(m)) {
              owner =
                (await pickAssignee(tx, {
                  projectId: b.projectIds[0] ?? null,
                  locale: contact.preferredLocale,
                  city: contact.city ?? b.requirement.cities?.[0] ?? null,
                })) ?? owner;
            }
            const e = await createEnquiry(
              tx,
              m.orgId,
              {
                ...b,
                ownerUserId: owner,
                channelPartnerFirmId: firm,
              },
              actorOf(m.auth),
            );
            return view(tx, await load(tx, e.id));
          }),
        );
      },
    );

    app.get(
      "/crm/enquiries/:id",
      {
        schema: {
          tags,
          summary: "An enquiry",
          params: idParamsSchema,
          response: { 200: enquirySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        return db.withMember(m, async (tx) => view(tx, await load(tx, req.params.id)));
      },
    );

    app.patch(
      "/crm/enquiries/:id",
      {
        schema: {
          tags,
          summary: "Change an enquiry's status or purpose",
          params: idParamsSchema,
          body: enquiryPatchSchema,
          response: { 200: enquirySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.edit");
        assertNoAadhaar({ lostReason: req.body.lostReason });
        return db.withMember(m, async (tx) => {
          const before = await load(tx, req.params.id);
          if (Object.keys(req.body).length) {
            const r = await tx.enquiry.updateMany({ where: { id: before.id }, data: req.body });
            if (r.count !== 1) throw new CrmError("NOT_FOUND");
          }
          await emitEvent(tx, {
            type: "enquiry.updated",
            organizationId: m.orgId,
            payload: { enquiryId: before.id, changedFields: Object.keys(req.body) },
            actor: actorOf(m.auth),
          });
          return view(tx, await load(tx, before.id));
        });
      },
    );

    app.post(
      "/crm/enquiries/:id/assign",
      {
        schema: {
          tags,
          summary: "Give an enquiry to another person (with a reason; audited)",
          params: idParamsSchema,
          body: assignBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.assign");
        assertNoAadhaar({ reason: req.body.reason });
        await db.withMember(m, async (tx) => {
          const e = found(await tx.enquiry.findUnique({ where: { id: req.params.id } }));
          if (req.body.ownerUserId) await assertActiveMember(tx, req.body.ownerUserId);
          await tx.enquiry.update({
            where: { id: e.id },
            data: { ownerUserId: req.body.ownerUserId },
          });
          await tx.activity.create({
            data: {
              organizationId: m.orgId,
              type: "ASSIGNMENT",
              contactId: e.contactId,
              enquiryId: e.id,
              body: req.body.reason,
              metadata: { from: e.ownerUserId, to: req.body.ownerUserId },
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "enquiry.assigned",
            organizationId: m.orgId,
            payload: { enquiryId: e.id, fromUserId: e.ownerUserId, toUserId: req.body.ownerUserId },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.put(
      "/crm/enquiries/:id/requirement",
      {
        schema: {
          tags,
          summary: "Change the requirement (a new version is kept; empty fields clear values)",
          params: idParamsSchema,
          body: requirementChangeBodySchema,
          response: { 200: enquirySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.edit");
        assertNoAadhaar({ requirement: req.body.requirement });
        return db.withMember(m, async (tx) => {
          const e = await load(tx, req.params.id);
          if (e.requirementVersion !== req.body.baseVersion) throw new CrmError("VERSION_CONFLICT");
          // A person's save replaces the whole requirement: fields left out are cleared.
          const full = Object.fromEntries(
            Object.keys(requirementSchema.shape).map((k) => [
              k,
              (req.body.requirement as Record<string, unknown>)[k] ?? null,
            ]),
          ) as Requirement;
          await changeRequirement(tx, m.orgId, e.id, full, "USER", actorOf(m.auth));
          return view(tx, await load(tx, e.id));
        });
      },
    );

    app.get(
      "/crm/enquiries/:id/requirement-history",
      {
        schema: {
          tags,
          summary: "Every version of the requirement, newest first, with who or what changed it",
          params: idParamsSchema,
          response: { 200: z.array(requirementVersionSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        return db.withMember(m, async (tx) => {
          const e = found(await tx.enquiry.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.enquiryRequirementVersion.findMany({
            where: { enquiryId: e.id },
            orderBy: { version: "desc" },
          });
          return rows.map((v) => ({
            version: v.version,
            requirement: requirementSchema.parse(v.requirement ?? {}),
            changedFields: v.changedFields,
            source: v.source,
            changedByUserId: v.changedByUserId,
            createdAt: v.createdAt.toISOString(),
          }));
        });
      },
    );

    app.get(
      "/crm/enquiries/:id/suggestions",
      {
        schema: {
          tags,
          summary: "Suggested changes waiting for a person (e.g. from the AI advisor)",
          params: idParamsSchema,
          response: { 200: z.array(suggestionSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        return db.withMember(m, async (tx) => {
          const e = found(await tx.enquiry.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.enquirySuggestion.findMany({
            where: { enquiryId: e.id },
            orderBy: { createdAt: "desc" },
          });
          return rows.map((s) => ({
            id: s.id,
            field: s.field,
            currentValue: s.currentValue,
            suggestedValue: s.suggestedValue,
            source: s.source,
            status: s.status,
            createdAt: s.createdAt.toISOString(),
          }));
        });
      },
    );

    app.post(
      "/crm/suggestions/:id/resolve",
      {
        schema: {
          tags,
          summary: "Accept or reject a suggested requirement change",
          params: idParamsSchema,
          body: z.object({ accept: z.boolean() }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.edit");
        await db.withMember(m, async (tx) => {
          const s = found(await tx.enquirySuggestion.findUnique({ where: { id: req.params.id } }));
          found(await tx.enquiry.findUnique({ where: { id: s.enquiryId } }));
          await resolveSuggestion(tx, m.orgId, s.id, req.body.accept, actorOf(m.auth));
        });
        return { ok: true as const };
      },
    );

    app.get(
      "/crm/enquiries/:id/matches",
      {
        schema: {
          tags,
          summary: "Available units and listings that fit the requirement, closest first",
          params: idParamsSchema,
          response: { 200: z.array(matchSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        return db.withMember(m, async (tx) => {
          const e = await load(tx, req.params.id);
          return findMatches(tx, requirementSchema.parse(e.requirement ?? {}), e.purpose);
        });
      },
    );
  };
