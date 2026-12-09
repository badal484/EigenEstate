import type { FastifyReply, FastifyRequest } from "fastify";
import type { Membership, Organization, Session, TenantTx, User } from "@eigen/db";
import type { EventActor } from "@eigen/db";
import {
  API_PREFIX,
  AppError,
  checkPassword,
  ErrorCode,
  hasPermission,
  type MembershipRole,
  type Permission,
} from "@eigen/shared";
import { generateToken, hashToken, isCommonPassword } from "@eigen/shared/node";
import type { AppContext } from "./context.ts";
import { hashRecoveryCode, looksLikeRecoveryCode } from "./security/recovery-codes.ts";
import { verifyTotp } from "./security/totp.ts";

export const SESSION_COOKIE = "eigen_session";

export interface AuthMembership {
  membership: Membership;
  organization: Organization;
  /** The company has not paid for a plan yet (ADR 0075). */
  awaitingPayment?: boolean;
}

/**
 * What a company that has not paid for a plan yet may still use: choosing a plan and paying,
 * its own account and company setup, notifications and asking support for help.
 */
const OPEN_BEFORE_PAYMENT = [
  "/billing",
  "/account",
  "/auth",
  "/organization",
  "/notifications",
  "/support",
].map((p) => `${API_PREFIX}${p}`);

function openBeforePayment(url: string | undefined): boolean {
  return !!url && OPEN_BEFORE_PAYMENT.some((p) => url === p || url.startsWith(`${p}/`));
}

/** The signed-in person for this request (loaded by the session plugin). */
export interface Auth {
  session: Session;
  user: User;
  memberships: AuthMembership[];
  /** Membership in the session's active company, if any. */
  active: AuthMembership | null;
  isPlatformAdmin: boolean;
  twoStepSetupRequired: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    auth: Auth | null;
    /** Why there is no auth although a cookie was sent. */
    authProblem: "EXPIRED" | null;
  }
}

// ---------- cookies and sessions ----------

export function setSessionCookie(ctx: AppContext, reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure: ctx.env.COOKIE_SECURE,
    sameSite: "lax",
    maxAge: ctx.env.SESSION_MAX_DAYS * 86_400,
  });
}

export function clearSessionCookie(ctx: AppContext, reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, {
    path: "/",
    httpOnly: true,
    secure: ctx.env.COOKIE_SECURE,
    sameSite: "lax",
  });
}

/** Creates a session row (inside the person's own context) and returns the cookie value. */
export async function createSession(
  ctx: AppContext,
  tx: TenantTx,
  input: {
    userId: string;
    activeOrganizationId: string | null;
    twoStepPending: boolean;
    req: FastifyRequest;
  },
): Promise<{ token: string; session: Session }> {
  const token = generateToken();
  const session = await tx.session.create({
    data: {
      tokenHash: hashToken(token),
      userId: input.userId,
      activeOrganizationId: input.activeOrganizationId,
      twoStepPending: input.twoStepPending,
      twoStepVerifiedAt: null,
      userAgent: input.req.headers["user-agent"]?.slice(0, 400) ?? null,
      ip: input.req.ip ?? null,
      expiresAt: new Date(Date.now() + ctx.env.SESSION_MAX_DAYS * 86_400_000),
    },
  });
  return { token, session };
}

/**
 * Gives the session a new secret (after login, two-step, switching company, role or
 * security changes). The old cookie value stops working immediately.
 */
export async function rotateSession(
  tx: TenantTx,
  sessionId: string,
  data: Partial<
    Pick<Session, "activeOrganizationId" | "twoStepPending" | "twoStepVerifiedAt">
  > = {},
): Promise<string> {
  const token = generateToken();
  await tx.session.update({
    where: { id: sessionId },
    data: { ...data, tokenHash: hashToken(token) },
  });
  return token;
}

/** First ACTIVE membership in an ACTIVE company (oldest first), used after login. */
export function defaultActiveOrganization(memberships: AuthMembership[]): string | null {
  const usable = memberships.find(
    (m) => m.membership.status === "ACTIVE" && m.organization.status === "ACTIVE",
  );
  return (usable ?? memberships[0])?.organization.id ?? null;
}

// ---------- guards ----------

export function requireUser(
  req: FastifyRequest,
  options: { allowTwoStepPending?: boolean; allowSetupRequired?: boolean } = {},
): Auth {
  const auth = req.auth;
  if (!auth) {
    throw new AppError(
      req.authProblem === "EXPIRED" ? ErrorCode.SESSION_EXPIRED : ErrorCode.UNAUTHENTICATED,
    );
  }
  if (auth.session.twoStepPending && !options.allowTwoStepPending) {
    throw new AppError(ErrorCode.TWO_STEP_REQUIRED);
  }
  if (auth.twoStepSetupRequired && !options.allowSetupRequired) {
    throw new AppError(ErrorCode.TWO_STEP_SETUP_REQUIRED);
  }
  return auth;
}

