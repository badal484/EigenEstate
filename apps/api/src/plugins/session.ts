import type { RequestHandler } from "express";
import { lookupSession } from "@eigen/db";
import { resolveLocale } from "@eigen/shared";
import { hashToken } from "@eigen/shared/node";
import { type Auth, clearSessionCookie, SESSION_COOKIE } from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";
import { replyOf } from "../http/request.ts";
import type { ApiRequest } from "../http/types.ts";

const TOUCH_EVERY_MS = 60_000;

/**
 * Loads the signed-in person for each request from the session cookie:
 *  1. the cookie value is hashed and looked up (narrow database function);
 *  2. the session, person, companies and staff flag are read in the person's own context;
 *  3. idle and maximum lifetime are enforced (the stricter of platform and company setting);
 *  4. last-seen time is updated at most once a minute.
 */
export function session(ctx: AppContext): RequestHandler {
  return async (expressReq, _res, next) => {
    const req = expressReq as unknown as ApiRequest;
    const reply = replyOf(req);
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return next();
    const found = await lookupSession(ctx.db, hashToken(token));
    if (!found) {
      req.authProblem = "EXPIRED";
      clearSessionCookie(ctx, reply);
      return next();
    }
    const auth = await ctx.db.withUser(found.userId, async (tx): Promise<Auth | "expired"> => {
      const session = await tx.session.findUnique({ where: { id: found.sessionId } });
      const user = await tx.user.findUnique({ where: { id: found.userId } });
      if (!session || !user || session.revokedAt || user.status === "DISABLED") return "expired";
      const memberships = await tx.membership.findMany({
        where: { userId: user.id },
        include: { organization: true },
        orderBy: { createdAt: "asc" },
      });
      const list = memberships.map(({ organization, ...membership }) => ({
        membership,
        organization,
      }));
      const current = list.find((m) => m.organization.id === session.activeOrganizationId);
      // Has the active company paid for a plan yet? (narrow yes/no function, ADR 0075)
      const active = current
        ? {
            ...current,
            awaitingPayment: (
              await tx.$queryRaw<Array<{ waiting: boolean }>>`
                SELECT billing_awaiting_payment(${current.organization.id}::uuid) AS waiting`
            )[0]!.waiting,
          }
        : null;
      const org = active?.organization;
      const idleHours = Math.min(ctx.env.SESSION_IDLE_HOURS, org?.sessionIdleHours ?? Infinity);
      const maxDays = Math.min(ctx.env.SESSION_MAX_DAYS, org?.sessionMaxDays ?? Infinity);
      const now = Date.now();
      if (
        session.lastSeenAt.getTime() + idleHours * 3_600_000 < now ||
        session.createdAt.getTime() + maxDays * 86_400_000 < now
      ) {
        await tx.session.update({
          where: { id: session.id },
          data: { revokedAt: new Date(), revokedReason: "EXPIRED" },
        });
        return "expired";
      }
      if (now - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
        await tx.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
      }
      const isPlatformAdmin = !!(await tx.platformAdmin.findFirst({
        where: { userId: user.id, status: "ACTIVE" },
        select: { id: true },
      }));
      const adminRole = active?.membership.role === "OWNER" || active?.membership.role === "ADMIN";
      const twoStepSetupRequired =
        !user.twoStepEnabledAt &&
        (isPlatformAdmin || (!!org?.requireTwoStepForAdmins && adminRole));
      return { session, user, memberships: list, active, isPlatformAdmin, twoStepSetupRequired };
    });
    if (auth === "expired") {
      req.authProblem = "EXPIRED";
      clearSessionCookie(ctx, reply);
      return next();
    }
    req.auth = auth;
    req.locale = resolveLocale({
      userLocale: auth.user.locale,
      acceptLanguage: req.headers["accept-language"],
      orgDefaultLocale: auth.active?.organization.defaultLocale,
    });
    reply.header("content-language", req.locale);
    next();
  };
}
