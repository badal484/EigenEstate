import { randomBytes } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  createContact,
  createEnquiry,
  emitEvent,
  findDuplicateContact,
  pickAssignee,
  recordConsent,
  type TenantTx,
} from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  buildLeadFormSnippet,
  ErrorCode,
  fieldsWithAadhaar,
  idParamsSchema,
  isSupportedLocale,
  leadCaptureKeyBodySchema,
  leadCaptureKeySchema,
  LOCALE_CODES,
  normalizePhone,
  okSchema,
  publicLeadBodySchema,
  type Locale,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { PostgresRateLimiter } from "../../lib/rate-limiter.ts";
import { found, isoOut, tags } from "./common.ts";

type KeyRow = Prisma.LeadCaptureKeyGetPayload<object>;
const keyView = (k: KeyRow) => ({
  id: k.id,
  siteKey: k.siteKey,
  name: k.name,
  allowedDomains: k.allowedDomains,
  consentText: (k.consentText ?? {}) as Record<string, string>,
  consentVersion: k.consentVersion,
  defaultProjectId: k.defaultProjectId,
  revokedAt: isoOut(k.revokedAt),
  createdAt: k.createdAt.toISOString(),
});

/** Host of the page that sent the form (Origin header, else Referer). */
export function requestHost(headers: Record<string, unknown>): string | null {
  for (const h of [headers.origin, headers.referer]) {
    if (typeof h !== "string" || !h) continue;
    try {
      return new URL(h).hostname.toLowerCase();
    } catch {
      /* not a URL */
    }
  }
  return null;
}

/** example.com allows example.com and www.example.com; *.example.com allows any subdomain. */
export function domainAllowed(host: string, allowed: readonly string[]): boolean {
  return allowed.some((d) => {
    if (d.startsWith("*.")) return host.endsWith(d.slice(1));
    return host === d || host === `www.${d}`;
  });
}

export interface WebsiteLeadKey {
  key_id: string;
  organization_id: string;
  consent_text: Record<string, string>;
  consent_version: string;
  default_project_id: string | null;
}

/**
 * Saves a website enquiry (contact, enquiry, SERVICE consent per channel, note, lead.captured)
 * in the company's system context. Used by the website form and the chat widget's offline form.
 */
export async function saveWebsiteLead(
  tx: TenantTx,
  key: WebsiteLeadKey,
  b: {
    name: string;
    locale: Locale;
    message: string;
    company?: string;
    role?: string;
    city?: string;
    teamSize?: string;
  },
  phone: string,
  email: string | null,
  host: string,
  actor: { type: "SYSTEM"; label: string },
) {
  const orgId = key.organization_id;
  const existing = await findDuplicateContact(tx, [phone]);
  const owner = await pickAssignee(tx, {
    projectId: key.default_project_id,
    locale: b.locale,
    city: null,
  });
  const contactId =
    existing?.contactId ??
    (
      await createContact(
        tx,
        orgId,
        {
          name: b.name,
          phones: [{ e164: phone, isPrimary: true }],
          emails: email ? [{ email }] : [],
          preferredLocale: b.locale,
          source: "WEBSITE_FORM",
          sourceDetail: host,
          ownerUserId: owner,
        },
        actor,
      )
    ).id;
  const enquiry = await createEnquiry(
    tx,
    orgId,
    {
      contactId,
      purpose: "BUY_SELF_USE",
      purposeConfirmed: false,
      source: "WEBSITE_FORM",
      sourceDetail: host,
      ownerUserId: owner,
      channelPartnerFirmId: null,
      requirement: { language: b.locale },
      projectIds: key.default_project_id ? [key.default_project_id] : [],
      listingIds: [],
    },
    actor,
  );
  const shown = key.consent_text[b.locale]?.trim() || key.consent_text.en || "";
  for (const channel of ["CALL", "WHATSAPP", "SMS", "EMAIL"] as const) {
    await recordConsent(
      tx,
      orgId,
      {
        contactId,
        channel,
        purpose: "SERVICE",
        status: "GRANTED",
        source: `website form ${host} (consent ${key.consent_version}, ${b.locale})`,
        evidence: `Checkbox ticked. Text shown: "${shown}"`,
      },
      actor,
    );
  }
  const extraLines = [
    b.company ? `Company: ${b.company}` : "",
    b.role ? `Role: ${b.role}` : "",
    b.city ? `City: ${b.city}` : "",
    b.teamSize ? `Team size: ${b.teamSize}` : "",
    b.message ? `Message: ${b.message}` : "",
  ].filter(Boolean);
  if (extraLines.length) {
    await tx.activity.create({
      data: {
        organizationId: orgId,
        type: "NOTE",
        contactId,
        enquiryId: enquiry.id,
        body: extraLines.join("\n"),
        metadata: {
          from: "website form",
          ...(b.company ? { company: b.company } : {}),
          ...(b.role ? { role: b.role } : {}),
          ...(b.city ? { city: b.city } : {}),
          ...(b.teamSize ? { teamSize: b.teamSize } : {}),
        },
      },
    });
  }
  await emitEvent(tx, {
    type: "lead.captured",
    organizationId: orgId,
    payload: {
      contactId,
      enquiryId: enquiry.id,
      siteKeyId: key.key_id,
      newContact: !existing,
      assignedUserId: owner,
    },
    actor,
  });
  return { contactId, enquiryId: enquiry.id, newContact: !existing };
}

