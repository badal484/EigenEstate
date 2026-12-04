import QRCode from "qrcode";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent } from "@eigen/db";
import {
  AppError,
  changePasswordBodySchema,
  describeUserAgent,
  ErrorCode,
  loginResultSchema,
  passwordOrCodeSchema,
  profileBodySchema,
  recoveryCodesResponseSchema,
  sessionListSchema,
  twoStepBodySchema,
  twoStepSetupResponseSchema,
} from "@eigen/shared";
import {
  actorOf,
  assertGoodPassword,
  type Auth,
  limitAttempts,
  requireUser,
  rotateSession,
  setSessionCookie,
  verifySecondFactor,
} from "../lib/auth.ts";
import type { AppContext } from "../lib/context.ts";
import { hashPassword, verifyPassword } from "../lib/security/passwords.ts";
import { generateRecoveryCodes, hashRecoveryCode } from "../lib/security/recovery-codes.ts";
import { generateTotpSecret, totpUri, verifyTotp } from "../lib/security/totp.ts";

const ok = z.object({ ok: z.literal(true) });
const tags = ["account"];
const idParams = z.object({ id: z.uuid() });

/** Is two-step login required for this person (staff, or admin of a company that demands it)? */
function twoStepIsRequired(auth: Auth): boolean {
  return (
    auth.isPlatformAdmin ||
    auth.memberships.some(
      (m) =>
        m.membership.status === "ACTIVE" &&
        m.organization.requireTwoStepForAdmins &&
        (m.membership.role === "OWNER" || m.membership.role === "ADMIN"),
    )
  );
}

