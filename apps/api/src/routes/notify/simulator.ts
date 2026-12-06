import { createHash, randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  approveStarterTemplatesForLocalUse,
  companyNow,
  emitEvent,
  endCall,
  hubSettings,
  installStarterTemplates,
  type TenantTx,
} from "@eigen/db";
import type { ChannelConnection } from "@prisma/client";
import {
  AppError,
  ErrorCode,
  idParamsSchema,
  normalizePhone,
  okSchema,
  simulatorCallResultBodySchema,
  simulatorCallSchema,
  simulatorClockBodySchema,
  simulatorInboundBodySchema,
  simulatorStateSchema,
  simulatorStatusBodySchema,
  type SimulatorState,
} from "@eigen/shared";
import { actorOf, requireMember, type MemberAuth } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";

const tags = ["simulator"];

const FAKE_DEFAULTS = {
  WHATSAPP: { name: "WhatsApp (simulated)", values: { displayPhone: "+91 90000 00000" } },
  SMS: {
    name: "SMS (simulated)",
    values: { dltEntityId: "1101000000000000000", defaultHeader: "EIGENX" },
  },
  EMAIL: {
    name: "Email (simulated)",
    values: { fromEmail: "no-reply@example.com", fromName: "Eigen Estate (local)" },
  },
} as const;

/**
 * Development only (never registered in production): pretend to be a customer and the
 * providers. Simulated calls are stored exactly like real provider webhooks (Meta and Plivo
 * formats) and go through the same worker processing.
 */