export const leadCaptureRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const ipLimiter =
      ctx.limiters.lead ??
      new PostgresRateLimiter(db, "lead-ip", ctx.env.LEAD_RATE_LIMIT_PER_MINUTE, 60_000);

    // ---------------------------------------------------------------- site keys (signed in)

    app.get(
      "/crm/lead-capture-keys",
      {
        schema: {
          tags,
          summary: "Website form site keys",
          response: { 200: z.array(leadCaptureKeySchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.settings.manage");
        const rows = await db.withMember(m, (tx) =>
          tx.leadCaptureKey.findMany({ orderBy: { createdAt: "desc" } }),
        );
        return rows.map(keyView);
      },
    );

    app.post(
      "/crm/lead-capture-keys",
      {
        schema: {
          tags,
          summary: "Create a site key for a website form (only the listed domains may use it)",
          body: leadCaptureKeyBodySchema,
          response: { 201: leadCaptureKeySchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.settings.manage");
        const b = req.body;
        const k = await db.withMember(m, async (tx) => {
          if (b.defaultProjectId) {
            found(await tx.project.findUnique({ where: { id: b.defaultProjectId } }));
          }
          const k = await tx.leadCaptureKey.create({
            data: {
              organizationId: m.orgId,
              siteKey: `sk_${randomBytes(18).toString("base64url")}`,
              name: b.name,
              allowedDomains: [...new Set(b.allowedDomains)],
              consentText: b.consentText as Prisma.InputJsonValue,
              consentVersion: b.consentVersion,
              defaultProjectId: b.defaultProjectId,
              createdByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "lead_capture_key.created",
            organizationId: m.orgId,
            payload: { siteKeyId: k.id },
            actor: actorOf(m.auth),
          });
          return k;
        });
        return reply.status(201).send(keyView(k));
      },
    );

    app.post(
      "/crm/lead-capture-keys/:id/revoke",
      {
        schema: {
          tags,
          summary: "Stop a site key from working (forms using it are refused)",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.settings.manage");
        await db.withMember(m, async (tx) => {
          const k = found(await tx.leadCaptureKey.findUnique({ where: { id: req.params.id } }));
          if (k.revokedAt) return;
          await tx.leadCaptureKey.update({ where: { id: k.id }, data: { revokedAt: new Date() } });
          await emitEvent(tx, {
            type: "lead_capture_key.revoked",
            organizationId: m.orgId,
            payload: { siteKeyId: k.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.get(
      "/crm/lead-capture-keys/:id/snippet",
      {
        schema: {
          tags,
          summary: "Copy-paste HTML form for a website, in one of the company's languages",
          params: idParamsSchema,
          querystring: z.object({ locale: z.enum(LOCALE_CODES).optional() }),
          response: {
            200: z.object({
              locale: z.enum(LOCALE_CODES),
              languages: z.array(z.enum(LOCALE_CODES)),
              html: z.string(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.settings.manage");
        return db.withMember(m, async (tx) => {
          const k = found(await tx.leadCaptureKey.findUnique({ where: { id: req.params.id } }));
          const org = await tx.organization.findUniqueOrThrow({ where: { id: m.orgId } });
          const languages = [...new Set([org.defaultLocale, ...org.languages, "en"])].filter(
            isSupportedLocale,
          );
          const locale =
            req.query.locale ?? (isSupportedLocale(org.defaultLocale) ? org.defaultLocale : "en");
          const texts = (k.consentText ?? {}) as Record<string, string>;
          return {
            locale,
            languages,
            html: buildLeadFormSnippet({
              apiUrl: ctx.env.API_PUBLIC_URL,
              siteKey: k.siteKey,
              locale,
              consentText: texts[locale]?.trim() || texts.en || "",
            }),
          };
        });
      },
    );

    // ---------------------------------------------------------------- public form endpoint

    app.post(
      "/public/leads",
      {
        schema: {
          tags: ["public"],
          summary: "Website enquiry form (site key + allowed domain; no sign-in)",
          body: publicLeadBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const b = req.body;
        if (!(await ipLimiter.take(req.ip))) throw new AppError(ErrorCode.RATE_LIMITED);
        // Honeypot: bots fill the hidden field. Answer as if all went well, save nothing.
        if (b.website.trim()) {
          req.log.info("lead form: honeypot filled, ignored");
          return { ok: true as const };
        }
        const rows = await db.prisma.$queryRaw<
          Array<{
            key_id: string;
            organization_id: string;
            allowed_domains: string[];
            consent_text: Record<string, string>;
            consent_version: string;
            default_project_id: string | null;
          }>
        >`SELECT * FROM lead_capture_key_lookup(${b.siteKey})`;
        const key = rows[0];
        const host = requestHost(req.headers);
        if (!key || !host || !domainAllowed(host, key.allowed_domains)) {
          throw new AppError(ErrorCode.SITE_KEY_INVALID);
        }
        const phone = normalizePhone(b.phone);
        const email = b.email ? b.email.toLowerCase() : null;
        const problems: Array<{ path: string; message: string }> = [];
        if (!phone) problems.push({ path: "phone", message: "PHONE_INVALID" });
        if (email && !z.email().safeParse(email).success) {
          problems.push({ path: "email", message: "EMAIL_INVALID" });
        }
        if (!b.consent) problems.push({ path: "consent", message: "REQUIRED" });
        if (problems.length) throw new AppError(ErrorCode.VALIDATION_FAILED, { details: problems });
        if (
          fieldsWithAadhaar({
            name: b.name,
            company: b.company,
            role: b.role,
            city: b.city,
            teamSize: b.teamSize,
            message: b.message,
          }).length
        ) {
          throw new AppError(ErrorCode.AADHAAR_NOT_ALLOWED);
        }
        const orgId = key.organization_id;
        const actor = { type: "SYSTEM" as const, label: "website form" };
        // A visitor is nobody's member: the lead is saved in the company's system context.
        await db.withContext({ actor: "system", orgId }, (tx) =>
          saveWebsiteLead(tx, key, b, phone!, email, host, actor),
        );
        return { ok: true as const };
      },
    );
  };
