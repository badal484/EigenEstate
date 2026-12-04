import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, lookupAuthToken, lookupUserIdByEmail, Prisma } from "@eigen/db";
import {
  AppError,
  emailBodySchema,
  ErrorCode,
  LEGAL_VERSIONS,
  loginBodySchema,
  loginResultSchema,
  permissionsFor,
  type MembershipRole,
  resetPasswordBodySchema,
  sessionResponseSchema,
  type SessionResponse,
  signupBodySchema,
  tokenBodySchema,
  twoStepBodySchema,
} from "@eigen/shared";
import { hashToken } from "@eigen/shared/node";
import {
  type Auth,
  assertGoodPassword,
  clearSessionCookie,
  createSession,
  defaultActiveOrganization,
  limitAttempts,
  requireUser,
  rotateSession,
  setSessionCookie,
  verifySecondFactor,
} from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";
import {
  burnPasswordCheck,
  hashPassword,
  needsRehash,
  verifyPassword,
} from "../lib/security/passwords.ts";

const ok = z.object({ ok: z.literal(true) });
const tags = ["auth"];

/** What the web app needs to know about the signed-in person. */
export async function sessionView(ctx: AppContext, auth: Auth): Promise<SessionResponse> {
  const active = auth.active;
  let supportAccessUntil: string | null = null;
  const usable =
    active && active.organization.status === "ACTIVE" && active.membership.status === "ACTIVE";
  if (usable) {
    const grant = await ctx.db.withMember(
      { orgId: active.organization.id, userId: auth.user.id },
      (tx) =>
        tx.supportAccessGrant.findFirst({
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { expiresAt: "desc" },
        }),
    );
    supportAccessUntil = grant?.expiresAt.toISOString() ?? null;
  }
  return {
    user: {
      id: auth.user.id,
      name: auth.user.name,
      email: auth.user.email,
      locale: auth.user.locale as SessionResponse["user"]["locale"],
      emailVerified: !!auth.user.emailVerifiedAt,
      twoStepEnabled: !!auth.user.twoStepEnabledAt,
      isPlatformAdmin: auth.isPlatformAdmin,
    },
    twoStepPending: auth.session.twoStepPending,
    twoStepSetupRequired: auth.twoStepSetupRequired,
    memberships: auth.memberships.map((m) => ({
      membershipId: m.membership.id,
      organizationId: m.organization.id,
      organizationName: m.organization.name,
      organizationStatus: m.organization.status,
      role: m.membership.role,
      status: m.membership.status,
    })),
    activeOrganization: active
      ? {
          id: active.organization.id,
          name: active.organization.name,
          status: active.organization.status,
          role: active.membership.role,
          permissions:
            usable && !auth.twoStepSetupRequired
              ? permissionsFor(active.membership.role as MembershipRole)
              : [],
          onboardingStep: active.organization.onboardingStep,
          defaultLocale: active.organization.defaultLocale as SessionResponse["user"]["locale"],
          hasLogo: !!active.organization.logoKey,
          supportAccessUntil,
        }
      : null,
  };
}