export const simulatorRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    if (env.NODE_ENV === "production") return;

    async function fake(tx: TenantTx, channel: "WHATSAPP" | "SMS" | "EMAIL") {
      const c = await tx.channelConnection.findFirst({
        where: { channel, provider: "FAKE", status: { not: "DISCONNECTED" } },
      });
      if (!c) throw new AppError(ErrorCode.NOT_FOUND, { details: { channel } });
      return c;
    }

    async function store(
      tx: TenantTx,
      m: MemberAuth,
      c: ChannelConnection,
      payload: Record<string, unknown>,
    ) {
      const bodyHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      const event = await tx.webhookEvent.create({
        data: {
          organizationId: m.orgId,
          connectionId: c.id,
          provider: c.provider,
          bodyHash,
          payload: payload as object,
        },
      });
      await emitEvent(tx, {
        type: "webhook.received",
        organizationId: m.orgId,
        payload: { webhookEventId: event.id },
        actor: actorOf(m.auth),
      });
    }

    async function state(tx: TenantTx): Promise<SimulatorState> {
      const settings = await hubSettings(tx);
      const sent = await tx.fakeProviderMessage.findMany({
        orderBy: { createdAt: "desc" },
        take: 40,
      });
      const messageIds = sent
        .map((s) => (s.payload as { messageId?: string }).messageId)
        .filter((x): x is string => !!x);
      const statuses = new Map(
        (
          await tx.message.findMany({
            where: { id: { in: messageIds } },
            select: { id: true, status: true },
          })
        ).map((r) => [r.id, r.status]),
      );
      const connections = await tx.channelConnection.findMany({
        where: { status: { not: "DISCONNECTED" } },
        orderBy: { createdAt: "asc" },
      });
      return {
        clockOffsetMinutes: settings.devClockOffsetMinutes,
        companyNow: companyNow(settings).toISOString(),
        outbound: sent.map((s) => {
          const p = s.payload as { text?: string | null; messageId?: string };
          return {
            id: s.id,
            channel: s.channel,
            to: s.toAddress,
            text: p.text ?? null,
            status: (p.messageId && statuses.get(p.messageId)) || "SENT",
            messageId: p.messageId ?? null,
            createdAt: s.createdAt.toISOString(),
          };
        }),
        connections: connections.map((c) => ({
          id: c.id,
          channel: c.channel as SimulatorState["connections"][number]["channel"],
          provider: c.provider,
        })),
      };
    }

    app.get(
      "/simulator/state",
      {
        schema: {
          tags,
          summary: "What the fake providers sent, and the simulated clock",
          response: { 200: simulatorStateSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        return db.withMember(m, state);
      },
    );

    app.get(
      "/simulator/calls",
      {
        schema: {
          tags,
          summary: "Recent outbound AI calls (the simulated phone network reports how they end)",
          response: { 200: z.array(simulatorCallSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        return db.withMember(m, async (tx) => {
          const calls = await tx.call.findMany({
            where: { direction: "OUTBOUND", mode: "PHONE", testMode: false },
            orderBy: { createdAt: "desc" },
            take: 20,
          });
          const ids = calls.map((c) => c.contactId).filter((x): x is string => Boolean(x));
          const people = await tx.contact.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true },
          });
          const names = new Map(people.map((p) => [p.id, p.name]));
          return calls.map((c) => ({
            id: c.id,
            to: c.toNumber ?? "",
            contactName: (c.contactId && names.get(c.contactId)) || null,
            status: c.status,
            failureReason: c.failureReason,
            dialled: Boolean(c.providerCallId) && !c.endedAt,
            createdAt: c.createdAt.toISOString(),
          }));
        });
      },
    );

    app.post(
      "/simulator/calls/:id/end",
      {
        schema: {
          tags,
          summary:
            "The simulated phone network ends a dialled call: answered, no answer, busy or voicemail",
          params: idParamsSchema,
          body: simulatorCallResultBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        return db.withMember(m, async (tx) => {
          const call = found(await tx.call.findUnique({ where: { id: req.params.id } }));
          if (call.direction !== "OUTBOUND" || call.endedAt || !call.providerCallId) {
            throw new AppError(ErrorCode.CONFLICT);
          }
          const actor = actorOf(m.auth);
          // The company clock (moved forward by the simulator), so retries follow it.
          const now = companyNow(await hubSettings(tx));
          switch (req.body.result) {
            case "ANSWERED":
              await tx.call.update({
                where: { id: call.id },
                data: { status: "IN_PROGRESS", answeredAt: new Date(now.getTime() - 60_000) },
              });
              await endCall(tx, call.id, "COMPLETED", { at: now, actor });
              break;
            case "NO_ANSWER":
              await tx.call.update({ where: { id: call.id }, data: { startedAt: now } });
              await endCall(tx, call.id, "NO_ANSWER", { at: now, actor });
              break;
            case "BUSY":
              await tx.call.update({ where: { id: call.id }, data: { startedAt: now } });
              await endCall(tx, call.id, "BUSY", { at: now, actor });
              break;
            case "VOICEMAIL":
              // An answering machine: the call is dropped without a message (ADR 0042).
              await tx.call.update({ where: { id: call.id }, data: { startedAt: now } });
              await endCall(tx, call.id, "NO_ANSWER", {
                at: now,
                actor,
                failureReason: "VOICEMAIL",
              });
              break;
          }
          return { ok: true as const };
        });
      },
    );

    app.post(
      "/simulator/connect",
      {
        schema: {
          tags,
          summary: "Connect fake WhatsApp, SMS and email and approve the starter templates locally",
          response: { 200: simulatorStateSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        return db.withMember(m, async (tx) => {
          for (const channel of ["WHATSAPP", "SMS", "EMAIL"] as const) {
            const existing = await tx.channelConnection.findFirst({
              where: { channel, status: { not: "DISCONNECTED" } },
            });
            if (existing) continue;
            const c = await tx.channelConnection.create({
              data: {
                organizationId: m.orgId,
                channel,
                provider: "FAKE",
                name: FAKE_DEFAULTS[channel].name,
                settings: { ...FAKE_DEFAULTS[channel].values },
                createdByUserId: m.userId,
              },
            });
            await emitEvent(tx, {
              type: "connection.created",
              organizationId: m.orgId,
              payload: { connectionId: c.id, channel },
              actor: actorOf(m.auth),
              metadata: { provider: "FAKE" },
            });
          }
          // The worker installs the starter templates when a company is created; a brand-new
          // company may not have them yet, so install them here too (skipped if present).
          await installStarterTemplates(tx, m.orgId, { approveForLocalUse: true });
          await approveStarterTemplatesForLocalUse(tx);
          return state(tx);
        });
      },
    );

    app.post(
      "/simulator/inbound",
      {
        schema: {
          tags,
          summary: "A customer sends a WhatsApp or SMS",
          body: simulatorInboundBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        const b = req.body;
        const from = normalizePhone(b.from);
        if (!from)
          throw new AppError(ErrorCode.VALIDATION_FAILED, { details: { from: "INVALID_PHONE" } });
        if (!b.text && !b.media)
          throw new AppError(ErrorCode.VALIDATION_FAILED, { details: { text: "REQUIRED" } });
        await db.withMember(m, async (tx) => {
          const c = await fake(tx, b.channel);
          const at = companyNow(await hubSettings(tx));
          const ts = String(Math.floor(at.getTime() / 1000));
          const id = randomUUID();
          if (b.channel === "WHATSAPP") {
            const digits = from.replace(/^\+/, "");
            const message: Record<string, unknown> = {
              from: digits,
              id: `wamid.sim-${id}`,
              timestamp: ts,
            };
            if (b.media) {
              message.type = b.media;
              message[b.media] = {
                id: `sim-media-${id}`,
                mime_type: b.media === "image" ? "image/jpeg" : "application/pdf",
                caption: b.text ?? "",
              };
            } else {
              message.type = "text";
              message.text = { body: b.text };
            }
            await store(tx, m, c, {
              object: "whatsapp_business_account",
              entry: [
                {
                  id: "simulated",
                  changes: [
                    {
                      field: "messages",
                      value: {
                        messaging_product: "whatsapp",
                        contacts: [{ wa_id: digits, profile: { name: b.name ?? "" } }],
                        messages: [message],
                      },
                    },
                  ],
                },
              ],
            });
          } else {
            await store(tx, m, c, {
              From: from.replace(/^\+/, ""),
              To: "EIGENX",
              Text: b.text ?? "",
              MessageUUID: `sim-${id}`,
              Type: "sms",
            });
          }
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/simulator/status",
      {
        schema: {
          tags,
          summary: "The provider reports delivered, read or failed",
          body: simulatorStatusBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        const b = req.body;
        await db.withMember(m, async (tx) => {
          const message = found(await tx.message.findUnique({ where: { id: b.messageId } }));
          if (!message.providerMessageId || !message.connectionId)
            throw new AppError(ErrorCode.CONFLICT);
          const c = found(
            await tx.channelConnection.findUnique({ where: { id: message.connectionId } }),
          );
          if (c.provider !== "FAKE") throw new AppError(ErrorCode.CONFLICT);
          const ts = String(Math.floor(companyNow(await hubSettings(tx)).getTime() / 1000));
          if (c.channel === "WHATSAPP") {
            await store(tx, m, c, {
              object: "whatsapp_business_account",
              entry: [
                {
                  id: "simulated",
                  changes: [
                    {
                      field: "messages",
                      value: {
                        messaging_product: "whatsapp",
                        statuses: [
                          {
                            id: message.providerMessageId,
                            status: b.status,
                            timestamp: ts,
                            ...(b.status === "failed"
                              ? {
                                  errors: [
                                    { code: 131026, title: "Message undeliverable (simulated)" },
                                  ],
                                }
                              : {}),
                          },
                        ],
                      },
                    },
                  ],
                },
              ],
              nonce: randomUUID(),
            });
          } else if (c.channel === "SMS") {
            if (b.status === "read")
              throw new AppError(ErrorCode.VALIDATION_FAILED, {
                details: { status: "SMS_HAS_NO_READ" },
              });
            await store(tx, m, c, {
              MessageUUID: message.providerMessageId,
              Status: b.status,
              ErrorCode: b.status === "failed" ? "200" : "",
              Nonce: randomUUID(),
            });
          } else {
            if (b.status !== "failed")
              throw new AppError(ErrorCode.VALIDATION_FAILED, {
                details: { status: "EMAIL_BOUNCE_ONLY" },
              });
            await store(tx, m, c, {
              event: "bounce",
              providerMessageId: message.providerMessageId,
              email: message.toAddress,
              permanent: true,
            });
          }
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/simulator/clock",
      {
        schema: {
          tags,
          summary: "Move the company clock forward (0 = real time)",
          body: simulatorClockBodySchema,
          response: { 200: simulatorStateSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "channels.manage");
        return db.withMember(m, async (tx) => {
          await tx.messagingSettings.upsert({
            where: { organizationId: m.orgId },
            create: { organizationId: m.orgId, devClockOffsetMinutes: req.body.minutes },
            update: { devClockOffsetMinutes: req.body.minutes },
          });
          return state(tx);
        });
      },
    );
  };
