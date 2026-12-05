import { createHash } from "node:crypto";
import { emitEvent } from "@eigen/db";
import { AppError, ErrorCode, normalizePhone } from "@eigen/shared";
import { verifyPlivoSignature } from "@eigen/shared/node";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppContext } from "../../lib/context.ts";

const tags = ["public"];
const webhookRateLimit = { rateLimit: { max: 1200, timeWindow: 60_000 } };
const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const out = z.object({ ok: z.literal(true), duplicate: z.boolean(), ignored: z.boolean() });

/**
 * Voice webhooks (Prompt 6). LiveKit (room and participant events) and Plivo V3 (call status
 * and cost). Signatures are checked over the exact bytes, the raw body is stored once per
 * source (a replay is ignored) and announced as call.webhook_received; the worker processes
 * it. Events for calls we do not know are acknowledged and dropped (logged without content).
 */
export const voiceWebhookRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    app.removeContentTypeParser(["application/json"]);
    app.addContentTypeParser(
      ["application/json", "application/webhook+json", "application/x-www-form-urlencoded"],
      { parseAs: "buffer" },
      (_req, body, done) => done(null, body),
    );

    async function store(
      source: "LIVEKIT" | "PLIVO",
      orgId: string,
      callId: string | null,
      raw: Buffer,
      payload: Record<string, unknown>,
    ) {
      const bodyHash = createHash("sha256").update(raw).digest("hex");
      return db.withContext({ actor: "system", orgId }, async (tx) => {
        const created = await tx.callWebhookEvent.createMany({
          data: [{ organizationId: orgId, source, callId, bodyHash, payload: payload as object }],
          skipDuplicates: true,
        });
        if (!created.count) return true;
        const row = await tx.callWebhookEvent.findUniqueOrThrow({
          where: { source_bodyHash: { source, bodyHash } },
        });
        await emitEvent(tx, {
          type: "call.webhook_received",
          organizationId: orgId,
          payload: { webhookId: row.id, source },
          actor: { type: "SYSTEM", label: `${source.toLowerCase()} webhook` },
        });
        return false;
      });
    }

    app.post(
      "/public/voice/webhooks/livekit",
      {
        config: webhookRateLimit,
        schema: {
          tags,
          summary: "LiveKit webhook (signed JWT in Authorization)",
          response: { 200: out },
        },
      },
      async (req) => {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const event = await ctx.voiceRooms.verifyWebhook(
          raw.toString("utf8"),
          header(req.headers.authorization),
        );
        if (!event) {
          req.log.warn("livekit webhook signature rejected");
          throw new AppError(ErrorCode.WEBHOOK_SIGNATURE_INVALID);
        }
        const rows = event.room
          ? await db.prisma.$queryRaw<{ organization_id: string; call_id: string }[]>`
              SELECT organization_id, call_id FROM voice_call_lookup(NULL, ${event.room})`
          : [];
        const hit = rows[0];
        if (!hit) return { ok: true as const, duplicate: false, ignored: true };
        const duplicate = await store("LIVEKIT", hit.organization_id, hit.call_id, raw, {
          ...event,
        });
        return { ok: true as const, duplicate, ignored: false };
      },
    );

    app.post(
      "/public/voice/webhooks/plivo",
      {
        config: webhookRateLimit,
        schema: {
          tags,
          summary: "Plivo voice webhook (call status, duration and cost), V3 signature",
          response: { 200: out },
        },
      },
      async (req) => {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const isForm = (req.headers["content-type"] ?? "").includes("x-www-form-urlencoded");
        let payload: Record<string, string>;
        try {
          payload = isForm
            ? Object.fromEntries(new URLSearchParams(raw.toString("utf8")))
            : (JSON.parse(raw.toString("utf8") || "{}") as Record<string, string>);
        } catch {
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        }
        // Which of our numbers: To for incoming calls, From for outgoing ones.
        let number: { organization_id: string; phone_number_id: string } | undefined;
        for (const candidate of [payload.To, payload.From]) {
          const e164 = candidate
            ? normalizePhone(candidate.startsWith("+") ? candidate : `+${candidate}`)
            : null;
          if (!e164) continue;
          const rows = await db.prisma.$queryRaw<
            { organization_id: string; phone_number_id: string }[]
          >`SELECT organization_id, phone_number_id FROM voice_number_lookup(${e164})`;
          number = rows[0];
          if (number) break;
        }
        if (!number) {
          req.log.warn("plivo voice webhook for an unknown number ignored");
          return { ok: true as const, duplicate: false, ignored: true };
        }
        const orgId = number.organization_id;
        const found = await db.withContext({ actor: "system", orgId }, async (tx) => {
          const n = await tx.phoneNumber.findUniqueOrThrow({
            where: { id: number.phone_number_id },
          });
          let token = env.PLIVO_AUTH_TOKEN;
          if (n.provider === "PLIVO_COMPANY" && n.connectionId) {
            const c = await tx.channelConnection.findUnique({ where: { id: n.connectionId } });
            const sealed = ((c?.encryptedSecrets ?? {}) as Record<string, string>).authToken;
            token = sealed ? await ctx.encryption.decrypt(tx, orgId, sealed) : "";
          }
          const valid =
            !!token &&
            verifyPlivoSignature(
              `${env.API_PUBLIC_URL}${req.url}`,
              payload,
              header(req.headers["x-plivo-signature-v3-nonce"]),
              token,
              header(req.headers["x-plivo-signature-v3"]),
            );
          if (!valid) return null;
          // The call: by Plivo's call id, else the latest call on this number (3 hours).
          const byId = payload.CallUUID
            ? await tx.call.findFirst({ where: { providerCallId: payload.CallUUID } })
            : null;
          const call =
            byId ??
            (await tx.call.findFirst({
              where: {
                phoneNumberId: n.id,
                createdAt: { gte: new Date(Date.now() - 3 * 3_600_000) },
              },
              orderBy: { createdAt: "desc" },
            }));
          return { callId: call?.id ?? null };
        });
        if (!found) {
          req.log.warn("plivo voice webhook signature rejected");
          throw new AppError(ErrorCode.WEBHOOK_SIGNATURE_INVALID);
        }
        const duplicate = await store("PLIVO", orgId, found.callId, raw, payload);
        return { ok: true as const, duplicate, ignored: false };
      },
    );
  };
