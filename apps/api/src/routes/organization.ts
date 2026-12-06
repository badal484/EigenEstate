import { randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { createOrganizationForUser, emitEvent, type Organization, type TenantTx } from "@eigen/db";
import {
  AppError,
  BUILT_UP_TO_PROMPT,
  type ChecklistKey,
  checklistUpdateSchema,
  companyLanguagesSchema,
  companyProfileSchema,
  ErrorCode,
  type Locale,
  ONBOARDING_CHECKLIST,
  ONBOARDING_STEPS,
  onboardingStepBodySchema,
  organizationResponseSchema,
  type OrganizationResponse,
  securitySettingsResponseSchema,
  securitySettingsSchema,
} from "@eigen/shared";
import {
  actorOf,
  requireMember,
  requireUser,
  requireVerifiedEmail,
  rotateSession,
  setSessionCookie,
} from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";

const tags = ["organization"];

const LOGO_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
export const LOGO_MAX_BYTES = 1_000_000;

interface ChecklistState {
  dismissed?: string[];
}

/** Checklist items the company has already completed (read inside its own context). */
async function checklistDone(tx: TenantTx): Promise<ChecklistKey[]> {
  const [projects, whatsapp, advisorOn, voiceOn, inboundNumbers, documents, paidPlan] =
    await Promise.all([
      tx.project.count(),
      tx.channelConnection.count({
        where: { channel: "WHATSAPP", status: { not: "DISCONNECTED" } },
      }),
      tx.advisorSettings.count({
        where: { OR: [{ whatsappMode: { not: "OFF" } }, { webChatMode: { not: "OFF" } }] },
      }),
      tx.advisorSettings.count({ where: { voiceMode: { not: "OFF" } } }),
      tx.phoneNumber.count({ where: { purpose: "INBOUND_ADVISOR", status: "ACTIVE" } }),
      tx.document.count({ where: { source: { not: "SEED" } } }),
      // A plan is chosen once the company left the trial (a paid plan was started).
      tx.billingAccount.count({
        where: { status: { not: "TRIALING" }, periodStart: { not: null } },
      }),
    ]);
  const done: ChecklistKey[] = [];
  if (projects > 0) done.push("add_project");
  if (whatsapp > 0) done.push("connect_whatsapp");
  // The advisor is set up once it answers (or drafts) on at least one channel.
  if (advisorOn > 0) done.push("setup_ai_advisor");
  // The voice advisor is set up once it answers calls on an active number of the company.
  if (voiceOn > 0 && inboundNumbers > 0) done.push("setup_voice_advisor");
  if (documents > 0) done.push("upload_documents");
  if (paidPlan > 0) done.push("choose_plan");
  return done;
}

export function organizationView(
  org: Organization,
  done: readonly ChecklistKey[] = [],
): OrganizationResponse {
  const state = (org.checklist ?? {}) as ChecklistState;
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    type: org.type,
    city: org.city ?? "",
    state: (org.state ?? "MH") as OrganizationResponse["state"],
    reraNumber: org.reraNumber,
    gstin: org.gstin,
    pan: org.pan,
    status: org.status,
    defaultLocale: org.defaultLocale as Locale,
    languages: org.languages as Locale[],
    onboardingStep: org.onboardingStep,
    hasLogo: !!org.logoKey,
    checklist: ONBOARDING_CHECKLIST.map((item) => ({
      key: item.key,
      status: state.dismissed?.includes(item.key)
        ? ("DISMISSED" as const)
        : done.includes(item.key)
          ? ("DONE" as const)
          : item.availableFromPrompt <= BUILT_UP_TO_PROMPT
            ? ("TODO" as const)
            : ("COMING_SOON" as const),
    })),
    createdAt: org.createdAt.toISOString(),
  };
}

const PROFILE_FIELDS = ["name", "type", "city", "state", "reraNumber", "gstin", "pan"] as const;

