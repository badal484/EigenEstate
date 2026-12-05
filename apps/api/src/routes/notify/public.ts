import { createHash } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, recordConsent, type TenantTx } from "@eigen/db";
import type { ChannelConnection } from "@prisma/client";
import { AppError, ErrorCode } from "@eigen/shared";
import {
  connectionWebhookKey,
  EIGEN_SIGNATURE_HEADER,
  hmacHex,
  readSignedToken,
  safeEqual,
  type UnsubscribeToken,
  verifyMetaSignature,
  verifyPlivoSignature,
} from "@eigen/shared/node";
import type { AppContext } from "../../lib/context.ts";
import { maskAddress } from "./common.ts";

const tags = ["public"];
const KIND_CHANNEL = { whatsapp: "WHATSAPP", sms: "SMS", email: "EMAIL" } as const;
const webhookParams = z.object({
  kind: z.enum(["whatsapp", "sms", "email"]),
  connectionId: z.uuid(),
});
/** Providers send bursts (one call per status); allow more than the default per-IP limit. */
const webhookRateLimit = { rateLimit: { max: 1200, timeWindow: 60_000 } };

const header = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Calls from outside without a login: provider webhooks and the email unsubscribe link.
 *
 * Webhooks: the company is found from the connection id in the URL (a narrow lookup that
 * returns ids only), the signature is checked against that connection's own secret, and the
 * raw call is stored once (a replay with the same body is ignored) and announced as
 * webhook.received; the worker does the processing. Nothing about the body is logged.
 */