export const accountRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const setup = { allowSetupRequired: true } as const;

    app.patch(
      "/account/profile",
      {
        schema: {
          tags,
          summary: "Change my name or language",
          body: profileBodySchema,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = requireUser(req, setup);
        await db.withUser(auth.user.id, (tx) =>
          tx.user.update({ where: { id: auth.user.id }, data: req.body }),
        );
        return { ok: true as const };
      },
    );

    app.post(
      "/account/password",
      {
        schema: {
          tags,
          summary: "Change my password (logs out my other sessions)",
          body: changePasswordBodySchema,
          response: { 200: ok },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req, setup);
        await limitAttempts(ctx, req, "change-password", auth.user.id);
        if (
          !auth.user.passwordHash ||
          !(await verifyPassword(auth.user.passwordHash, req.body.currentPassword))
        ) {
          throw new AppError(ErrorCode.INVALID_CREDENTIALS);
        }
        assertGoodPassword(req.body.newPassword, { email: auth.user.email, name: auth.user.name });
        const passwordHash = await hashPassword(req.body.newPassword);
        const token = await db.withUser(auth.user.id, async (tx) => {
          await tx.user.update({ where: { id: auth.user.id }, data: { passwordHash } });
          await tx.session.updateMany({
            where: { userId: auth.user.id, revokedAt: null, id: { not: auth.session.id } },
            data: { revokedAt: new Date(), revokedReason: "PASSWORD_CHANGED" },
          });
          const actor = actorOf(auth);
          await emitEvent(tx, {
            type: "user.password_changed",
            userId: auth.user.id,
            payload: { userId: auth.user.id },
            actor,
            ip: req.ip,
          });
          await emitEvent(tx, {
            type: "session.revoked",
            userId: auth.user.id,
            payload: {
              userId: auth.user.id,
              sessionId: null,
              scope: "OTHERS",
              reason: "PASSWORD_CHANGED",
            },
            actor,
            ip: req.ip,
          });
          return rotateSession(tx, auth.session.id);
        });
        setSessionCookie(ctx, reply, token);
        return { ok: true as const };
      },
    );

    // ---------- my sessions ----------
    app.get(
      "/account/sessions",
      { schema: { tags, summary: "My signed-in browsers", response: { 200: sessionListSchema } } },
      async (req) => {
        const auth = requireUser(req, setup);
        const sessions = await db.withUser(auth.user.id, (tx) =>
          tx.session.findMany({
            where: { revokedAt: null, expiresAt: { gt: new Date() } },
            orderBy: { lastSeenAt: "desc" },
          }),
        );
        return sessions.map((s) => ({
          id: s.id,
          current: s.id === auth.session.id,
          device: describeUserAgent(s.userAgent),
          ip: s.ip,
          createdAt: s.createdAt.toISOString(),
          lastSeenAt: s.lastSeenAt.toISOString(),
        }));
      },
    );

    const revoke = async (auth: Auth, ip: string, sessionId: string | null) => {
      await db.withUser(auth.user.id, async (tx) => {
        const result = await tx.session.updateMany({
          where: {
            revokedAt: null,
            ...(sessionId ? { id: sessionId } : { id: { not: auth.session.id } }),
          },
          data: { revokedAt: new Date(), revokedReason: "USER" },
        });
        if (sessionId && result.count === 0) throw new AppError(ErrorCode.NOT_FOUND);
        await emitEvent(tx, {
          type: "session.revoked",
          userId: auth.user.id,
          payload: {
            userId: auth.user.id,
            sessionId,
            scope: sessionId ? "ONE" : "OTHERS",
            reason: "USER",
          },
          actor: actorOf(auth),
          ip,
        });
      });
    };

    app.delete(
      "/account/sessions/:id",
      {
        schema: {
          tags,
          summary: "Log out one of my other sessions",
          params: idParams,
          response: { 200: ok },
        },
      },
      async (req) => {
        const auth = requireUser(req, setup);
        if (req.params.id === auth.session.id) throw new AppError(ErrorCode.BAD_REQUEST);
        await revoke(auth, req.ip, req.params.id);
        return { ok: true as const };
      },
    );

    app.post(
      "/account/sessions/revoke-others",
      { schema: { tags, summary: "Log out all my other sessions", response: { 200: ok } } },
      async (req) => {
        const auth = requireUser(req, setup);
        await revoke(auth, req.ip, null);
        return { ok: true as const };
      },
    );

    // ---------- two-step login ----------
    app.post(
      "/account/two-step/setup",
      {
        schema: {
          tags,
          summary: "Start setting up two-step login (QR code for an authenticator app)",
          response: { 200: twoStepSetupResponseSchema },
        },
      },
      async (req) => {
        const auth = requireUser(req, setup);
        if (auth.user.twoStepEnabledAt) throw new AppError(ErrorCode.CONFLICT);
        const secret = generateTotpSecret();
        await db.withUser(auth.user.id, (tx) =>
          tx.user.update({
            where: { id: auth.user.id },
            data: { twoStepPendingSecretEnc: ctx.box.seal(secret) },
          }),
        );
        const otpauthUri = totpUri(secret, auth.user.email);
        const qrSvg = await QRCode.toString(otpauthUri, { type: "svg", margin: 1, width: 200 });
        return { secret, otpauthUri, qrSvg };
      },
    );

    app.post(
      "/account/two-step/enable",
      {
        schema: {
          tags,
          summary: "Finish setup with a code from the app; returns 10 recovery codes (shown once)",
          body: twoStepBodySchema,
          response: { 200: recoveryCodesResponseSchema },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req, setup);
        await limitAttempts(ctx, req, "two-step-enable", auth.user.id);
        if (auth.user.twoStepEnabledAt) throw new AppError(ErrorCode.CONFLICT);
        if (!auth.user.twoStepPendingSecretEnc) throw new AppError(ErrorCode.BAD_REQUEST);
        const secret = ctx.box.open(auth.user.twoStepPendingSecretEnc);
        const step = verifyTotp(secret, req.body.code);
        if (step === null) throw new AppError(ErrorCode.TWO_STEP_INVALID);
        const codes = generateRecoveryCodes();
        const token = await db.withUser(auth.user.id, async (tx) => {
          await tx.user.update({
            where: { id: auth.user.id },
            data: {
              twoStepSecretEnc: auth.user.twoStepPendingSecretEnc,
              twoStepPendingSecretEnc: null,
              twoStepEnabledAt: new Date(),
              twoStepLastStep: step,
            },
          });
          await tx.recoveryCode.deleteMany({ where: { userId: auth.user.id } });
          await tx.recoveryCode.createMany({
            data: codes.map((c) => ({ userId: auth.user.id, codeHash: hashRecoveryCode(c) })),
          });
          await emitEvent(tx, {
            type: "mfa.enabled",
            userId: auth.user.id,
            payload: { userId: auth.user.id },
            actor: actorOf(auth),
            ip: req.ip,
          });
          return rotateSession(tx, auth.session.id, { twoStepVerifiedAt: new Date() });
        });
        setSessionCookie(ctx, reply, token);
        return { recoveryCodes: codes };
      },
    );

    app.post(
      "/account/two-step/disable",
      {
        schema: {
          tags,
          summary: "Turn off two-step login (needs password or a code)",
          body: passwordOrCodeSchema,
          response: { 200: ok },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req, setup);
        await limitAttempts(ctx, req, "two-step-disable", auth.user.id);
        if (!auth.user.twoStepEnabledAt) return { ok: true as const };
        if (twoStepIsRequired(auth)) throw new AppError(ErrorCode.FORBIDDEN);
        const token = await db.withUser(auth.user.id, async (tx) => {
          const user = await tx.user.findUniqueOrThrow({ where: { id: auth.user.id } });
          const confirmed = req.body.code
            ? await verifySecondFactor(ctx, tx, user, req.body.code)
            : !!user.passwordHash && (await verifyPassword(user.passwordHash, req.body.password!));
          if (!confirmed) return null;
          await tx.user.update({
            where: { id: user.id },
            data: {
              twoStepSecretEnc: null,
              twoStepPendingSecretEnc: null,
              twoStepEnabledAt: null,
              twoStepLastStep: null,
            },
          });
          await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
          await emitEvent(tx, {
            type: "mfa.disabled",
            userId: user.id,
            payload: { userId: user.id },
            actor: actorOf(auth),
            ip: req.ip,
          });
          return rotateSession(tx, auth.session.id, { twoStepVerifiedAt: null });
        });
        if (!token)
          throw new AppError(
            req.body.code ? ErrorCode.TWO_STEP_INVALID : ErrorCode.INVALID_CREDENTIALS,
          );
        setSessionCookie(ctx, reply, token);
        return { ok: true as const };
      },
    );

    app.post(
      "/account/two-step/recovery-codes",
      {
        schema: {
          tags,
          summary: "Replace my recovery codes (old ones stop working)",
          body: twoStepBodySchema,
          response: { 200: recoveryCodesResponseSchema },
        },
      },
      async (req) => {
        const auth = requireUser(req, setup);
        await limitAttempts(ctx, req, "recovery-codes", auth.user.id);
        const codes = generateRecoveryCodes();
        const done = await db.withUser(auth.user.id, async (tx) => {
          const user = await tx.user.findUniqueOrThrow({ where: { id: auth.user.id } });
          if (!(await verifySecondFactor(ctx, tx, user, req.body.code))) return false;
          await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
          await tx.recoveryCode.createMany({
            data: codes.map((c) => ({ userId: user.id, codeHash: hashRecoveryCode(c) })),
          });
          return true;
        });
        if (!done) throw new AppError(ErrorCode.TWO_STEP_INVALID);
        return { recoveryCodes: codes };
      },
    );

    // ---------- company switcher ----------
    app.post(
      "/account/active-organization",
      {
        schema: {
          tags,
          summary: "Switch to another of my companies",
          body: z.object({ organizationId: z.uuid() }),
          response: { 200: loginResultSchema },
        },
      },
      async (req, reply) => {
        const auth = requireUser(req, setup);
        const target = auth.memberships.find((m) => m.organization.id === req.body.organizationId);
        if (!target) throw new AppError(ErrorCode.NOT_FOUND);
        if (target.organization.status !== "ACTIVE")
          throw new AppError(ErrorCode.ORGANIZATION_SUSPENDED);
        if (target.membership.status !== "ACTIVE") throw new AppError(ErrorCode.FORBIDDEN);
        const token = await db.withUser(auth.user.id, (tx) =>
          rotateSession(tx, auth.session.id, { activeOrganizationId: target.organization.id }),
        );
        setSessionCookie(ctx, reply, token);
        return { status: "SIGNED_IN" as const };
      },
    );
  };
