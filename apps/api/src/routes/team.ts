import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, type TenantTx } from "@eigen/db";
import {
  AppError,
  canAssignRole,
  canManageMember,
  ErrorCode,
  invitationSchema,
  inviteBodySchema,
  memberSchema,
  type MembershipRole,
  ownershipTransferBodySchema,
  roleBodySchema,
} from "@eigen/shared";
import {
  actorOf,
  limitAttempts,
  type MemberAuth,
  requireMember,
  rotateSession,
  setSessionCookie,
  verifySecondFactor,
} from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";

const tags = ["team"];
const ok = z.object({ ok: z.literal(true) });
const idParams = z.object({ id: z.uuid() });
export const INVITE_DAYS = 7;

async function activeOwnerCount(tx: TenantTx) {
  return tx.membership.count({ where: { role: "OWNER", status: "ACTIVE" } });
}

/** Loads a member of the active company that the actor may manage (404 if not in this company). */
async function manageable(tx: TenantTx, m: MemberAuth, membershipId: string) {
  const target = await tx.membership.findUnique({ where: { id: membershipId } });
  if (!target) throw new AppError(ErrorCode.NOT_FOUND);
  if (target.userId === m.userId) throw new AppError(ErrorCode.FORBIDDEN);
  if (!canManageMember(m.role, target.role as MembershipRole)) {
    throw new AppError(ErrorCode.ROLE_NOT_ALLOWED);
  }
  return target;
}

/** Never leave a company without an active owner. */
export async function assertNotLastOwner(tx: TenantTx, target: { role: string; status: string }) {
  if (target.role === "OWNER" && target.status === "ACTIVE" && (await activeOwnerCount(tx)) <= 1) {
    throw new AppError(ErrorCode.LAST_OWNER);
  }
}

/** How recent a Google sign-in must be to confirm handing over ownership. */
export const RECENT_SIGN_IN_MINUTES = 10;

