import { resolveTxt } from "node:dns/promises";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, hubSettings, secretHint } from "@eigen/db";
import {
  AppError,
  connectionBodySchema,
  connectionSchema,
  connectionUpdateSchema,
  domainCheckBodySchema,
  domainCheckSchema,
  ErrorCode,
  idParamsSchema,
  messagingSettingsSchema,
  okSchema,
  splitConnectionValues,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import { connectionView } from "./common.ts";

const tags = ["channels"];

async function txt(name: string): Promise<string[]> {
  try {
    return (await resolveTxt(name)).map((parts) => parts.join(""));
  } catch {
    return [];
  }
}

/**
 * The company's own provider connections (WhatsApp number, SMS sender, email sender) and the
 * messaging settings. Secrets are encrypted with the company's data key on arrival; only the
 * last 4 characters are ever returned.
 */
export const channelRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    const fakeAllowed = env.NODE_ENV !== "production";

    app.get(
      "/channels",
      {
        schema: {
          tags,
          summary: "Connected channels",
          response: { 200: z.array(connectionSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        const rows = await db.withMember(m, (tx) =>
          tx.channelConnection.findMany({
            where: { status: { not: "DISCONNECTED" } },
            orderBy: { createdAt: "asc" },
          }),
        );
        return rows.map((c) => connectionView(ctx, c));
      },
    );

    app.post(
      "/channels",
      {
        schema: {
          tags,
          summary: "Connect a channel",
          body: connectionBodySchema,
          response: { 200: connectionSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        const b = req.body;
        if (b.provider === "FAKE" && !fakeAllowed) throw new AppError(ErrorCode.FEATURE_DISABLED);
        const split = splitConnectionValues(b.channel, b.provider, b.values, {
          requireSecrets: true,
        });
        if (!split.ok) throw new AppError(ErrorCode.VALIDATION_FAILED, { details: split.problems });
        return db.withMember(m, async (tx) => {
          const existing = await tx.channelConnection.findFirst({
            where: { channel: b.channel, status: { not: "DISCONNECTED" } },
          });
          // Connecting the company's own email replaces Eigen Estate's shared sender (ADR 0074).
          if (existing?.provider === "EIGEN" && b.provider !== "EIGEN") {
            await tx.channelConnection.update({
              where: { id: existing.id },
              data: { status: "DISCONNECTED" },
            });
            await emitEvent(tx, {
              type: "connection.disconnected",
              organizationId: m.orgId,
              payload: { connectionId: existing.id },
              actor: actorOf(m.auth),
              entity: { type: "channel_connection", id: existing.id },
            });
          } else if (existing) throw new AppError(ErrorCode.CONNECTION_EXISTS);
          const encryptedSecrets: Record<string, string> = {};
          const secretHints: Record<string, string> = {};
          for (const [name, value] of Object.entries(split.secrets)) {
            encryptedSecrets[name] = await ctx.encryption.encrypt(tx, m.orgId, value);
            secretHints[name] = secretHint(value);
          }
          const c = await tx.channelConnection.create({
            data: {
              organizationId: m.orgId,
              channel: b.channel,
              provider: b.provider,
              name: b.name,
              settings: split.settings,
              encryptedSecrets,
              secretHints,
              createdByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "connection.created",
            organizationId: m.orgId,
            payload: { connectionId: c.id, channel: c.channel },
            actor: actorOf(m.auth),
            // Settings are ids and names only; secrets never reach the audit log.
            metadata: { provider: c.provider },
          });
          return connectionView(ctx, c);
        });
      },
    );

    app.put(
      "/channels/:id",
      {
        schema: {
          tags,
          summary: "Change a connection (empty secrets keep their value), pause or resume it",
          params: idParamsSchema,
          body: connectionUpdateSchema,
          response: { 200: connectionSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        return db.withMember(m, async (tx) => {
          const c = found(await tx.channelConnection.findUnique({ where: { id: req.params.id } }));
          if (c.status === "DISCONNECTED") throw new AppError(ErrorCode.NOT_FOUND);
          const data: Parameters<typeof tx.channelConnection.update>[0]["data"] = {};
          if (req.body.name) data.name = req.body.name;
          if (req.body.status) {
            data.status = req.body.status;
            if (req.body.status === "ACTIVE") {
              data.circuitState = "CLOSED";
              data.consecutiveFailures = 0;
              data.pausedUntil = null;
            }
          }
          if (req.body.values) {
            const merged = {
              ...((c.settings ?? {}) as Record<string, unknown>),
              ...req.body.values,
            };
            const split = splitConnectionValues(c.channel as "EMAIL", c.provider, merged, {
              requireSecrets: false,
            });
            if (!split.ok)
              throw new AppError(ErrorCode.VALIDATION_FAILED, { details: split.problems });
            const secrets = { ...((c.encryptedSecrets ?? {}) as Record<string, string>) };
            const hints = { ...((c.secretHints ?? {}) as Record<string, string>) };
            for (const [name, value] of Object.entries(split.secrets)) {
              secrets[name] = await ctx.encryption.encrypt(tx, m.orgId, value);
              hints[name] = secretHint(value);
            }
            data.settings = split.settings;
            data.encryptedSecrets = secrets;
            data.secretHints = hints;
          }
          const updated = await tx.channelConnection.update({ where: { id: c.id }, data });
          await emitEvent(tx, {
            type: "connection.updated",
            organizationId: m.orgId,
            payload: { connectionId: c.id },
            actor: actorOf(m.auth),
          });
          return connectionView(ctx, updated);
        });
      },
    );

    app.delete(
      "/channels/:id",
      {
        schema: {
          tags,
          summary: "Disconnect (secrets are deleted)",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        await db.withMember(m, async (tx) => {
          const c = found(await tx.channelConnection.findUnique({ where: { id: req.params.id } }));
          await tx.channelConnection.update({
            where: { id: c.id },
            data: { status: "DISCONNECTED", encryptedSecrets: {}, secretHints: {} },
          });
          await emitEvent(tx, {
            type: "connection.disconnected",
            organizationId: m.orgId,
            payload: { connectionId: c.id },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/channels/domain-check",
      {
        schema: {
          tags,
          summary: "Check a sending domain's SPF, DKIM and DMARC records",
          body: domainCheckBodySchema,
          response: { 200: domainCheckSchema },
        },
      },
      async (req) => {
        requireMember(req, "channels.manage");
        const domain = req.body.domain
          .toLowerCase()
          .replace(/^https?:\/\//, "")
          .replace(/\/.*$/, "");
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain))
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        const [root, dmarc] = await Promise.all([txt(domain), txt(`_dmarc.${domain}`)]);
        const spf = root.find((r) => r.toLowerCase().startsWith("v=spf1")) ?? null;
        const dmarcRecord = dmarc.find((r) => r.toLowerCase().startsWith("v=dmarc1")) ?? null;
        // DKIM selectors are chosen by the provider; the common ones are tried.
        let selector: string | null = null;
        for (const s of [
          "default",
          "google",
          "selector1",
          "selector2",
          "k1",
          "mail",
          "amazonses",
          "s1",
        ]) {
          if ((await txt(`${s}._domainkey.${domain}`)).some((r) => r.includes("p="))) {
            selector = s;
            break;
          }
        }
        return {
          domain,
          spf: { found: !!spf, record: spf },
          dmarc: { found: !!dmarcRecord, record: dmarcRecord },
          dkim: { found: !!selector, selector },
        };
      },
    );

    app.get(
      "/messaging/settings",
      {
        schema: { tags, summary: "Messaging settings", response: { 200: messagingSettingsSchema } },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        const s = await db.withMember(m, (tx) => hubSettings(tx));
        return {
          allowUrgentInQuietHours: s.allowUrgentInQuietHours,
          retentionDays: s.retentionDays,
          fallbackEnabled: s.fallbackEnabled,
        };
      },
    );

    app.put(
      "/messaging/settings",
      {
        schema: {
          tags,
          summary: "Change messaging settings",
          body: messagingSettingsSchema,
          response: { 200: messagingSettingsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        await db.withMember(m, async (tx) => {
          await tx.messagingSettings.upsert({
            where: { organizationId: m.orgId },
            create: { organizationId: m.orgId, ...req.body },
            update: req.body,
          });
          await emitEvent(tx, {
            type: "messaging_settings.updated",
            organizationId: m.orgId,
            payload: {},
            actor: actorOf(m.auth),
            metadata: { ...req.body },
          });
        });
        return req.body;
      },
    );
  };