export const authRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;

    app.get(
      "/auth/csrf",
      {
        schema: {
          tags,
          summary: "Get the CSRF token (also set as a cookie)",
          response: { 200: z.object({ csrfToken: z.string() }) },
        },
      },
      async (_req, reply) => ({ csrfToken: reply.ensureCsrfCookie() }),
    );

    app.get(
      "/auth/providers",
      {
        schema: {
          tags,
          summary: "Which sign-in methods are switched on",
          response: { 200: z.object({ password: z.boolean(), google: z.boolean() }) },
        },
      },
      async () => ({ password: true, google: env.GOOGLE_SIGNIN_ENABLED }),
    );

    app.get(
      "/auth/session",
      {
        schema: {
          tags,
          summary: "The signed-in person, their companies and the active company",
          response: { 200: sessionResponseSchema },
        },
      },
      // Does not set the CSRF cookie: only GET /auth/csrf does. Two responses setting
      // different tokens at the same time would leave the browser with a mismatched pair.
      async (req) => {
        const auth = requireUser(req, { allowTwoStepPending: true, allowSetupRequired: true });
        return sessionView(ctx, auth);
      },
    );

    app.post(
      "/auth/signup",
      {
        schema: {
          tags,
          summary: "Create an account (email + password). Sends a verification email.",
          body: signupBodySchema,
          response: { 201: loginResultSchema },
        },
      },
      async (req, reply) => {
        const body = req.body;
        await limitAttempts(ctx, req, "signup", body.email);
        assertGoodPassword(body.password, { email: body.email, name: body.name });
        // Accepted trade-off (ADR 0010): sign-up says when an email is taken.
        if (await lookupUserIdByEmail(db, body.email)) throw new AppError(ErrorCode.EMAIL_IN_USE);
        const passwordHash = await hashPassword(body.password);
        const userId = crypto.randomUUID();
        const now = new Date();
        try {
          const token = await db.withContext({ actor: "system", userId }, async (tx) => {
            await tx.user.create({
              data: {
                id: userId,
                email: body.email,
                name: body.name,
                locale: body.locale,
                status: "ACTIVE",
                passwordHash,
                termsVersion: LEGAL_VERSIONS.terms,
                termsAcceptedAt: now,
                privacyVersion: LEGAL_VERSIONS.privacy,
                privacyAcceptedAt: now,
                lastLoginAt: now,
              },
            });
            await emitEvent(tx, {
              type: "user.signed_up",
              userId,
              payload: { userId },
              actor: { type: "USER", userId, label: body.name },
              metadata: {
                termsVersion: LEGAL_VERSIONS.terms,
                privacyVersion: LEGAL_VERSIONS.privacy,
              },
              ip: req.ip,
            });
            const { token } = await createSession(ctx, tx, {
              userId,
              activeOrganizationId: null,
              twoStepPending: false,
              req,
            });
            return token;
          });
          setSessionCookie(ctx, reply, token);
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw new AppError(ErrorCode.EMAIL_IN_USE);
          }
          throw error;
        }
        return reply.status(201).send({ status: "SIGNED_IN" as const });
      },
    );

    app.post(
      "/auth/login",
      {
        schema: {
          tags,
          summary: "Log in with email and password",
          description: "Wrong email, wrong password and a paused account all give the same error.",
          body: loginBodySchema,
          response: { 200: loginResultSchema },
        },
      },
      async (req, reply) => {
        const { email, password } = req.body;
        await limitAttempts(ctx, req, "login", email);
        const userId = await lookupUserIdByEmail(db, email);
        if (!userId) {
          await burnPasswordCheck(password);
          throw new AppError(ErrorCode.INVALID_CREDENTIALS);
        }
        const result = await db.withUser(userId, async (tx) => {
          const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
          const actor = { type: "USER" as const, userId, label: user.name };
          const fail = async (reason: "BAD_PASSWORD" | "LOCKED" | "DISABLED") => {
            await emitEvent(tx, {
              type: "auth.login_failed",
              userId,
              payload: { userId, reason },
              actor,
              ip: req.ip,
            });
            return { ok: false as const };
          };
          if (user.status === "DISABLED" || !user.passwordHash) {
            await burnPasswordCheck(password);
            return fail("DISABLED");
          }
          const passwordOk = await verifyPassword(user.passwordHash, password);
          if (user.lockedUntil && user.lockedUntil > new Date()) return fail("LOCKED");
          if (!passwordOk) {
            const failures = user.failedLoginCount + 1;
            const lock = failures >= env.LOGIN_MAX_FAILURES;
            const until = new Date(Date.now() + env.LOGIN_LOCK_MINUTES * 60_000);
            await tx.user.update({
              where: { id: userId },
              data: lock
                ? { failedLoginCount: 0, lockedUntil: until }
                : { failedLoginCount: failures },
            });
            if (lock) {
              await emitEvent(tx, {
                type: "auth.locked",
                userId,
                payload: { userId, until: until.toISOString() },
                actor,
                ip: req.ip,
              });
            }
            return fail("BAD_PASSWORD");
          }

          await tx.user.update({
            where: { id: userId },
            data: {
              failedLoginCount: 0,
              lockedUntil: null,
              lastLoginAt: new Date(),
              ...(needsRehash(user.passwordHash)
                ? { passwordHash: await hashPassword(password) }
                : {}),
            },
          });
          const memberships = await tx.membership.findMany({
            where: { userId },
            include: { organization: true },
            orderBy: { createdAt: "asc" },
          });
          const twoStepPending = !!user.twoStepEnabledAt;
          const { token, session } = await createSession(ctx, tx, {
            userId,
            activeOrganizationId: defaultActiveOrganization(
              memberships.map(({ organization, ...membership }) => ({ membership, organization })),
            ),
            twoStepPending,
            req,
          });
          if (!twoStepPending) await announceLogin(tx, session.id, userId, actor, req.ip);
          return { ok: true as const, token, twoStepPending };
        });
        if (!result.ok) throw new AppError(ErrorCode.INVALID_CREDENTIALS);
        setSessionCookie(ctx, reply, result.token);
        return { status: result.twoStepPending ? "TWO_STEP_REQUIRED" : "SIGNED_IN" } as const;
      },
    );

    app.post(
      "/auth/two-step",
      {
        schema: {
          tags,
          summary: "Enter the two-step code (or a recovery code) after the password",
          body: twoStepBodySchema,
          response: { 200: loginResultSchema },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req, { allowTwoStepPending: true, allowSetupRequired: true });
        if (!auth.session.twoStepPending) return { status: "SIGNED_IN" as const };
        await limitAttempts(ctx, req, "two-step", auth.user.id);
        const result = await db.withUser(auth.user.id, async (tx) => {
          const user = await tx.user.findUniqueOrThrow({ where: { id: auth.user.id } });
          const actor = { type: "USER" as const, userId: user.id, label: user.name };
          if (!(await verifySecondFactor(ctx, tx, user, req.body.code))) {
            await emitEvent(tx, {
              type: "auth.login_failed",
              userId: user.id,
              payload: { userId: user.id, reason: "BAD_TWO_STEP_CODE" },
              actor,
              ip: req.ip,
            });
            return null;
          }
          const token = await rotateSession(tx, auth.session.id, {
            twoStepPending: false,
            twoStepVerifiedAt: new Date(),
          });
          await announceLogin(tx, auth.session.id, user.id, actor, req.ip);
          return token;
        });
        if (!result) throw new AppError(ErrorCode.TWO_STEP_INVALID);
        setSessionCookie(ctx, reply, result);
        return { status: "SIGNED_IN" as const };
      },
    );

    app.post(
      "/auth/logout",
      { schema: { tags, summary: "Log out this browser", response: { 200: ok } } },
      async (req, reply) => {
        const auth = req.auth;
        if (auth) {
          await db.withUser(auth.user.id, async (tx) => {
            await tx.session.update({
              where: { id: auth.session.id },
              data: { revokedAt: new Date(), revokedReason: "LOGOUT" },
            });
            await emitEvent(tx, {
              type: "session.revoked",
              userId: auth.user.id,
              payload: {
                userId: auth.user.id,
                sessionId: auth.session.id,
                scope: "ONE",
                reason: "LOGOUT",
              },
              actor: { type: "USER", userId: auth.user.id, label: auth.user.name },
              ip: req.ip,
            });
          });
        }
        clearSessionCookie(ctx, reply);
        return { ok: true as const };
      },
    );

    app.post(
      "/auth/verify-email",
      {
        schema: {
          tags,
          summary: "Confirm an email address with the link from the email",
          body: tokenBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        await limitAttempts(ctx, req, "verify-email");
        const found = await lookupAuthToken(db, hashToken(req.body.token), "VERIFY_EMAIL");
        if (!found) throw new AppError(ErrorCode.TOKEN_INVALID);
        const used = await db.withContext({ actor: "system", userId: found.userId }, async (tx) => {
          const claimed = await tx.authToken.updateMany({
            where: { id: found.tokenId, usedAt: null, expiresAt: { gt: new Date() } },
            data: { usedAt: new Date() },
          });
          if (claimed.count !== 1) return false;
          const user = await tx.user.findUniqueOrThrow({ where: { id: found.userId } });
          if (!user.emailVerifiedAt) {
            await tx.user.update({
              where: { id: user.id },
              data: { emailVerifiedAt: new Date() },
            });
            await emitEvent(tx, {
              type: "user.email_verified",
              userId: user.id,
              payload: { userId: user.id },
              actor: { type: "USER", userId: user.id, label: user.name },
              ip: req.ip,
            });
          }
          return true;
        });
        if (!used) throw new AppError(ErrorCode.TOKEN_INVALID);
        return { ok: true as const };
      },
    );

    app.post(
      "/auth/resend-verification",
      {
        schema: {
          tags,
          summary: "Send a new verification email to the signed-in person",
          response: { 202: ok },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req, { allowSetupRequired: true });
        await limitAttempts(ctx, req, "resend-verification", auth.user.id);
        if (!auth.user.emailVerifiedAt) {
          await db.withUser(auth.user.id, (tx) =>
            emitEvent(tx, {
              type: "user.verification_requested",
              userId: auth.user.id,
              payload: { userId: auth.user.id },
              actor: { type: "USER", userId: auth.user.id, label: auth.user.name },
            }),
          );
        }
        return reply.status(202).send({ ok: true as const });
      },
    );

    app.post(
      "/auth/forgot-password",
      {
        schema: {
          tags,
          summary: "Email a password reset link",
          description: "Always answers the same, whether or not the email has an account.",
          body: emailBodySchema,
          response: { 202: ok },
        },
      },
      async (req, reply) => {
        await limitAttempts(ctx, req, "forgot-password", req.body.email);
        const userId = await lookupUserIdByEmail(db, req.body.email);
        if (userId) {
          await db.withContext({ actor: "system", userId }, (tx) =>
            emitEvent(tx, {
              type: "user.password_reset_requested",
              userId,
              payload: { userId },
              ip: req.ip,
            }),
          );
        }
        return reply.status(202).send({ ok: true as const });
      },
    );

    app.post(
      "/auth/reset-password",
      {
        schema: {
          tags,
          summary: "Choose a new password with the link from the email",
          description: "Logs out every other session of the account.",
          body: resetPasswordBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        await limitAttempts(ctx, req, "reset-password");
        const found = await lookupAuthToken(db, hashToken(req.body.token), "RESET_PASSWORD");
        if (!found) throw new AppError(ErrorCode.TOKEN_INVALID);
        const keepSessionId = req.auth?.user.id === found.userId ? req.auth.session.id : undefined;
        const passwordHash = await db.withContext(
          { actor: "system", userId: found.userId },
          async (tx) => {
            const user = await tx.user.findUniqueOrThrow({ where: { id: found.userId } });
            assertGoodPassword(req.body.password, { email: user.email, name: user.name });
            return hashPassword(req.body.password);
          },
        );
        const done = await db.withContext({ actor: "system", userId: found.userId }, async (tx) => {
          const claimed = await tx.authToken.updateMany({
            where: { id: found.tokenId, usedAt: null, expiresAt: { gt: new Date() } },
            data: { usedAt: new Date() },
          });
          if (claimed.count !== 1) return false;
          // Other reset links stop working too.
          await tx.authToken.updateMany({
            where: { userId: found.userId, purpose: "RESET_PASSWORD", usedAt: null },
            data: { usedAt: new Date() },
          });
          const user = await tx.user.update({
            where: { id: found.userId },
            data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
          });
          await tx.session.updateMany({
            where: {
              userId: user.id,
              revokedAt: null,
              ...(keepSessionId ? { id: { not: keepSessionId } } : {}),
            },
            data: { revokedAt: new Date(), revokedReason: "PASSWORD_RESET" },
          });
          const actor = { type: "USER" as const, userId: user.id, label: user.name };
          await emitEvent(tx, {
            type: "user.password_reset",
            userId: user.id,
            payload: { userId: user.id },
            actor,
            ip: req.ip,
          });
          await emitEvent(tx, {
            type: "session.revoked",
            userId: user.id,
            payload: {
              userId: user.id,
              sessionId: null,
              scope: keepSessionId ? "OTHERS" : "ALL",
              reason: "PASSWORD_RESET",
            },
            actor,
            ip: req.ip,
          });
          return true;
        });
        if (!done) throw new AppError(ErrorCode.TOKEN_INVALID);
        return { ok: true as const };
      },
    );
  };

/** Records a successful login; flags a device (browser) not seen on this account before. */
async function announceLogin(
  tx: Parameters<Parameters<AppContext["db"]["withUser"]>[1]>[0],
  sessionId: string,
  userId: string,
  actor: { type: "USER"; userId: string; label: string },
  ip: string,
) {
  const current = await tx.session.findUniqueOrThrow({ where: { id: sessionId } });
  const earlier = await tx.session.findMany({
    where: { userId, id: { not: sessionId } },
    select: { userAgent: true },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const newDevice = earlier.length > 0 && !earlier.some((s) => s.userAgent === current.userAgent);
  await emitEvent(tx, {
    type: "auth.login_succeeded",
    userId,
    payload: { userId, sessionId, newDevice },
    actor,
    ip,
  });
}