export const publicNotifyRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;

    // Signatures are computed over the exact bytes received, so this scope keeps the raw body.
    app.removeContentTypeParser(["application/json"]);
    app.addContentTypeParser(
      ["application/json", "application/x-www-form-urlencoded"],
      { parseAs: "buffer" },
      (_req, body, done) => done(null, body),
    );

    async function lookup(connectionId: string, kind: keyof typeof KIND_CHANNEL) {
      const rows = await db.prisma.$queryRaw<
        { organization_id: string; channel: string; status: string }[]
      >`SELECT organization_id, channel::text AS channel, status::text AS status
          FROM notify_connection_lookup(${connectionId}::uuid)`;
      const row = rows[0];
      if (!row || row.channel !== KIND_CHANNEL[kind] || row.status === "DISCONNECTED") {
        throw new AppError(ErrorCode.NOT_FOUND);
      }
      return row.organization_id;
    }

    async function secret(tx: TenantTx, c: ChannelConnection, name: string): Promise<string> {
      const sealed = ((c.encryptedSecrets ?? {}) as Record<string, string>)[name];
      if (!sealed) throw new AppError(ErrorCode.WEBHOOK_SIGNATURE_INVALID);
      return ctx.encryption.decrypt(tx, c.organizationId, sealed);
    }

    app.get(
      "/public/webhooks/:kind/:connectionId",
      {
        config: webhookRateLimit,
        schema: {
          tags,
          summary:
            "WhatsApp webhook verification (Meta sends hub.challenge once when you save the URL)",
          params: webhookParams,
          querystring: z.object({
            "hub.mode": z.string().optional(),
            "hub.verify_token": z.string().optional(),
            "hub.challenge": z.string().max(200).optional(),
          }),
        },
      },
      async (req, reply) => {
        const { kind, connectionId } = req.params;
        if (kind !== "whatsapp") throw new AppError(ErrorCode.NOT_FOUND);
        const orgId = await lookup(connectionId, kind);
        const q = req.query;
        const ok = await db.withContext({ actor: "system", orgId }, async (tx) => {
          const c = await tx.channelConnection.findUniqueOrThrow({ where: { id: connectionId } });
          const expected =
            c.provider === "FAKE"
              ? connectionWebhookKey(env.MASTER_ENCRYPTION_KEY, c.id)
              : await secret(tx, c, "verifyToken");
          return (
            q["hub.mode"] === "subscribe" &&
            !!q["hub.verify_token"] &&
            safeEqual(expected, q["hub.verify_token"])
          );
        });
        if (!ok) throw new AppError(ErrorCode.WEBHOOK_SIGNATURE_INVALID);
        return reply.type("text/plain").send(q["hub.challenge"] ?? "");
      },
    );

    app.post(
      "/public/webhooks/:kind/:connectionId",
      {
        config: webhookRateLimit,
        schema: {
          tags,
          summary: "Provider webhook (statuses, incoming messages, bounces)",
          params: webhookParams,
        },
      },
      async (req) => {
        const { kind, connectionId } = req.params;
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const isForm = (req.headers["content-type"] ?? "").includes(
          "application/x-www-form-urlencoded",
        );
        let payload: Record<string, unknown>;
        try {
          payload = isForm
            ? Object.fromEntries(new URLSearchParams(raw.toString("utf8")))
            : (JSON.parse(raw.toString("utf8") || "{}") as Record<string, unknown>);
        } catch {
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        }
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        }
        const orgId = await lookup(connectionId, kind);
        const bodyHash = createHash("sha256").update(raw).digest("hex");

        const stored = await db.withContext({ actor: "system", orgId }, async (tx) => {
          const c = await tx.channelConnection.findUniqueOrThrow({ where: { id: connectionId } });
          const derived = connectionWebhookKey(env.MASTER_ENCRYPTION_KEY, c.id);
          let valid: boolean;
          if (c.channel === "WHATSAPP") {
            const key = c.provider === "META" ? await secret(tx, c, "appSecret") : derived;
            valid = verifyMetaSignature(raw, key, header(req.headers["x-hub-signature-256"]));
          } else if (c.channel === "SMS" && c.provider === "PLIVO") {
            valid = verifyPlivoSignature(
              `${env.API_PUBLIC_URL}${req.url}`,
              payload as Record<string, string>,
              header(req.headers["x-plivo-signature-v3-nonce"]),
              await secret(tx, c, "authToken"),
              header(req.headers["x-plivo-signature-v3"]),
            );
          } else {
            const sig = header(req.headers[EIGEN_SIGNATURE_HEADER]);
            valid = !!sig && safeEqual(hmacHex(raw, derived), sig);
          }
          if (!valid) return "invalid" as const;

          const created = await tx.webhookEvent.createMany({
            data: [
              {
                organizationId: orgId,
                connectionId: c.id,
                provider: c.provider,
                bodyHash,
                payload: payload as object,
              },
            ],
            skipDuplicates: true,
          });
          if (!created.count) return "duplicate" as const;
          const event = await tx.webhookEvent.findUniqueOrThrow({
            where: { connectionId_bodyHash: { connectionId: c.id, bodyHash } },
          });
          await emitEvent(tx, {
            type: "webhook.received",
            organizationId: orgId,
            payload: { webhookEventId: event.id },
            actor: { type: "SYSTEM", label: `${kind} webhook` },
          });
          return "stored" as const;
        });
        if (stored === "invalid") {
          req.log.warn({ connectionId, kind }, "webhook signature rejected");
          throw new AppError(ErrorCode.WEBHOOK_SIGNATURE_INVALID);
        }
        return { ok: true as const, duplicate: stored === "duplicate" };
      },
    );

    // ------------------------------------------------------------------ unsubscribe

    const tokenQuery = z.object({ t: z.string().min(10).max(500) });
    const unsubscribeInfo = z.object({
      companyName: z.string(),
      email: z.string().nullable(),
      unsubscribed: z.boolean(),
    });

    function readToken(t: string): UnsubscribeToken {
      const token = readSignedToken<UnsubscribeToken>(t, ctx.unsubscribeKey);
      const isId = (v: unknown) => z.uuid().safeParse(v).success;
      if (!token || token.ch !== "EMAIL" || !isId(token.o) || !isId(token.c)) {
        throw new AppError(ErrorCode.LINK_INVALID);
      }
      return token;
    }

    async function state(tx: TenantTx, token: UnsubscribeToken) {
      const contact = await tx.contact.findUnique({
        where: { id: token.c },
        include: { emails: { orderBy: { createdAt: "asc" }, take: 1 } },
      });
      const org = await tx.organization.findUnique({
        where: { id: token.o },
        select: { name: true },
      });
      if (!contact || !org) throw new AppError(ErrorCode.LINK_INVALID);
      const latest = await tx.consentRecord.findFirst({
        where: { contactId: contact.id, channel: "EMAIL", purpose: "MARKETING" },
        orderBy: [{ recordedAt: "desc" }, { createdAt: "desc" }],
      });
      return {
        companyName: org.name,
        email: maskAddress(contact.emails[0]?.email),
        unsubscribed: latest?.status === "WITHDRAWN",
      };
    }

    app.get(
      "/public/unsubscribe",
      {
        schema: {
          tags,
          summary: "What an unsubscribe link is for (shown before confirming)",
          querystring: tokenQuery,
          response: { 200: unsubscribeInfo },
        },
      },
      async (req) => {
        const token = readToken(req.query.t);
        return db.withContext({ actor: "system", orgId: token.o }, (tx) => state(tx, token));
      },
    );

    app.post(
      "/public/unsubscribe",
      {
        schema: {
          tags,
          summary: "Stop marketing email (also the one-click List-Unsubscribe-Post target)",
          querystring: tokenQuery,
          response: { 200: unsubscribeInfo },
        },
      },
      async (req) => {
        const token = readToken(req.query.t);
        return db.withContext({ actor: "system", orgId: token.o }, async (tx) => {
          const now = await state(tx, token);
          if (now.unsubscribed) return now;
          await recordConsent(
            tx,
            token.o,
            {
              contactId: token.c,
              channel: "EMAIL",
              purpose: "MARKETING",
              status: "WITHDRAWN",
              source: "unsubscribe link",
              evidence: "The customer used the unsubscribe link in a marketing email.",
            },
            { type: "SYSTEM", label: "unsubscribe link" },
          );
          return { ...now, unsubscribed: true };
        });
      },
    );
  };