export function requireVerifiedEmail(auth: Auth) {
  if (!auth.user.emailVerifiedAt) throw new AppError(ErrorCode.EMAIL_NOT_VERIFIED);
}

export interface MemberAuth {
  auth: Auth;
  userId: string;
  orgId: string;
  role: MembershipRole;
  membershipId: string;
  organization: Organization;
}

/**
 * The person must be an ACTIVE member of their ACTIVE active company and, if given,
 * hold the permission. (The database checks membership again on every row.)
 */
export function requireMember(req: FastifyRequest, permission?: Permission): MemberAuth {
  const auth = requireUser(req);
  const active = auth.active;
  if (!active) throw new AppError(ErrorCode.NO_ACTIVE_ORGANIZATION);
  if (active.organization.status !== "ACTIVE") throw new AppError(ErrorCode.ORGANIZATION_SUSPENDED);
  if (active.membership.status !== "ACTIVE") throw new AppError(ErrorCode.FORBIDDEN);
  if (active.awaitingPayment && !openBeforePayment(req.routeOptions.url)) {
    throw new AppError(ErrorCode.PAYMENT_REQUIRED);
  }
  const role = active.membership.role as MembershipRole;
  if (permission && !hasPermission(role, permission)) throw new AppError(ErrorCode.FORBIDDEN);
  return {
    auth,
    userId: auth.user.id,
    orgId: active.organization.id,
    role,
    membershipId: active.membership.id,
    organization: active.organization,
  };
}

/**
 * Eigen Estate staff with two-step login set up AND entered in this session.
 * Anyone else gets "not found", so the platform area does not reveal itself.
 */
export function requirePlatformAdmin(req: FastifyRequest): Auth {
  const auth = requireUser(req);
  if (!auth.isPlatformAdmin) throw new AppError(ErrorCode.NOT_FOUND);
  if (!auth.user.twoStepEnabledAt || !auth.session.twoStepVerifiedAt) {
    throw new AppError(ErrorCode.TWO_STEP_SETUP_REQUIRED);
  }
  return auth;
}

export function actorOf(auth: Auth): EventActor {
  return { type: "USER", userId: auth.user.id, label: auth.user.name };
}

// ---------- passwords and codes ----------

/** Refuses weak passwords with the list of problems (shown by the web app). */
export function assertGoodPassword(password: string, person: { email?: string; name?: string }) {
  const problems = checkPassword(password, { ...person, isCommon: isCommonPassword });
  if (problems.length) throw new AppError(ErrorCode.PASSWORD_REJECTED, { details: { problems } });
}

/** Sign-in style limits: per IP address and per email (or person). */
export async function limitAttempts(
  ctx: AppContext,
  req: FastifyRequest,
  action: string,
  who?: string,
) {
  const [okIp, okWho] = await Promise.all([
    ctx.limiters.ip.take(`${action}:${req.ip}`),
    who ? ctx.limiters.email.take(`${action}:${who.toLowerCase()}`) : true,
  ]);
  if (!okIp || !okWho) throw new AppError(ErrorCode.RATE_LIMITED);
}

/**
 * Checks a six-digit app code or a recovery code for the person (inside their context).
 * App codes cannot be used twice; recovery codes work once.
 */
export async function verifySecondFactor(
  ctx: AppContext,
  tx: TenantTx,
  user: User,
  code: string,
): Promise<boolean> {
  if (!user.twoStepEnabledAt || !user.twoStepSecretEnc) return false;
  const clean = code.replace(/\s/g, "");
  if (/^\d{6}$/.test(clean)) {
    const step = verifyTotp(ctx.box.open(user.twoStepSecretEnc), clean);
    if (step === null || step <= (user.twoStepLastStep ?? -1)) return false;
    const updated = await tx.user.updateMany({
      where: {
        id: user.id,
        OR: [{ twoStepLastStep: null }, { twoStepLastStep: { lt: step } }],
      },
      data: { twoStepLastStep: step },
    });
    return updated.count === 1;
  }
  if (looksLikeRecoveryCode(clean)) {
    const used = await tx.recoveryCode.updateMany({
      where: { userId: user.id, codeHash: hashRecoveryCode(clean), usedAt: null },
      data: { usedAt: new Date() },
    });
    return used.count === 1;
  }
  return false;
}
