import { createHash, timingSafeEqual } from "node:crypto";
import {
  emptyEffects,
  executeTool,
  recordCustomerMessage,
  runTurn,
  signToken,
  toolSpecs,
  verifyToken,
} from "@eigen/agent";
import { emitEvent, findDuplicateContact } from "@eigen/db";
import {
  AppError,
  ErrorCode,
  isSupportedLocale,
  LOCALE_CODES,
  normalizePhone,
  okSchema,
  turnResultSchema,
} from "@eigen/shared";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppContext } from "../../lib/context.ts";
import { turnResultView } from "./sessions.ts";

const tags = ["internal"];

/**
 * Tools whose result the runtime must act on (team handover, sending a file). On calls they
 * run only inside a turn (POST /internal/advisor/messages), never as a direct tool call.
 */
export const TURN_ONLY_TOOLS = new Set(["handoff_to_human", "send_media"]);

/** A phone call lasts at most this long; the conversation token stops working after it. */
const CALL_TOKEN_TTL_MS = 2 * 60 * 60_000;

/** Same length and same bytes, compared in constant time. */
export function tokensMatch(expected: string, given: unknown): boolean {
  if (typeof given !== "string" || !expected) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(given).digest();
  return timingSafeEqual(a, b);
}

/**
 * The voice gateway: the voice agent (Prompt 6) turns speech into text and back; everything
 * else (guardrails, tools, grounding, handover, costs) runs here through the same advisor
 * runtime as WhatsApp and web chat. Two locks: the service token (which service is calling)
 * and a per-call conversation token (which company and which call).
 */
