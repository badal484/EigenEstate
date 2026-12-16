import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, lookupUserIdByEmail, lookupUserIdByGoogleSubject, Prisma } from "@eigen/db";
import {
  API_PREFIX,
  AppError,
  emailSchema,
  ErrorCode,
  type GoogleSignInProblem,
  LEGAL_VERSIONS,
  localeSchema,
  loginResultSchema,
  permissionsFor,
  type MembershipRole,
  sessionResponseSchema,
  type SessionResponse,
  twoStepBodySchema,
} from "@eigen/shared";
import {
  type Auth,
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
  codeChallenge,
  fakeCode,
  fakeGoogleProvider,
  type GoogleProvider,
  googleProvider,
  newOAuthState,
  OAUTH_COOKIE,
  OAUTH_COOKIE_MINUTES,
  oauthStateSchema,
  safeNextPath,
  sign,
  unsign,
} from "../lib/google.ts";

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
          awaitingPayment: !!active.awaitingPayment,
        }
      : null,
  };
}

/** The seeded demo owner (packages/db/scripts/seed.ts): the only account "Try the demo" opens. */
export const DEMO_LOGIN_EMAIL = "owner@asha-realty.example.com";

export const authRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    // "Try the demo": local only (production refuses ENABLE_DEMO_LOGIN=true at start-up).
    const demoLoginOn = env.ENABLE_DEMO_LOGIN && env.NODE_ENV !== "production";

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
          response: {
            200: z.object({ google: z.literal(true), fake: z.boolean(), demo: z.boolean() }),
          },
        },
      },
      async () => ({
        google: true as const,
        fake: env.GOOGLE_SIGNIN_PROVIDER === "fake",
        demo: demoLoginOn,
      }),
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

    // ---------- Google sign-in (the only way in, ADR 0063) ----------

    const google: GoogleProvider =
      ctx.google ??
      (env.GOOGLE_SIGNIN_PROVIDER === "google"
        ? googleProvider({
            clientId: env.GOOGLE_CLIENT_ID ?? "",
            clientSecret: env.GOOGLE_CLIENT_SECRET ?? "",
          })
        : fakeGoogleProvider({
            secret: env.SESSION_SECRET,
            pageUrl: new URL("/fake-google", env.APP_BASE_URL).toString(),
          }));
    // Through the web app's address, so the session cookie belongs to the web app.
    const redirectUri = new URL(`${API_PREFIX}/auth/google/callback`, env.APP_BASE_URL).toString();
    const webUrl = (path: string) => new URL(path, env.APP_BASE_URL).toString();
    const oauthCookie = {
      path: `${API_PREFIX}/auth/google`,
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: "lax" as const,
    };

    app.get(
      "/auth/google/start",
      {
        schema: {
          tags,
          summary: "Start signing in (or signing up) with Google",
          description:
            "Sends the browser to Google. Sign-up needs terms=accepted (the Terms and Privacy tick).",
          querystring: z.object({
            intent: z.enum(["login", "signup"]).default("login"),
            terms: z.literal("accepted").optional(),
            locale: localeSchema.default("en"),
            next: z.string().max(500).optional(),
          }),
        },
      },
      async (req, reply) => {
        await limitAttempts(ctx, req, "google-start");
        const q = req.query;
        const next = q.next ? safeNextPath(q.next) : env.POST_LOGIN_PATH;
        if (q.intent === "signup" && q.terms !== "accepted") {
          return reply.redirect(webUrl(`/signup?error=TERMS_REQUIRED`), 302);
        }
        const state = newOAuthState({
          intent: q.intent,
          termsAccepted: q.terms === "accepted",
          locale: q.locale,
          next,
        });
        reply.setCookie(OAUTH_COOKIE, sign(env.SESSION_SECRET, state), {
          ...oauthCookie,
          maxAge: OAUTH_COOKIE_MINUTES * 60,
        });
        const target = google.authorizationUrl({
          state: state.state,
          nonce: state.nonce,
          codeChallenge: codeChallenge(state.codeVerifier),
          redirectUri,
        });
        return reply.redirect(target, 302);
      },
    );

    app.get(
      "/auth/google/callback",
      {
        schema: {
          tags,
          summary: "Google sends the browser back here; signs the person in",
          querystring: z.object({
            code: z.string().max(4096).optional(),
            state: z.string().max(256).optional(),
            error: z.string().max(256).optional(),
          }),
        },
      },
      async (req, reply) => {
        const back = (path: string) => {
          reply.clearCookie(OAUTH_COOKIE, oauthCookie);
          return reply.redirect(webUrl(path), 302);
        };
        const fail = (code: GoogleSignInProblem, page: "/login" | "/signup" = "/login") =>
          back(`${page}?error=${code}`);

        await limitAttempts(ctx, req, "google-callback");
        const parsed = oauthStateSchema.safeParse(
          unsign(env.SESSION_SECRET, req.cookies[OAUTH_COOKIE]),
        );
        const saved = parsed.success ? parsed.data : null;
        if (!saved || saved.expiresAt < Date.now() || req.query.state !== saved.state) {
          return fail("SIGN_IN_EXPIRED");
        }
        if (req.query.error || !req.query.code) return fail("GOOGLE_CANCELLED");

        let identity;
        try {
          identity = await google.exchange({
            code: req.query.code,
            codeVerifier: saved.codeVerifier,
            redirectUri,
            nonce: saved.nonce,
          });
        } catch (error) {
          req.log.warn({ err: error }, "google sign-in rejected");
          return fail("GOOGLE_FAILED");
        }
        if (!identity.emailVerified) return fail("EMAIL_NOT_VERIFIED");

        const userId =
          (await lookupUserIdByGoogleSubject(db, identity.subject)) ??
          (await lookupUserIdByEmail(db, identity.email));

        if (!userId) {
          // New people come only from the sign-up page, with the Terms and Privacy tick.
          if (saved.intent !== "signup" || !saved.termsAccepted) {
            return fail("NO_ACCOUNT", "/signup");
          }
          const newId = crypto.randomUUID();
          const now = new Date();
          try {
            const token = await db.withContext({ actor: "system", userId: newId }, async (tx) => {
              await tx.user.create({
                data: {
                  id: newId,
                  email: identity.email,
                  name: identity.name,
                  locale: saved.locale,
                  status: "ACTIVE",
                  googleSubject: identity.subject,
                  emailVerifiedAt: now,
                  termsVersion: LEGAL_VERSIONS.terms,
                  termsAcceptedAt: now,
                  privacyVersion: LEGAL_VERSIONS.privacy,
                  privacyAcceptedAt: now,
                  lastLoginAt: now,
                },
              });
              await emitEvent(tx, {
                type: "user.signed_up",
                userId: newId,
                payload: { userId: newId },
                actor: { type: "USER", userId: newId, label: identity.name },
                metadata: {
                  termsVersion: LEGAL_VERSIONS.terms,
                  privacyVersion: LEGAL_VERSIONS.privacy,
                  via: "google",
                },
                ip: req.ip,
              });
              const { token } = await createSession(ctx, tx, {
                userId: newId,
                activeOrganizationId: null,
                twoStepPending: false,
                req,
              });
              return token;
            });
            setSessionCookie(ctx, reply, token);
          } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
              return fail("GOOGLE_ACCOUNT_MISMATCH");
            }
            throw error;
          }
          return back(saved.next);
        }

        const result = await db.withUser(userId, async (tx) => {
          const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
          const actor = { type: "USER" as const, userId, label: user.name };
          const refuse = async (
            reason: "DISABLED" | "GOOGLE_ACCOUNT_MISMATCH",
          ): Promise<{ ok: false; problem: GoogleSignInProblem }> => {
            await emitEvent(tx, {
              type: "auth.login_failed",
              userId,
              payload: { userId, reason },
              actor,
              ip: req.ip,
            });
            return {
              ok: false,
              problem: reason === "DISABLED" ? "ACCOUNT_DISABLED" : "GOOGLE_ACCOUNT_MISMATCH",
            };
          };
          // One Google account per person: a different Google account with the same email
          // address never takes over an account that is already linked.
          if (user.googleSubject && user.googleSubject !== identity.subject) {
            return refuse("GOOGLE_ACCOUNT_MISMATCH");
          }
          if (user.status === "DISABLED") return refuse("DISABLED");
          const linking = !user.googleSubject;
          await tx.user.update({
            where: { id: userId },
            data: {
              googleSubject: identity.subject,
              emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
              lastLoginAt: new Date(),
            },
          });
          if (linking) {
            await emitEvent(tx, {
              type: "auth.google_linked",
              userId,
              payload: { userId },
              actor,
              ip: req.ip,
            });
          }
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
        if (!result.ok) return fail(result.problem);
        setSessionCookie(ctx, reply, result.token);
        return back(
          result.twoStepPending ? `/two-step?next=${encodeURIComponent(saved.next)}` : saved.next,
        );
      },
    );

    if (env.GOOGLE_SIGNIN_PROVIDER === "fake" && env.NODE_ENV !== "production") {
      app.post(
        "/auth/google/fake-code",
        {
          schema: {
            tags,
            summary: "Development and tests only: the FAKE Google page's answer",
            description: "Refused in production (the FAKE provider cannot be configured there).",
            body: z.object({
              nonce: z.string().min(20).max(100),
              email: emailSchema,
              name: z.string().trim().min(1).max(100),
            }),
            response: { 200: z.object({ code: z.string() }) },
          },
        },
        async (req) => {
          await limitAttempts(ctx, req, "google-fake");
          return { code: fakeCode(env.SESSION_SECRET, req.body) };
        },
      );
    }

    if (demoLoginOn) {
      app.post(
        "/auth/demo-login",
        {
          schema: {
            tags,
            summary: "Development only: sign in as the FAKE demo owner (Try the demo)",
            description:
              "Exists only with ENABLE_DEMO_LOGIN=true outside production. Signs in only as the " +
              "seeded demo owner (an example.com address), never as a real person.",
            response: { 200: loginResultSchema },
          },
        },
        async (req, reply) => {
          await limitAttempts(ctx, req, "demo-login");
          const userId = await lookupUserIdByEmail(db, DEMO_LOGIN_EMAIL);
          if (!userId) {
            // The demo company is not there yet: run `pnpm db:seed`.
            throw new AppError(ErrorCode.NOT_FOUND, { details: { hint: "pnpm db:seed" } });
          }
          const result = await db.withUser(userId, async (tx) => {
            const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
            if (user.status === "DISABLED") throw new AppError(ErrorCode.NOT_FOUND);
            const actor = { type: "USER" as const, userId, label: user.name };
            const memberships = await tx.membership.findMany({
              where: { userId },
              include: { organization: true },
              orderBy: { createdAt: "asc" },
            });
            const twoStepPending = !!user.twoStepEnabledAt;
            const { token, session } = await createSession(ctx, tx, {
              userId,
              activeOrganizationId: defaultActiveOrganization(
                memberships.map(({ organization, ...membership }) => ({
                  membership,
                  organization,
                })),
              ),
              twoStepPending,
              req,
            });
            if (!twoStepPending) await announceLogin(tx, session.id, userId, actor, req.ip);
            return { token, twoStepPending };
          });
          setSessionCookie(ctx, reply, result.token);
          return { status: result.twoStepPending ? "TWO_STEP_REQUIRED" : "SIGNED_IN" } as const;
        },
      );
    }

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