export const teamRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/team/members",
      {
        schema: {
          tags,
          summary: "Members of my company",
          response: { 200: z.array(memberSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "team.view");
        const members = await db.withMember(m, (tx) =>
          tx.membership.findMany({ include: { user: true }, orderBy: { createdAt: "asc" } }),
        );
        return members.map((x) => ({
          membershipId: x.id,
          userId: x.userId,
          name: x.user.name,
          email: x.user.email,
          role: x.role,
          status: x.status,
          twoStepEnabled: !!x.user.twoStepEnabledAt,
          joinedAt: x.createdAt.toISOString(),
          isYou: x.userId === m.userId,
          managerScope: x.managerScope,
          channelPartnerFirmId: x.channelPartnerFirmId,
        }));
      },
    );

    app.patch(
      "/team/members/:id",
      {
        schema: {
          tags,
          summary: "Change a member's role",
          params: idParams,
          body: roleBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "team.manage");
        if (!canAssignRole(m.role, req.body.role)) throw new AppError(ErrorCode.ROLE_NOT_ALLOWED);
        await db.withMember(m, async (tx) => {
          const target = await manageable(tx, m, req.params.id);
          if (target.role === req.body.role) return;
          if (req.body.role !== "OWNER") await assertNotLastOwner(tx, target);
          await tx.membership.update({ where: { id: target.id }, data: { role: req.body.role } });
          await emitEvent(tx, {
            type: "member.role_changed",
            organizationId: m.orgId,
            payload: {
              membershipId: target.id,
              userId: target.userId,
              fromRole: target.role,
              toRole: req.body.role,
            },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    for (const action of ["deactivate", "reactivate"] as const) {
      app.post(
        `/team/members/:id/${action}`,
        {
          schema: {
            tags,
            summary: action === "deactivate" ? "Deactivate a member" : "Reactivate a member",
            params: idParams,
            response: { 200: ok },
          },
        },
        async (req) => {
          const m = requireMember(req, "team.manage");
          await db.withMember(m, async (tx) => {
            const target = await manageable(tx, m, req.params.id);
            const status = action === "deactivate" ? "DEACTIVATED" : "ACTIVE";
            if (target.status === status) return;
            if (action === "deactivate") await assertNotLastOwner(tx, target);
            await tx.membership.update({ where: { id: target.id }, data: { status } });
            await emitEvent(tx, {
              type: action === "deactivate" ? "member.deactivated" : "member.reactivated",
              organizationId: m.orgId,
              payload: { membershipId: target.id, userId: target.userId },
              actor: actorOf(m.auth),
            });
          });
          return { ok: true as const };
        },
      );
    }

    app.delete(
      "/team/members/:id",
      {
        schema: { tags, summary: "Remove a member", params: idParams, response: { 200: ok } },
      },
      async (req) => {
        const m = requireMember(req, "team.manage");
        await db.withMember(m, async (tx) => {
          const target = await manageable(tx, m, req.params.id);
          await assertNotLastOwner(tx, target);
          // The audit entry is written first, while the person is still a member.
          await emitEvent(tx, {
            type: "member.removed",
            organizationId: m.orgId,
            payload: { membershipId: target.id, userId: target.userId },
            actor: actorOf(m.auth),
          });
          await tx.membership.delete({ where: { id: target.id } });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/team/ownership-transfer",
      {
        schema: {
          tags,
          summary: "Make another member the owner (you become an administrator)",
          body: ownershipTransferBodySchema,
          response: { 200: ok },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "ownership.transfer");
        await limitAttempts(ctx, req, "ownership-transfer", m.userId);
        // Confirm it is really the owner: their two-step code, or (without two-step) a Google
        // sign-in in the last few minutes (ADR 0063).
        const confirmed = await db.withUser(m.userId, async (tx) => {
          const user = await tx.user.findUniqueOrThrow({ where: { id: m.userId } });
          if (user.twoStepEnabledAt) {
            if (!req.body.code) throw new AppError(ErrorCode.TWO_STEP_INVALID);
            return verifySecondFactor(ctx, tx, user, req.body.code);
          }
          const signedInAt = req.auth?.session.createdAt.getTime() ?? 0;
          if (Date.now() - signedInAt > RECENT_SIGN_IN_MINUTES * 60_000) {
            throw new AppError(ErrorCode.RECENT_SIGN_IN_REQUIRED);
          }
          return true;
        });
        if (!confirmed) throw new AppError(ErrorCode.TWO_STEP_INVALID);
        await db.withMember(m, async (tx) => {
          const target = await tx.membership.findUnique({ where: { id: req.body.toMembershipId } });
          if (!target) throw new AppError(ErrorCode.NOT_FOUND);
          if (target.userId === m.userId || target.status !== "ACTIVE") {
            throw new AppError(ErrorCode.BAD_REQUEST);
          }
          await tx.membership.update({ where: { id: target.id }, data: { role: "OWNER" } });
          await tx.membership.update({ where: { id: m.membershipId }, data: { role: "ADMIN" } });
          await emitEvent(tx, {
            type: "ownership.transferred",
            organizationId: m.orgId,
            payload: { fromUserId: m.userId, toUserId: target.userId },
            actor: actorOf(m.auth),
          });
        });
        const token = await db.withUser(m.userId, (tx) => rotateSession(tx, m.auth.session.id));
        setSessionCookie(ctx, reply, token);
        return { ok: true as const };
      },
    );

    // ---------- invitations ----------
    app.get(
      "/team/invitations",
      {
        schema: {
          tags,
          summary: "Pending invitations",
          response: { 200: z.array(invitationSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "team.view");
        const list = await db.withMember(m, async (tx) => {
          const invites = await tx.invitation.findMany({
            where: { acceptedAt: null, revokedAt: null },
            orderBy: { createdAt: "desc" },
          });
          const inviterIds = [...new Set(invites.map((i) => i.invitedByUserId).filter(Boolean))];
          const inviters = await tx.user.findMany({
            where: { id: { in: inviterIds as string[] } },
            select: { id: true, name: true },
          });
          return invites.map((i) => ({
            id: i.id,
            email: i.email,
            role: i.role,
            invitedBy: inviters.find((u) => u.id === i.invitedByUserId)?.name ?? null,
            expiresAt: i.expiresAt.toISOString(),
            lastSentAt: i.lastSentAt?.toISOString() ?? null,
            createdAt: i.createdAt.toISOString(),
          }));
        });
        return list;
      },
    );

    app.post(
      "/team/invitations",
      {
        schema: {
          tags,
          summary: "Invite someone by email (valid 7 days)",
          body: inviteBodySchema,
          response: { 201: invitationSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "team.invite");
        if (!canAssignRole(m.role, req.body.role)) throw new AppError(ErrorCode.ROLE_NOT_ALLOWED);
        const invite = await db.withMember(m, async (tx) => {
          const member = await tx.membership.findFirst({
            where: { user: { email: req.body.email } },
          });
          if (member) throw new AppError(ErrorCode.ALREADY_MEMBER);
          const open = await tx.invitation.findFirst({
            where: { email: req.body.email, acceptedAt: null, revokedAt: null },
          });
          if (open) {
            if (open.expiresAt > new Date()) throw new AppError(ErrorCode.CONFLICT);
            // An expired invitation is replaced by the new one.
            await tx.invitation.update({ where: { id: open.id }, data: { revokedAt: new Date() } });
          }
          const created = await tx.invitation.create({
            data: {
              organizationId: m.orgId,
              email: req.body.email,
              role: req.body.role,
              invitedByUserId: m.userId,
              expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
            },
          });
          await emitEvent(tx, {
            type: "member.invited",
            organizationId: m.orgId,
            payload: { invitationId: created.id, role: created.role },
            actor: actorOf(m.auth),
            metadata: { role: created.role },
          });
          return created;
        });
        return reply.status(201).send({
          id: invite.id,
          email: invite.email,
          role: invite.role,
          invitedBy: m.auth.user.name,
          expiresAt: invite.expiresAt.toISOString(),
          lastSentAt: null,
          createdAt: invite.createdAt.toISOString(),
        });
      },
    );

    const openInvite = async (tx: TenantTx, m: MemberAuth, id: string) => {
      const inv = await tx.invitation.findUnique({ where: { id } });
      if (!inv || inv.acceptedAt || inv.revokedAt) throw new AppError(ErrorCode.NOT_FOUND);
      if (!canAssignRole(m.role, inv.role as MembershipRole)) {
        throw new AppError(ErrorCode.ROLE_NOT_ALLOWED);
      }
      return inv;
    };

    app.post(
      "/team/invitations/:id/resend",
      {
        schema: {
          tags,
          summary: "Send the invitation again (new link, 7 more days)",
          params: idParams,
          response: { 200: ok },
        },
      },
      async (req) => {
        const m = requireMember(req, "team.invite");
        await limitAttempts(ctx, req, "invite-resend", req.params.id);
        await db.withMember(m, async (tx) => {
          const inv = await openInvite(tx, m, req.params.id);
          await tx.invitation.update({
            where: { id: inv.id },
            data: { expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) },
          });
          await emitEvent(tx, {
            type: "member.invite_resent",
            organizationId: m.orgId,
            payload: { invitationId: inv.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.delete(
      "/team/invitations/:id",
      {
        schema: { tags, summary: "Cancel an invitation", params: idParams, response: { 200: ok } },
      },
      async (req) => {
        const m = requireMember(req, "team.invite");
        await db.withMember(m, async (tx) => {
          const inv = await openInvite(tx, m, req.params.id);
          await tx.invitation.update({
            where: { id: inv.id },
            data: { revokedAt: new Date(), tokenHash: null },
          });
          await emitEvent(tx, {
            type: "member.invite_revoked",
            organizationId: m.orgId,
            payload: { invitationId: inv.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );
  };
