import { createHash, randomUUID } from "node:crypto";
import {
  createChatSession,
  isWorkingTime,
  recordCustomerMessage,
  runTurn,
  signToken,
  verifyToken,
} from "@eigen/agent";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  ErrorCode,
  fieldsWithAadhaar,
  isSupportedLocale,
  normalizePhone,
  okSchema,
  widgetConfigSchema,
  widgetMessageBodySchema,
  widgetMessageSchema,
  widgetOfflineBodySchema,
  widgetStartBodySchema,
  widgetStartSchema,
} from "@eigen/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppContext } from "../../lib/context.ts";
import { type AttemptLimiter, PostgresRateLimiter } from "../../lib/rate-limiter.ts";
import { domainAllowed, requestHost, saveWebsiteLead } from "../crm/lead-capture.ts";
import { mediaOf } from "./common.ts";

const tags = ["public"];

/** A widget conversation lasts a day; the visitor starts a new one after that. */
const WIDGET_TOKEN_TTL_MS = 24 * 60 * 60_000;
export const MAX_WIDGET_UPLOADS = 5;
export const MAX_WIDGET_UPLOAD_BYTES = 5 * 1024 * 1024;
const UPLOAD_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;

/** The file really is a JPG, PNG or PDF (first bytes), whatever its name says. */
export function widgetUploadLooksValid(bytes: Buffer, contentType: string): boolean {
  if (contentType === "image/jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === "image/png")
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === "application/pdf") return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  return false;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

interface KeyRow {
  key_id: string;
  organization_id: string;
  allowed_domains: string[];
  consent_text: Record<string, string>;
  consent_version: string;
  default_project_id: string | null;
  default_locale: string;
  languages: string[];
}

type MessageRow = Prisma.AdvisorMessageGetPayload<object>;

/** What the visitor may see: their messages, sent or approved AI replies, and team replies. */
const visibleWhere = {
  OR: [
    { role: "CUSTOMER" as const },
    { role: "HUMAN" as const },
    { role: "ADVISOR" as const, status: { in: ["SENT" as const, "APPROVED" as const] } },
  ],
};

export const advisorPublicRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const secret = ctx.env.ADVISOR_SECRET;
    // Tests pass one in-memory limiter; otherwise each limit is kept in Postgres.
    const limiter = (name: string, max: number, windowMs: number): AttemptLimiter =>
      ctx.limiters.widget ?? new PostgresRateLimiter(db, name, max, windowMs);
    const ipLimiter = limiter("widget-ip", 60, 60_000);
    const startLimiter = limiter("widget-start", 10, 60 * 60_000);
    const messageLimiter = limiter("widget-msg", 20, 60_000);
    const offlineLimiter =
      ctx.limiters.lead ??
      new PostgresRateLimiter(db, "lead-ip", ctx.env.LEAD_RATE_LIMIT_PER_MINUTE, 60_000);
    const system = (orgId: string) => ({ actor: "system" as const, orgId });

    const limit = async (l: AttemptLimiter, key: string) => {
      if (!(await l.take(key))) throw new AppError(ErrorCode.RATE_LIMITED);
    };

    /** Site key exists, is not revoked, and the page is on one of its domains. */
    const siteKey = async (
      req: FastifyRequest,
      value: string,
    ): Promise<{ key: KeyRow; host: string }> => {
      const rows = await db.prisma.$queryRaw<
        KeyRow[]
      >`SELECT * FROM lead_capture_key_lookup(${value})`;
      const key = rows[0];
      const host = requestHost(req.headers);
      if (!key || !host || !domainAllowed(host, key.allowed_domains)) {
        throw new AppError(ErrorCode.SITE_KEY_INVALID);
      }
      return { key, host };
    };

    /** The company's chat settings, only if this site key is the one chosen for the widget. */
    const widgetSettings = async (key: KeyRow) =>
      db.withContext(system(key.organization_id), async (tx) => {
        const settings = await tx.advisorSettings.findUnique({
          where: { organizationId: key.organization_id },
        });
        const org = await tx.organization.findUniqueOrThrow({ where: { id: key.organization_id } });
        const wa = await tx.channelConnection.findFirst({
          where: { channel: "WHATSAPP", status: "ACTIVE" },
          select: { settings: true },
        });
        const display = (wa?.settings as { displayPhone?: unknown } | null)?.displayPhone;
        return {
          settings: settings?.widgetSiteKeyId === key.key_id ? settings : null,
          companyName: org.name,
          whatsappNumber: typeof display === "string" ? display.replace(/\D/g, "") || null : null,
        };
      });

    /** The visitor's widget token: signed, and still on file (one widget conversation). */
    const widgetAuth = async (req: FastifyRequest) => {
      const token = req.headers["x-widget-token"];
      const data =
        typeof token === "string"
          ? verifyToken<{ o: string; w: string; s: string }>(secret, "widget", token)
          : null;
      if (!data || typeof token !== "string") throw new AppError(ErrorCode.WIDGET_TOKEN_INVALID);
      const ws = await db.withContext(system(data.o), (tx) =>
        tx.widgetSession.findUnique({ where: { tokenHash: sha256(token) } }),
      );
      if (!ws || ws.id !== data.w) throw new AppError(ErrorCode.WIDGET_TOKEN_INVALID);
      return { orgId: data.o, widgetSessionId: ws.id, sessionId: data.s, uploads: ws.uploads };
    };

    const view = (orgId: string, m: MessageRow) => ({
      id: m.id,
      role: m.role as "CUSTOMER" | "ADVISOR" | "HUMAN",
      text: m.text,
      quickReplies: (m.quickReplies as string[] | null) ?? [],
      media: mediaOf(ctx.advisor, orgId, m),
      createdAt: m.createdAt.toISOString(),
    });

    app.get(
      "/public/advisor/config",
      {
        schema: {
          tags,
          summary: "Web chat widget settings for a site key (allowed domains only)",
          querystring: z.object({ siteKey: z.string().min(8).max(100) }),
          response: { 200: widgetConfigSchema },
        },
      },
      async (req) => {
        await limit(ipLimiter, req.ip);
        const { key } = await siteKey(req, req.query.siteKey);
        const { settings, companyName, whatsappNumber } = await widgetSettings(key);
        const enabled = Boolean(settings && settings.webChatMode !== "OFF");
        const languages = (settings?.languages ?? [key.default_locale, "en"]).filter(
          isSupportedLocale,
        );
        return {
          enabled,
          advisorName: settings?.advisorName ?? "",
          companyName,
          color: settings?.widgetColor ?? "#4f46e5",
          logoUrl: settings?.widgetLogoUrl ?? null,
          privacyUrl: settings?.privacyUrl ?? null,
          languages: languages.length ? languages : ["en" as const],
          consentText: key.consent_text,
          consentVersion: key.consent_version,
          greeting: (settings?.greeting ?? {}) as Record<string, string>,
          offline: !enabled || !settings || !isWorkingTime(settings, new Date()) ? true : false,
          whatsappNumber,
        };
      },
    );

    app.post(
      "/public/advisor/session",
      {
        schema: {
          tags,
          summary: "Start a web chat (the visitor agreed to the privacy notice)",
          body: widgetStartBodySchema,
          response: { 200: widgetStartSchema },
        },
      },
      async (req) => {
        const b = req.body;
        await limit(startLimiter, req.ip);
        // Honeypot: bots fill the hidden field.
        if (b.website.trim()) throw new AppError(ErrorCode.SITE_KEY_INVALID);
        if (!b.consent) throw new AppError(ErrorCode.CONSENT_REQUIRED);
        const { key } = await siteKey(req, b.siteKey);
        const { settings } = await widgetSettings(key);
        if (!settings || settings.webChatMode === "OFF") throw new AppError(ErrorCode.ADVISOR_OFF);
        const orgId = key.organization_id;
        const widgetSessionId = randomUUID();
        return db.withContext(system(orgId), async (tx) => {
          const session = await createChatSession(tx, {
            orgId,
            channel: "WEB_CHAT",
            widgetSessionId,
            locale: b.locale,
          });
          const token = signToken(
            secret,
            "widget",
            { o: orgId, w: widgetSessionId, s: session.id },
            WIDGET_TOKEN_TTL_MS,
          );
          await tx.widgetSession.create({
            data: {
              id: widgetSessionId,
              organizationId: orgId,
              siteKeyId: key.key_id,
              tokenHash: sha256(token),
              locale: b.locale,
              consentVersion: key.consent_version,
              consentAt: new Date(),
            },
          });
          return { token, sessionId: session.id };
        });
      },
    );

    const transcript = async (orgId: string, sessionId: string, after?: string) =>
      db.withContext(system(orgId), async (tx) => {
        const rows = await tx.advisorMessage.findMany({
          where: {
            sessionId,
            ...visibleWhere,
            ...(after ? { createdAt: { gt: new Date(after) } } : {}),
          },
          orderBy: { createdAt: "asc" },
          take: 200,
        });
        const session = await tx.advisorSession.findUniqueOrThrow({ where: { id: sessionId } });
        return { items: rows.map((m) => view(orgId, m)), withTeam: session.status === "HUMAN" };
      });

    app.get(
      "/public/advisor/messages",
      {
        schema: {
          tags,
          summary: "The chat so far (poll with `after` for new team replies)",
          querystring: z.object({ after: z.iso.datetime().optional() }),
          response: {
            200: z.object({ items: z.array(widgetMessageSchema), withTeam: z.boolean() }),
          },
        },
      },
      async (req) => {
        const w = await widgetAuth(req);
        await limit(ipLimiter, req.ip);
        return transcript(w.orgId, w.sessionId, req.query.after);
      },
    );

    const sendResult = z.object({
      customer: widgetMessageSchema,
      reply: widgetMessageSchema.nullable(),
      withTeam: z.boolean(),
    });

    /** Server-sent events: "typing" while the advisor works, then the reply in pieces, then "done". */
    const stream = (reply: FastifyReply, origin: string | undefined) => {
      reply.hijack();
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
      });
      let lastTyping = 0;
      return {
        send(event: string, data: unknown) {
          reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        },
        typing() {
          const now = Date.now();
          if (now - lastTyping < 1500) return;
          lastTyping = now;
          reply.raw.write(`event: typing\ndata: {}\n\n`);
        },
        end() {
          reply.raw.end();
        },
      };
    };

    app.post(
      "/public/advisor/messages",
      {
        schema: {
          tags,
          summary: "Send a chat message (JSON reply, or a text/event-stream when asked for)",
          body: widgetMessageBodySchema,
          response: { 200: sendResult },
        },
      },
      async (req, reply) => {
        const w = await widgetAuth(req);
        await limit(messageLimiter, w.widgetSessionId);
        await limit(ipLimiter, req.ip);
        const text = req.body.text;
        const customer = await db.withContext(system(w.orgId), async (tx) => {
          await tx.widgetSession.update({
            where: { id: w.widgetSessionId },
            data: { lastSeenAt: new Date() },
          });
          return recordCustomerMessage(tx, { orgId: w.orgId, sessionId: w.sessionId, text });
        });
        const wantsStream = String(req.headers.accept ?? "").includes("text/event-stream");
        const events = wantsStream
          ? stream(reply, typeof req.headers.origin === "string" ? req.headers.origin : undefined)
          : null;
        events?.send("message", view(w.orgId, customer));
        try {
          const result = await runTurn(ctx.advisor, {
            orgId: w.orgId,
            sessionId: w.sessionId,
            customerMessageId: customer.id,
            rawText: text,
            onTyping: () => events?.typing(),
          });
          const visible = result.reply && result.reply.status === "SENT";
          const row = visible
            ? await db.withContext(system(w.orgId), (tx) =>
                tx.advisorMessage.findUniqueOrThrow({ where: { id: result.reply!.messageId } }),
              )
            : null;
          const out = {
            customer: view(w.orgId, customer),
            reply: row ? view(w.orgId, row) : null,
            withTeam: Boolean(result.handover) || result.outcome === "SILENT",
          };
          if (!events) return out;
          if (out.reply) {
            const words = out.reply.text.split(/(\s+)/);
            for (let i = 0; i < words.length; i += 6)
              events.send("delta", { text: words.slice(i, i + 6).join("") });
          }
          events.send("done", out);
          events.end();
          return reply;
        } catch (error) {
          if (!events) throw error;
          req.log.error({ err: error, sessionId: w.sessionId }, "widget turn failed");
          events.send("error", { code: ErrorCode.INTERNAL });
          events.end();
          return reply;
        }
      },
    );

    app.post(
      "/public/advisor/uploads",
      {
        schema: {
          tags,
          summary: "Send a photo or PDF in the chat (JPG, PNG or PDF, up to 5 MB, 5 per chat)",
          consumes: ["multipart/form-data"],
          response: { 200: widgetMessageSchema },
        },
      },
      async (req) => {
        const w = await widgetAuth(req);
        await limit(messageLimiter, w.widgetSessionId);
        if (w.uploads >= MAX_WIDGET_UPLOADS) throw new AppError(ErrorCode.UPLOAD_REJECTED);
        const file = await req.file({ limits: { fileSize: MAX_WIDGET_UPLOAD_BYTES, files: 1 } });
        if (!file) throw new AppError(ErrorCode.UPLOAD_REJECTED);
        const bytes = await file.toBuffer();
        const type = file.mimetype as (typeof UPLOAD_TYPES)[number];
        if (
          file.file.truncated ||
          !bytes.length ||
          bytes.length > MAX_WIDGET_UPLOAD_BYTES ||
          !UPLOAD_TYPES.includes(type) ||
          !widgetUploadLooksValid(bytes, type)
        ) {
          throw new AppError(ErrorCode.UPLOAD_REJECTED);
        }
        // Count first (atomically), so parallel uploads cannot pass the limit.
        const counted = await db.withContext(system(w.orgId), (tx) =>
          tx.widgetSession.updateMany({
            where: { id: w.widgetSessionId, uploads: { lt: MAX_WIDGET_UPLOADS } },
            data: { uploads: { increment: 1 } },
          }),
        );
        if (counted.count !== 1) throw new AppError(ErrorCode.UPLOAD_REJECTED);
        const key = `orgs/${w.orgId}/advisor-uploads/${randomUUID()}`;
        await ctx.storage.putObject(key, bytes, type);
        const name = file.filename.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "file";
        const msg = await db.withContext(system(w.orgId), (tx) =>
          recordCustomerMessage(tx, {
            orgId: w.orgId,
            sessionId: w.sessionId,
            text: `[file] ${name}`,
            media: { key: `upload:${key}`, type, name },
          }),
        );
        return view(w.orgId, msg);
      },
    );

    app.post(
      "/public/advisor/offline",
      {
        schema: {
          tags,
          summary: "Leave your details when the chat is offline (saved as a website enquiry)",
          body: widgetOfflineBodySchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const b = req.body;
        await limit(offlineLimiter, req.ip);
        if (b.website.trim()) return { ok: true as const };
        const { key, host } = await siteKey(req, b.siteKey);
        const phone = normalizePhone(b.phone);
        if (!phone) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "phone", message: "PHONE_INVALID" }],
          });
        }
        if (fieldsWithAadhaar({ name: b.name, message: b.message }).length) {
          throw new AppError(ErrorCode.AADHAAR_NOT_ALLOWED);
        }
        const actor = { type: "SYSTEM" as const, label: "web chat offline form" };
        await db.withContext(system(key.organization_id), (tx) =>
          saveWebsiteLead(tx, key, b, phone, null, host, actor),
        );
        return { ok: true as const };
      },
    );

    app.get(
      "/public/advisor/media",
      {
        schema: {
          tags,
          summary: "A shared file (brochure, floor plan) the advisor sent; the link expires",
          querystring: z.object({ token: z.string().min(10).max(1000) }),
        },
      },
      async (req, reply) => {
        await limit(ipLimiter, req.ip);
        const data = verifyToken<{ o: string; f: string }>(
          secret,
          "advisor-media",
          req.query.token,
        );
        if (!data) throw new AppError(ErrorCode.NOT_FOUND);
        const file = await db.withContext(system(data.o), (tx) =>
          tx.crmFile.findFirst({ where: { id: data.f, shareable: true } }),
        );
        if (!file) throw new AppError(ErrorCode.NOT_FOUND);
        const object = await ctx.storage.getObject(file.storageKey);
        if (!object) throw new AppError(ErrorCode.NOT_FOUND);
        const safeName = file.fileName.replace(/[^\w.-]/g, "_");
        return reply
          .header("content-type", file.contentType)
          .header("content-disposition", `inline; filename="${safeName}"`)
          .header("cache-control", "private, max-age=3600")
          .header("x-content-type-options", "nosniff")
          .send(object.body);
      },
    );
  };