export const advisorInternalRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const secret = ctx.env.ADVISOR_SECRET;
    const system = (orgId: string) => ({ actor: "system" as const, orgId });

    const service = (req: FastifyRequest) => {
      if (!tokensMatch(ctx.env.ADVISOR_SERVICE_TOKEN, req.headers["x-advisor-service-token"])) {
        throw new AppError(ErrorCode.ADVISOR_TOKEN_INVALID);
      }
    };
    const call = (req: FastifyRequest) => {
      service(req);
      const token = req.headers["x-advisor-conversation-token"];
      const data =
        typeof token === "string"
          ? verifyToken<{ o: string; s: string }>(secret, "voice", token)
          : null;
      if (!data) throw new AppError(ErrorCode.ADVISOR_TOKEN_INVALID);
      return { orgId: data.o, sessionId: data.s };
    };

    app.post(
      "/internal/advisor/conversations",
      {
        schema: {
          tags,
          summary: "Voice agent: a call started (returns the conversation token for this call)",
          body: z.object({
            organizationId: z.uuid(),
            callerPhone: z.string().max(30).optional(),
            locale: z.enum(LOCALE_CODES).optional(),
          }),
          response: {
            200: z.object({
              sessionId: z.uuid(),
              conversationToken: z.string(),
              enabled: z.boolean(),
            }),
          },
        },
      },
      async (req) => {
        service(req);
        const b = req.body;
        const orgId = b.organizationId;
        return db.withContext(system(orgId), async (tx) => {
          const org = await tx.organization.findUnique({ where: { id: orgId } });
          if (!org || org.status !== "ACTIVE") throw new AppError(ErrorCode.NOT_FOUND);
          const settings = await tx.advisorSettings.findUnique({
            where: { organizationId: orgId },
          });
          const phone = b.callerPhone ? normalizePhone(b.callerPhone) : undefined;
          // Caller id links the contact but does not verify it (numbers can be faked on calls):
          // bookings and payments still need the one-time code.
          const match = phone ? await findDuplicateContact(tx, [phone]) : null;
          const session = await tx.advisorSession.create({
            data: {
              organizationId: orgId,
              channel: "VOICE",
              contactId: match?.contactId ?? null,
              locale: b.locale && isSupportedLocale(b.locale) ? b.locale : null,
            },
          });
          await emitEvent(tx, {
            type: "advisor.session_started",
            organizationId: orgId,
            payload: { sessionId: session.id, channel: "VOICE" },
            actor: { type: "SYSTEM", label: "voice gateway" },
          });
          return {
            sessionId: session.id,
            conversationToken: signToken(
              secret,
              "voice",
              { o: orgId, s: session.id },
              CALL_TOKEN_TTL_MS,
            ),
            enabled: Boolean(settings && settings.voiceMode !== "OFF"),
          };
        });
      },
    );

    app.post(
      "/internal/advisor/messages",
      {
        schema: {
          tags,
          summary: "Voice agent: what the caller said; returns what to say back",
          body: z.object({ text: z.string().trim().min(1).max(2000) }),
          response: { 200: turnResultSchema },
        },
      },
      async (req) => {
        const c = call(req);
        const message = await db.withContext(system(c.orgId), (tx) =>
          recordCustomerMessage(tx, {
            orgId: c.orgId,
            sessionId: c.sessionId,
            text: req.body.text,
          }),
        );
        const result = await runTurn(ctx.advisor, {
          orgId: c.orgId,
          sessionId: c.sessionId,
          customerMessageId: message.id,
          rawText: req.body.text,
        });
        return turnResultView(result);
      },
    );

    app.get(
      "/internal/advisor/tools",
      {
        schema: {
          tags,
          summary: "Voice agent: the tools allowed on calls (names, descriptions, input schemas)",
          response: {
            200: z.object({
              tools: z.array(
                z.object({
                  name: z.string(),
                  description: z.string(),
                  inputSchema: z.record(z.string(), z.unknown()),
                }),
              ),
            }),
          },
        },
      },
      async (req) => {
        service(req);
        return { tools: toolSpecs("VOICE").filter((t) => !TURN_ONLY_TOOLS.has(t.name)) };
      },
    );

    app.post(
      "/internal/advisor/tools/:name",
      {
        schema: {
          tags,
          summary: "Voice agent: run one tool for this call (same checks as chat)",
          params: z.object({ name: z.string().min(1).max(60) }),
          body: z.object({ input: z.record(z.string(), z.unknown()).default({}) }),
          response: {
            200: z.object({
              ok: z.boolean(),
              result: z.unknown(),
              errorCode: z.string().nullable(),
            }),
          },
        },
      },
      async (req) => {
        const c = call(req);
        if (TURN_ONLY_TOOLS.has(req.params.name)) {
          return { ok: false, result: { error: "NOT_ALLOWED" }, errorCode: "NOT_ALLOWED" };
        }
        const session = await db.withContext(system(c.orgId), (tx) =>
          tx.advisorSession.findUnique({ where: { id: c.sessionId } }),
        );
        if (!session || session.channel !== "VOICE" || session.status === "CLOSED") {
          throw new AppError(ErrorCode.ADVISOR_TOKEN_INVALID);
        }
        const effects = emptyEffects();
        const result = await executeTool(
          {
            db,
            orgId: c.orgId,
            session: {
              id: session.id,
              channel: "VOICE",
              contactId: session.contactId,
              verified: Boolean(session.verifiedAt),
              locale: session.locale ?? "en",
              conversationId: null,
              widgetSessionId: null,
            },
            customerMessage: { id: null, text: "" },
            now: new Date(),
            dryRun: false,
            actor: { type: "SYSTEM", label: "AI advisor (voice)" },
            services: ctx.advisor.services,
            effects,
          },
          req.params.name,
          req.body.input,
        );
        if (effects.injectedSources.length) {
          req.log.warn(
            { sessionId: session.id, sources: effects.injectedSources },
            "voice: instructions found in knowledge passages were withheld",
          );
        }
        if (!result.ok && result.errorCode === "TOOL_ERROR") {
          req.log.error({ tool: result.name, sessionId: session.id }, "voice tool failed");
        }
        return {
          ok: result.ok,
          result: result.ok ? result.output : JSON.parse(result.content),
          errorCode: result.errorCode,
        };
      },
    );

    app.post(
      "/internal/advisor/conversations/end",
      {
        schema: { tags, summary: "Voice agent: the call ended", response: { 200: okSchema } },
      },
      async (req) => {
        const c = call(req);
        await db.withContext(system(c.orgId), (tx) =>
          tx.advisorSession.updateMany({
            where: { id: c.sessionId, status: { not: "HUMAN" } },
            data: { status: "CLOSED" },
          }),
        );
        return { ok: true as const };
      },
    );
  };