export const organizationRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env, storage } = ctx;

    app.post(
      "/organizations",
      {
        schema: {
          tags,
          summary: "Create a company (wizard step 1). You become its owner.",
          body: companyProfileSchema,
          response: { 201: organizationResponseSchema },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req);
        requireVerifiedEmail(auth);
        const { organization } = await createOrganizationForUser(db, {
          ...req.body,
          defaultLocale: auth.user.locale as Locale,
          languages: [auth.user.locale as Locale],
          ownerUserId: auth.user.id,
          actor: actorOf(auth),
          onboardingStep: "LANGUAGES",
        });
        const token = await db.withUser(auth.user.id, (tx) =>
          rotateSession(tx, auth.session.id, { activeOrganizationId: organization.id }),
        );
        setSessionCookie(ctx, reply, token);
        return reply.status(201).send(organizationView(organization));
      },
    );

    app.get(
      "/organization",
      {
        schema: {
          tags,
          summary: "My active company",
          response: { 200: organizationResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "org.view");
        const [org, done] = await db.withMember(m, (tx) =>
          Promise.all([
            tx.organization.findUniqueOrThrow({ where: { id: m.orgId } }),
            checklistDone(tx),
          ]),
        );
        return organizationView(org, done);
      },
    );

    app.put(
      "/organization",
      {
        schema: {
          tags,
          summary: "Edit the company profile",
          body: companyProfileSchema,
          response: { 200: organizationResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "org.edit");
        const org = await db.withMember(m, async (tx) => {
          const before = await tx.organization.findUniqueOrThrow({ where: { id: m.orgId } });
          const changed = PROFILE_FIELDS.filter(
            (f) => (before[f] ?? null) !== (req.body[f] ?? null),
          );
          const after = await tx.organization.update({ where: { id: m.orgId }, data: req.body });
          if (changed.length) {
            await emitEvent(tx, {
              type: "organization.updated",
              organizationId: m.orgId,
              payload: { organizationId: m.orgId, changedFields: [...changed] },
              actor: actorOf(m.auth),
            });
          }
          return after;
        });
        return organizationView(org);
      },
    );

    app.put(
      "/organization/languages",
      {
        schema: {
          tags,
          summary: "Default and working languages (wizard step 2)",
          body: companyLanguagesSchema,
          response: { 200: organizationResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "org.edit");
        const org = await db.withMember(m, async (tx) => {
          const before = await tx.organization.findUniqueOrThrow({ where: { id: m.orgId } });
          const after = await tx.organization.update({
            where: { id: m.orgId },
            data: {
              defaultLocale: req.body.defaultLocale,
              languages: [...new Set(req.body.languages)],
              ...(before.onboardingStep === "LANGUAGES" ? { onboardingStep: "TEAM" as const } : {}),
            },
          });
          await emitEvent(tx, {
            type: "organization.updated",
            organizationId: m.orgId,
            payload: { organizationId: m.orgId, changedFields: ["defaultLocale", "languages"] },
            actor: actorOf(m.auth),
          });
          return after;
        });
        return organizationView(org);
      },
    );

    app.post(
      "/organization/onboarding",
      {
        schema: {
          tags,
          summary: "Move the company wizard forward (e.g. skip invites)",
          body: onboardingStepBodySchema,
          response: { 200: organizationResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "onboarding.manage");
        const org = await db.withMember(m, async (tx) => {
          const before = await tx.organization.findUniqueOrThrow({ where: { id: m.orgId } });
          const from = ONBOARDING_STEPS.indexOf(before.onboardingStep);
          const to = ONBOARDING_STEPS.indexOf(req.body.step);
          if (to <= from) return before;
          return tx.organization.update({
            where: { id: m.orgId },
            data: { onboardingStep: req.body.step },
          });
        });
        return organizationView(org);
      },
    );

    app.patch(
      "/organization/checklist",
      {
        schema: {
          tags,
          summary: "Hide or show a home checklist item",
          body: checklistUpdateSchema,
          response: { 200: organizationResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "onboarding.manage");
        const org = await db.withMember(m, async (tx) => {
          const before = await tx.organization.findUniqueOrThrow({ where: { id: m.orgId } });
          const state = (before.checklist ?? {}) as ChecklistState;
          const dismissed = new Set(state.dismissed ?? []);
          if (req.body.dismissed) dismissed.add(req.body.key);
          else dismissed.delete(req.body.key);
          return Promise.all([
            tx.organization.update({
              where: { id: m.orgId },
              data: { checklist: { ...state, dismissed: [...dismissed] } },
            }),
            checklistDone(tx),
          ]);
        });
        return organizationView(...org);
      },
    );

    app.post(
      "/organization/logo",
      {
        schema: {
          tags,
          summary: "Upload the company logo (PNG, JPEG or WebP, up to 1 MB)",
          consumes: ["multipart/form-data"],
          response: { 200: organizationResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "org.edit");
        const file = await req.file({ limits: { fileSize: LOGO_MAX_BYTES, files: 1 } });
        if (!file) throw new AppError(ErrorCode.VALIDATION_FAILED);
        const ext = LOGO_TYPES[file.mimetype];
        if (!ext)
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "file", message: "TYPE" }],
          });
        const body = await file.toBuffer();
        if (file.file.truncated) throw new AppError(ErrorCode.PAYLOAD_TOO_LARGE);
        const key = `organizations/${m.orgId}/logo-${randomUUID()}.${ext}`;
        try {
          await storage.putObject(key, body, file.mimetype);
        } catch (error) {
          req.log.warn({ err: error }, "logo upload failed: storage unavailable");
          throw new AppError(ErrorCode.STORAGE_UNAVAILABLE);
        }
        const org = await db.withMember(m, async (tx) => {
          const after = await tx.organization.update({
            where: { id: m.orgId },
            data: { logoKey: key },
          });
          await emitEvent(tx, {
            type: "organization.updated",
            organizationId: m.orgId,
            payload: { organizationId: m.orgId, changedFields: ["logo"] },
            actor: actorOf(m.auth),
          });
          return after;
        });
        return organizationView(org);
      },
    );

    app.get(
      "/organization/logo",
      { schema: { tags, summary: "The company logo image" } },
      async (req, reply) => {
        const m = requireMember(req, "org.view");
        const org = await db.withMember(m, (tx) =>
          tx.organization.findUniqueOrThrow({ where: { id: m.orgId } }),
        );
        if (!org.logoKey) throw new AppError(ErrorCode.NOT_FOUND);
        let file;
        try {
          file = await storage.getObject(org.logoKey);
        } catch {
          throw new AppError(ErrorCode.STORAGE_UNAVAILABLE);
        }
        if (!file) throw new AppError(ErrorCode.NOT_FOUND);
        return reply
          .header("content-type", file.contentType)
          .header("cache-control", "private, max-age=300")
          .send(file.body);
      },
    );

    app.get(
      "/organization/security",
      {
        schema: {
          tags,
          summary: "Security settings",
          response: { 200: securitySettingsResponseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "settings.security.view");
        const org = await db.withMember(m, (tx) =>
          tx.organization.findUniqueOrThrow({ where: { id: m.orgId } }),
        );
        return {
          requireTwoStepForAdmins: org.requireTwoStepForAdmins,
          sessionIdleHours: org.sessionIdleHours,
          sessionMaxDays: org.sessionMaxDays,
          limits: { maxIdleHours: env.SESSION_IDLE_HOURS, maxDays: env.SESSION_MAX_DAYS },
        };
      },
    );

    app.put(
      "/organization/security",
      {
        schema: {
          tags,
          summary: "Change security settings (within the platform limits)",
          body: securitySettingsSchema,
          response: { 200: securitySettingsResponseSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "settings.security.edit");
        const b = req.body;
        if (
          (b.sessionIdleHours !== null && b.sessionIdleHours > env.SESSION_IDLE_HOURS) ||
          (b.sessionMaxDays !== null && b.sessionMaxDays > env.SESSION_MAX_DAYS)
        ) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "session", message: "ABOVE_LIMIT" }],
          });
        }
        // Do not lock yourself out: turning on the rule needs your own two-step login.
        if (b.requireTwoStepForAdmins && !m.auth.user.twoStepEnabledAt) {
          throw new AppError(ErrorCode.TWO_STEP_SETUP_REQUIRED);
        }
        const org = await db.withMember(m, async (tx) => {
          const after = await tx.organization.update({ where: { id: m.orgId }, data: b });
          await emitEvent(tx, {
            type: "organization.updated",
            organizationId: m.orgId,
            payload: {
              organizationId: m.orgId,
              changedFields: ["requireTwoStepForAdmins", "sessionIdleHours", "sessionMaxDays"],
            },
            actor: actorOf(m.auth),
          });
          return after;
        });
        // A security change is a privilege change: new session secret.
        const token = await db.withUser(m.userId, (tx) => rotateSession(tx, m.auth.session.id));
        setSessionCookie(ctx, reply, token);
        return {
          requireTwoStepForAdmins: org.requireTwoStepForAdmins,
          sessionIdleHours: org.sessionIdleHours,
          sessionMaxDays: org.sessionMaxDays,
          limits: { maxIdleHours: env.SESSION_IDLE_HOURS, maxDays: env.SESSION_MAX_DAYS },
        };
      },
    );
  };
