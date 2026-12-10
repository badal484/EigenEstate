import pg from "pg";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  canContact,
  createContact,
  CrmError,
  emitEvent,
  findDuplicateContact,
  mergeContacts,
  recordConsent,
  type TenantTx,
  assertLocalTestDatabase,
  deleteContactsCompletely,
} from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  activitySchema,
  AppError,
  assignBodySchema,
  canContactQuerySchema,
  canContactSchema,
  consentBodySchema,
  consentRecordSchema,
  contactBodySchema,
  contactPatchSchema,
  contactSchema,
  contactSummarySchema,
  CONTACT_TYPES,
  ErrorCode,
  hasPermission,
  idParamsSchema,
  LEAD_SOURCES,
  mergeBodySchema,
  normalizePhone,
  okSchema,
  pagedSchema,
  pageQuerySchema,
  shareBodySchema,
  suppressionBodySchema,
  suppressionSchema,
} from "@eigen/shared";
import { actorOf, type MemberAuth, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertActiveMember, assertNoAadhaar, found, isoOut, tags, userNames } from "./common.ts";

const contactInclude = {
  phones: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
  emails: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
} as const satisfies Prisma.ContactInclude;
type ContactRow = Prisma.ContactGetPayload<{ include: typeof contactInclude }>;

export function contactSummaryView(c: ContactRow, names: Map<string, string>) {
  return {
    id: c.id,
    name: c.name,
    primaryPhone: c.phones[0]?.e164 ?? null,
    primaryEmail: c.emails[0]?.email ?? null,
    types: c.types,
    tags: c.tags,
    city: c.city,
    source: c.source,
    ownerUserId: c.ownerUserId,
    ownerName: c.ownerUserId ? (names.get(c.ownerUserId) ?? null) : null,
    channelPartnerFirmId: c.channelPartnerFirmId,
    optedOutAll: c.optedOutAll,
    mergedIntoId: c.mergedIntoId,
    createdAt: c.createdAt.toISOString(),
  };
}

function contactView(c: ContactRow, names: Map<string, string>) {
  return {
    ...contactSummaryView(c, names),
    phones: c.phones.map((p) => ({
      id: p.id,
      e164: p.e164,
      label: p.label,
      isPrimary: p.isPrimary,
    })),
    emails: c.emails.map((e) => ({
      id: e.id,
      email: e.email,
      label: e.label,
      isPrimary: e.isPrimary,
    })),
    preferredLocale: c.preferredLocale,
    formOfAddress:
      c.formOfAddress === "SIR" || c.formOfAddress === "MAAM"
        ? (c.formOfAddress as "SIR" | "MAAM")
        : null,
    sourceDetail: c.sourceDetail,
    notes: c.notes,
    isNri: c.isNri,
    country: c.country,
    optedOutAt: isoOut(c.optedOutAt),
    mergedAt: isoOut(c.mergedAt),
  };
}

/** Where-clause for the text search box: name, any phone format, email. */
export function contactSearchWhere(q: string | undefined): Prisma.ContactWhereInput {
  if (!q) return {};
  const or: Prisma.ContactWhereInput[] = [
    { name: { contains: q, mode: "insensitive" } },
    { emails: { some: { email: { contains: q.toLowerCase() } } } },
  ];
  const e164 = normalizePhone(q);
  if (e164) or.push({ phones: { some: { e164 } } });
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 4) or.push({ phones: { some: { e164: { contains: digits } } } });
  return { OR: or };
}

/** Who a new record belongs to: the creator unless someone allowed to assign chose another. */
export async function chooseOwner(
  tx: TenantTx,
  m: MemberAuth,
  requested: string | null | undefined,
  canAssign: boolean,
): Promise<string | null> {
  if (requested === undefined) return m.role === "CHANNEL_PARTNER" ? null : m.userId;
  if (requested !== m.userId && !canAssign) throw new AppError(ErrorCode.FORBIDDEN);
  if (requested) await assertActiveMember(tx, requested);
  return requested;
}

