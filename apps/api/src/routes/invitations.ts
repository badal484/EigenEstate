import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  emitEvent,
  type InvitationPreview,
  lookupInvitation,
  lookupUserIdByEmail,
} from "@eigen/db";
import {
  AppError,
  ErrorCode,
  invitationPreviewSchema,
  loginResultSchema,
  type MembershipRole,
  tokenBodySchema,
} from "@eigen/shared";
import { hashToken } from "@eigen/shared/node";
import { limitAttempts, requireUser, rotateSession, setSessionCookie } from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";

const tags = ["invitations"];

async function pendingInvitation(ctx: AppContext, token: string): Promise<InvitationPreview> {
  const inv = await lookupInvitation(ctx.db, hashToken(token));
  if (!inv) throw new AppError(ErrorCode.TOKEN_INVALID);
  if (inv.status === "COMPANY_SUSPENDED") throw new AppError(ErrorCode.ORGANIZATION_SUSPENDED);
  if (inv.status !== "PENDING") throw new AppError(ErrorCode.TOKEN_INVALID);
  return inv;
}

/**
 * Joins the person to the company (a trusted system step: they are not a member yet).
 * The link was sent to this email, so the email counts as verified.
 */
async function join(ctx: AppContext, inv: InvitationPreview, user: { id: string; name: string }) {
  return ctx.db.withContext(
    { actor: "system", orgId: inv.organizationId, userId: user.id },
    async (tx) => {
      const claimed = await tx.invitation.updateMany({
        where: {
          id: inv.invitationId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { acceptedAt: new Date(), acceptedByUserId: user.id, tokenHash: null },
      });
      if (claimed.count !== 1) throw new AppError(ErrorCode.TOKEN_INVALID);
      const existing = await tx.membership.findFirst({ where: { userId: user.id } });
      if (existing?.status === "ACTIVE") throw new AppError(ErrorCode.ALREADY_MEMBER);
      const role = inv.role as MembershipRole;
      const membership = existing
        ? await tx.membership.update({
            where: { id: existing.id },
            data: { status: "ACTIVE", role },
          })
        : await tx.membership.create({
            data: { organizationId: inv.organizationId, userId: user.id, role },
          });
      await tx.user.updateMany({
        where: { id: user.id, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      await emitEvent(tx, {
        type: "member.joined",
        organizationId: inv.organizationId,
        payload: {
          membershipId: membership.id,
          userId: user.id,
          role,
          invitationId: inv.invitationId,
        },
        actor: { type: "USER", userId: user.id, label: user.name },
      });
    },
  );
}

export const invitationRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.post(
      "/invitations/preview",
      {
        schema: {
          tags,
          summary: "What an invitation link is for (company, email, role, status)",
          body: tokenBodySchema,
          response: { 200: invitationPreviewSchema },
        },
      },
      async (req) => {
        await limitAttempts(ctx, req, "invite-preview");
        const inv = await lookupInvitation(db, hashToken(req.body.token));
        if (!inv) throw new AppError(ErrorCode.TOKEN_INVALID);
        return {
          organizationName: inv.organizationName,
          email: inv.email,
          role: inv.role as MembershipRole,
          status: inv.status,
          accountExists: !!(await lookupUserIdByEmail(db, inv.email)),
        };
      },
    );

    app.post(
      "/invitations/accept",
      {
        schema: {
          tags,
          summary: "Accept an invitation as the signed-in person",
          body: tokenBodySchema,
          response: { 200: loginResultSchema },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req, { allowSetupRequired: true });
        await limitAttempts(ctx, req, "invite-accept", auth.user.id);
        const inv = await pendingInvitation(ctx, req.body.token);
        if (inv.email !== auth.user.email) throw new AppError(ErrorCode.INVITE_EMAIL_MISMATCH);
        await join(ctx, inv, auth.user);
        const token = await db.withUser(auth.user.id, (tx) =>
          rotateSession(tx, auth.session.id, { activeOrganizationId: inv.organizationId }),
        );
        setSessionCookie(ctx, reply, token);
        return { status: "SIGNED_IN" as const };
      },
    );
  };