/** A partner's own firm (their records are always attributed to it). */
export async function partnerFirmOf(tx: TenantTx, m: MemberAuth): Promise<string | null> {
  if (m.role !== "CHANNEL_PARTNER") return null;
  const mem = await tx.membership.findUnique({ where: { id: m.membershipId } });
  if (!mem?.channelPartnerFirmId) throw new AppError(ErrorCode.FORBIDDEN);
  return mem.channelPartnerFirmId;
}

const listQuery = pageQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  ownerUserId: z.uuid().optional(),
  type: z.enum(CONTACT_TYPES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  tag: z.string().trim().max(40).optional(),
  includeMerged: z.coerce.boolean().default(false),
});

export const contactRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    const loadContact = async (tx: TenantTx, id: string) =>
      found(await tx.contact.findUnique({ where: { id }, include: contactInclude }));

    app.get(
      "/crm/contacts",
      {
        schema: {
          tags,
          summary: "Contacts I can see (search by name, any phone format or email)",
          querystring: listQuery,
          response: { 200: pagedSchema(contactSummarySchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const q = req.query;
        const where: Prisma.ContactWhereInput = {
          ...contactSearchWhere(q.q),
          ownerUserId: q.ownerUserId,
          source: q.source,
          ...(q.type ? { types: { has: q.type } } : {}),
          ...(q.tag ? { tags: { has: q.tag } } : {}),
          ...(q.includeMerged ? {} : { mergedIntoId: null }),
        };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.contact.findMany({
              where,
              include: contactInclude,
              orderBy: { createdAt: "desc" },
              take: q.limit,
              skip: q.offset,
            }),
            tx.contact.count({ where }),
          ]);
          const names = await userNames(
            tx,
            rows.map((r) => r.ownerUserId),
          );
          return { items: rows.map((r) => contactSummaryView(r, names)), total };
        });
      },
    );

    app.get(
      "/crm/contacts/duplicate-check",
      {
        schema: {
          tags,
          summary: "Is there already a contact with this phone number in my company?",
          querystring: z.object({ phone: z.string().min(4).max(30) }),
          response: {
            200: z.object({
              duplicate: z
                .object({ contactId: z.uuid(), visible: z.boolean(), name: z.string().nullable() })
                .nullable(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const e164 = normalizePhone(req.query.phone);
        if (!e164) return { duplicate: null };
        const dup = await db.withMember(m, (tx) => findDuplicateContact(tx, [e164]));
        return { duplicate: dup };
      },
    );

    app.post(
      "/crm/contacts",
      {
        schema: {
          tags,
          summary: "Add a contact (refused with DUPLICATE_CONTACT if the phone is already known)",
          body: contactBodySchema,
          response: { 201: contactSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.contacts.edit");
        const b = req.body;
        const c = await db.withMember(m, async (tx) => {
          const firm = (await partnerFirmOf(tx, m)) ?? b.channelPartnerFirmId ?? null;
          if (firm && m.role !== "CHANNEL_PARTNER") {
            found(await tx.channelPartnerFirm.findUnique({ where: { id: firm } }));
          }
          const owner = await chooseOwner(tx, m, b.ownerUserId, canAssign(m));
          const created = await createContact(
            tx,
            m.orgId,
            {
              ...b,
              phones: b.phones.map((p) => ({
                e164: p.phone,
                label: p.label,
                isPrimary: p.isPrimary,
              })),
              emails: b.emails,
              ownerUserId: owner,
              channelPartnerFirmId: firm,
            },
            actorOf(m.auth),
          );
          return loadContact(tx, created.id);
        });
        const names = await db.withMember(m, (tx) => userNames(tx, [c.ownerUserId]));
        return reply.status(201).send(contactView(c, names));
      },
    );

    app.get(
      "/crm/contacts/:id",
      {
        schema: {
          tags,
          summary: "A contact",
          params: idParamsSchema,
          response: { 200: contactSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        return db.withMember(m, async (tx) => {
          const c = await loadContact(tx, req.params.id);
          return contactView(c, await userNames(tx, [c.ownerUserId]));
        });
      },
    );

    app.patch(
      "/crm/contacts/:id",
      {
        schema: {
          tags,
          summary: "Change a contact",
          params: idParamsSchema,
          body: contactPatchSchema,
          response: { 200: contactSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.edit");
        const b = req.body;
        assertNoAadhaar({
          name: b.name,
          notes: b.notes,
          sourceDetail: b.sourceDetail,
          tags: b.tags,
          city: b.city,
        });
        return db.withMember(m, async (tx) => {
          const before = await loadContact(tx, req.params.id);
          if (before.mergedIntoId) throw new CrmError("CONTACT_MERGED");
          const { phones, emails, ...fields } = b;
          const changed: string[] = Object.keys(fields).filter(
            (k) =>
              JSON.stringify((fields as Record<string, unknown>)[k]) !==
              JSON.stringify((before as Record<string, unknown>)[k]),
          );
          if (Object.keys(fields).length) {
            // A language chosen by a person is never changed by the advisor (only suggested).
            const data =
              fields.preferredLocale !== undefined
                ? { ...fields, preferredLocaleSource: "USER" }
                : fields;
            const updated = await tx.contact.updateMany({ where: { id: before.id }, data });
            if (updated.count !== 1) throw new AppError(ErrorCode.NOT_FOUND);
          }
          if (phones) {
            const wanted = [...new Set(phones.map((p) => p.phone))];
            for (const e164 of wanted) {
              const dup = await findDuplicateContact(tx, [e164]);
              if (dup && dup.contactId !== before.id) throw new CrmError("DUPLICATE_CONTACT", dup);
            }
            await tx.contactPhone.deleteMany({
              where: { contactId: before.id, e164: { notIn: wanted } },
            });
            const primary = phones.find((p) => p.isPrimary)?.phone ?? wanted[0];
            for (const e164 of wanted) {
              const p = phones.find((x) => x.phone === e164)!;
              const existing = before.phones.find((x) => x.e164 === e164);
              if (existing) {
                await tx.contactPhone.update({
                  where: { id: existing.id },
                  data: { label: p.label ?? null, isPrimary: e164 === primary },
                });
              } else {
                await tx.contactPhone.create({
                  data: {
                    organizationId: m.orgId,
                    contactId: before.id,
                    e164,
                    label: p.label ?? null,
                    isPrimary: e164 === primary,
                  },
                });
              }
            }
            changed.push("phones");
          }
          if (emails) {
            const wanted = [...new Set(emails.map((e) => e.email.toLowerCase()))];
            await tx.contactEmail.deleteMany({ where: { contactId: before.id } });
            if (wanted.length) {
              await tx.contactEmail.createMany({
                data: wanted.map((email, i) => ({
                  organizationId: m.orgId,
                  contactId: before.id,
                  email,
                  isPrimary: i === 0,
                })),
              });
            }
            changed.push("emails");
          }
          await emitEvent(tx, {
            type: "contact.updated",
            organizationId: m.orgId,
            payload: { contactId: before.id, changedFields: changed },
            actor: actorOf(m.auth),
          });
          const c = await loadContact(tx, before.id);
          return contactView(c, await userNames(tx, [c.ownerUserId]));
        });
      },
    );

    app.post(
      "/crm/contacts/:id/assign",
      {
        schema: {
          tags,
          summary: "Give a contact to another person (with a reason; audited)",
          params: idParamsSchema,
          body: assignBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.assign");
        assertNoAadhaar({ reason: req.body.reason });
        await db.withMember(m, async (tx) => {
          const c = found(await tx.contact.findUnique({ where: { id: req.params.id } }));
          if (req.body.ownerUserId) await assertActiveMember(tx, req.body.ownerUserId);
          await tx.contact.update({
            where: { id: c.id },
            data: { ownerUserId: req.body.ownerUserId },
          });
          await tx.activity.create({
            data: {
              organizationId: m.orgId,
              type: "ASSIGNMENT",
              contactId: c.id,
              body: req.body.reason,
              metadata: { from: c.ownerUserId, to: req.body.ownerUserId },
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "contact.assigned",
            organizationId: m.orgId,
            payload: { contactId: c.id, fromUserId: c.ownerUserId, toUserId: req.body.ownerUserId },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/crm/contacts/:id/share",
      {
        schema: {
          tags,
          summary: "Let one more person see this contact",
          params: idParamsSchema,
          body: shareBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.assign");
        await db.withMember(m, async (tx) => {
          const c = found(await tx.contact.findUnique({ where: { id: req.params.id } }));
          await assertActiveMember(tx, req.body.userId);
          await tx.recordShare.upsert({
            where: {
              entityType_entityId_userId: {
                entityType: "CONTACT",
                entityId: c.id,
                userId: req.body.userId,
              },
            },
            update: {},
            create: {
              organizationId: m.orgId,
              entityType: "CONTACT",
              entityId: c.id,
              userId: req.body.userId,
              sharedByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "contact.shared",
            organizationId: m.orgId,
            payload: { entityType: "CONTACT", entityId: c.id, userId: req.body.userId },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/crm/contacts/:id/merge",
      {
        schema: {
          tags,
          summary:
            "Merge another contact into this one (everything moves here; the other is kept as 'merged')",
          params: idParamsSchema,
          body: mergeBodySchema,
          response: { 200: contactSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.merge");
        return db.withMember(m, async (tx) => {
          await mergeContacts(tx, m.orgId, req.params.id, req.body.mergeContactId, actorOf(m.auth));
          const c = await loadContact(tx, req.params.id);
          return contactView(c, await userNames(tx, [c.ownerUserId]));
        });
      },
    );

    app.get(
      "/crm/contacts/:id/timeline",
      {
        schema: {
          tags,
          summary: "Everything that happened with a contact, newest first",
          params: idParamsSchema,
          querystring: pageQuerySchema,
          response: { 200: z.array(activitySchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        return db.withMember(m, async (tx) => {
          const c = found(await tx.contact.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.activity.findMany({
            where: { contactId: c.id },
            orderBy: { occurredAt: "desc" },
            take: req.query.limit,
            skip: req.query.offset,
          });
          return activityViews(tx, rows);
        });
      },
    );

    // ------------------------------------------------- local testing: delete a contact

    /** On only with ENABLE_TEST_CONTACT_DELETE=true outside production (refused at start). */
    const testDeleteOn = () =>
      ctx.env.ENABLE_TEST_CONTACT_DELETE &&
      ctx.env.NODE_ENV !== "production" &&
      Boolean(ctx.env.ADMIN_DATABASE_URL);

    app.get(
      "/crm/testing/contact-delete",
      {
        schema: {
          tags,
          summary: "Local testing: is deleting a contact with all its history switched on?",
          response: { 200: z.object({ enabled: z.boolean() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        return { enabled: testDeleteOn() && hasPermission(m.role, "privacy.deletion.request") };
      },
    );

    app.delete(
      "/crm/contacts/:id/testing",
      {
        schema: {
          tags,
          summary:
            "Local testing only: delete a contact and all its history so one test number starts " +
            "again as a new lead (ENABLE_TEST_CONTACT_DELETE, never in production)",
          params: idParamsSchema,
          response: {
            200: z.object({ ok: z.literal(true), rows: z.record(z.string(), z.number()) }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "privacy.deletion.request");
        if (!testDeleteOn()) throw new AppError(ErrorCode.NOT_FOUND);
        // The person must be one this owner can see in their own company.
        await db.withMember(m, async (tx) =>
          found(
            await tx.contact.findUnique({ where: { id: req.params.id }, select: { id: true } }),
          ),
        );
        assertLocalTestDatabase(ctx.env.DATABASE_URL, ctx.env.NODE_ENV);
        const url = new URL(ctx.env.ADMIN_DATABASE_URL!);
        url.pathname = new URL(ctx.env.DATABASE_URL).pathname;
        const client = new pg.Client({ connectionString: url.toString() });
        await client.connect();
        try {
          const result = await deleteContactsCompletely(client, [req.params.id], m.orgId);
          req.log.warn(
            { contactId: req.params.id, orgId: m.orgId, rows: result.rows },
            "testing: contact deleted with all its history",
          );
          return { ok: true as const, rows: result.rows };
        } finally {
          await client.end();
        }
      },
    );

    // ---------------------------------------------------------------- consent

    app.get(
      "/crm/contacts/:id/consents",
      {
        schema: {
          tags,
          summary: "Full consent history of a contact (newest first)",
          params: idParamsSchema,
          response: { 200: z.array(consentRecordSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        return db.withMember(m, async (tx) => {
          const c = found(await tx.contact.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.consentRecord.findMany({
            where: { contactId: c.id },
            orderBy: [{ recordedAt: "desc" }, { createdAt: "desc" }],
          });
          return rows.map((r) => ({
            id: r.id,
            channel: r.channel,
            purpose: r.purpose,
            status: r.status,
            recordedAt: r.recordedAt.toISOString(),
            source: r.source,
            evidence: r.evidence,
            recordedByUserId: r.recordedByUserId,
          }));
        });
      },
    );

    app.post(
      "/crm/contacts/:id/consents",
      {
        schema: {
          tags,
          summary: "Record consent given or withdrawn (a new record; history is never changed)",
          params: idParamsSchema,
          body: consentBodySchema,
          response: { 201: consentRecordSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.consent.record");
        assertNoAadhaar({ evidence: req.body.evidence, source: req.body.source });
        const r = await db.withMember(m, (tx) =>
          recordConsent(tx, m.orgId, { contactId: req.params.id, ...req.body }, actorOf(m.auth)),
        );
        return reply.status(201).send({
          id: r.id,
          channel: r.channel,
          purpose: r.purpose,
          status: r.status,
          recordedAt: r.recordedAt.toISOString(),
          source: r.source,
          evidence: r.evidence,
          recordedByUserId: r.recordedByUserId,
        });
      },
    );

    app.post(
      "/crm/contacts/:id/opt-out",
      {
        schema: {
          tags,
          summary: "The person asked not to be contacted at all (blocks every channel and purpose)",
          params: idParamsSchema,
          body: z.object({ evidence: z.string().trim().min(3).max(1000) }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.consent.record");
        assertNoAadhaar({ evidence: req.body.evidence });
        await db.withMember(m, async (tx) => {
          const c = found(await tx.contact.findUnique({ where: { id: req.params.id } }));
          if (c.mergedIntoId) throw new CrmError("CONTACT_MERGED");
          if (!c.optedOutAll) {
            await tx.contact.update({
              where: { id: c.id },
              data: { optedOutAll: true, optedOutAt: new Date() },
            });
          }
          // Also a withdrawn record per channel and purpose, so the history is complete.
          for (const channel of ["CALL", "WHATSAPP", "SMS", "EMAIL"] as const) {
            for (const purpose of ["MARKETING", "SERVICE"] as const) {
              await recordConsent(
                tx,
                m.orgId,
                {
                  contactId: c.id,
                  channel,
                  purpose,
                  status: "WITHDRAWN",
                  source: "opt-out of everything",
                  evidence: req.body.evidence,
                },
                actorOf(m.auth),
              );
            }
          }
          await emitEvent(tx, {
            type: "contact.opted_out",
            organizationId: m.orgId,
            payload: { contactId: c.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.get(
      "/crm/contacts/:id/can-contact",
      {
        schema: {
          tags,
          summary: "May we contact this person now on this channel for this purpose? (and why)",
          params: idParamsSchema,
          querystring: canContactQuerySchema,
          response: { 200: canContactSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const at = req.query.at ? new Date(req.query.at) : new Date();
        const r = await db.withMember(m, (tx) =>
          canContact(tx, req.params.id, req.query.channel, req.query.purpose, at),
        );
        return { allowed: r.allowed, reason: r.reason, channel: r.channel, purpose: r.purpose };
      },
    );

    // ---------------------------------------------------------------- suppression list

    app.get(
      "/crm/suppressions",
      {
        schema: {
          tags,
          summary: "Do-not-contact list (phones and emails)",
          querystring: pageQuerySchema.extend({ includeLifted: z.coerce.boolean().default(false) }),
          response: { 200: pagedSchema(suppressionSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.suppression.manage");
        const where = req.query.includeLifted ? {} : { liftedAt: null };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.suppression.findMany({
              where,
              orderBy: { createdAt: "desc" },
              take: req.query.limit,
              skip: req.query.offset,
            }),
            tx.suppression.count({ where }),
          ]);
          return {
            items: rows.map((s) => ({
              id: s.id,
              kind: s.kind,
              value: s.value,
              reason: s.reason,
              createdAt: s.createdAt.toISOString(),
              liftedAt: isoOut(s.liftedAt),
            })),
            total,
          };
        });
      },
    );

    app.post(
      "/crm/suppressions",
      {
        schema: {
          tags,
          summary: "Add a phone or email to the do-not-contact list",
          body: suppressionBodySchema,
          response: { 201: suppressionSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.suppression.manage");
        assertNoAadhaar({ reason: req.body.reason });
        let value = req.body.value.trim().toLowerCase();
        if (req.body.kind === "PHONE") {
          const e164 = normalizePhone(req.body.value);
          if (!e164) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, {
              details: [{ path: "value", message: "PHONE_INVALID" }],
            });
          }
          value = e164;
        } else if (!z.email().safeParse(value).success) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "value", message: "EMAIL_INVALID" }],
          });
        }
        const s = await db.withMember(m, async (tx) => {
          const existing = await tx.suppression.findFirst({
            where: { kind: req.body.kind, value, liftedAt: null },
          });
          if (existing) return existing;
          const s = await tx.suppression.create({
            data: {
              organizationId: m.orgId,
              kind: req.body.kind,
              value,
              reason: req.body.reason,
              createdByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "suppression.added",
            organizationId: m.orgId,
            payload: { suppressionId: s.id, kind: s.kind },
            actor: actorOf(m.auth),
          });
          return s;
        });
        return reply.status(201).send({
          id: s.id,
          kind: s.kind,
          value: s.value,
          reason: s.reason,
          createdAt: s.createdAt.toISOString(),
          liftedAt: isoOut(s.liftedAt),
        });
      },
    );

    app.post(
      "/crm/suppressions/:id/lift",
      {
        schema: {
          tags,
          summary: "Remove an entry from the do-not-contact list (kept in history)",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.suppression.manage");
        await db.withMember(m, async (tx) => {
          const s = found(await tx.suppression.findUnique({ where: { id: req.params.id } }));
          if (s.liftedAt) return;
          await tx.suppression.update({ where: { id: s.id }, data: { liftedAt: new Date() } });
          await emitEvent(tx, {
            type: "suppression.lifted",
            organizationId: m.orgId,
            payload: { suppressionId: s.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );
  };

export const canAssign = (m: MemberAuth): boolean => hasPermission(m.role, "crm.assign");

type ActivityRow = Prisma.ActivityGetPayload<object>;
export async function activityViews(tx: TenantTx, rows: ActivityRow[]) {
  const names = await userNames(
    tx,
    rows.map((r) => r.actorUserId),
  );
  return rows.map((a) => ({
    id: a.id,
    type: a.type,
    contactId: a.contactId,
    dealId: a.dealId,
    enquiryId: a.enquiryId,
    body: a.body,
    metadata: (a.metadata ?? {}) as Record<string, unknown>,
    channel: a.channel,
    purpose: a.purpose,
    actorUserId: a.actorUserId,
    actorName: a.actorUserId ? (names.get(a.actorUserId) ?? null) : null,
    occurredAt: a.occurredAt.toISOString(),
  }));
}
