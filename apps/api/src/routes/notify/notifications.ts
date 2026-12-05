import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  DEFAULT_DIGEST_MINUTE,
  DEFAULT_NOTIFICATION_DELIVERY,
  idParamsSchema,
  NOTIFICATION_KINDS,
  notificationListSchema,
  notificationPreferencesSchema,
  okSchema,
} from "@eigen/shared";
import type { InAppNotification } from "@prisma/client";
import { requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";

const tags = ["notifications"];
const HEARTBEAT_MS = 25_000;
/** Streams end after this long; the browser reconnects and the session is checked again. */
const STREAM_MAX_MS = 15 * 60_000;

const view = (n: InAppNotification) => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  body: n.body,
  link: n.link,
  read: !!n.readAt,
  createdAt: n.createdAt.toISOString(),
});

/**
 * The bell: a person's own in-app notifications (the database shows nobody else's), their
 * choices per kind, and a live stream that says "something new" without sending content.
 */
export const notificationRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;
    const open = new Set<() => void>();
    app.addHook("onClose", async () => {
      for (const finish of [...open]) finish();
    });

    app.get(
      "/notifications",
      {
        schema: {
          tags,
          summary: "My notifications (newest first) and the unread count",
          querystring: z.object({
            unread: z.coerce.boolean().optional(),
            limit: z.coerce.number().int().min(1).max(100).default(30),
          }),
          response: { 200: notificationListSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        return db.withMember(m, async (tx) => {
          const base = { userId: m.userId, inApp: true };
          const [rows, unread] = await Promise.all([
            tx.inAppNotification.findMany({
              where: { ...base, ...(req.query.unread ? { readAt: null } : {}) },
              orderBy: { createdAt: "desc" },
              take: req.query.limit,
            }),
            tx.inAppNotification.count({ where: { ...base, readAt: null } }),
          ]);
          return { items: rows.map(view), unread };
        });
      },
    );

    app.post(
      "/notifications/:id/read",
      {
        schema: {
          tags,
          summary: "Mark one as read",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        await db.withMember(m, async (tx) => {
          const n = found(
            await tx.inAppNotification.findFirst({
              where: { id: req.params.id, userId: m.userId },
            }),
          );
          if (!n.readAt)
            await tx.inAppNotification.update({
              where: { id: n.id },
              data: { readAt: new Date() },
            });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/notifications/read-all",
      { schema: { tags, summary: "Mark all as read", response: { 200: okSchema } } },
      async (req) => {
        const m = requireMember(req);
        await db.withMember(m, (tx) =>
          tx.inAppNotification.updateMany({
            where: { userId: m.userId, readAt: null },
            data: { readAt: new Date() },
          }),
        );
        return { ok: true as const };
      },
    );

    app.get(
      "/notifications/preferences",
      {
        schema: {
          tags,
          summary: "How I get each kind of notification",
          response: { 200: notificationPreferencesSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        return db.withMember(m, async (tx) => {
          const [prefs, digest] = await Promise.all([
            tx.notificationPreference.findMany({ where: { userId: m.userId } }),
            tx.notificationDigestSetting.findFirst({ where: { userId: m.userId } }),
          ]);
          const chosen = new Map(prefs.map((p) => [p.kind, p.delivery]));
          return {
            kinds: NOTIFICATION_KINDS.map((kind) => ({
              kind,
              delivery: chosen.get(kind) ?? DEFAULT_NOTIFICATION_DELIVERY[kind],
            })),
            digestMinute: digest?.digestMinute ?? DEFAULT_DIGEST_MINUTE,
          };
        });
      },
    );

    app.put(
      "/notifications/preferences",
      {
        schema: {
          tags,
          summary: "Change how I get notifications",
          body: notificationPreferencesSchema,
          response: { 200: notificationPreferencesSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        await db.withMember(m, async (tx) => {
          for (const { kind, delivery } of req.body.kinds) {
            await tx.notificationPreference.upsert({
              where: {
                organizationId_userId_kind: { organizationId: m.orgId, userId: m.userId, kind },
              },
              create: { organizationId: m.orgId, userId: m.userId, kind, delivery },
              update: { delivery },
            });
          }
          await tx.notificationDigestSetting.upsert({
            where: { organizationId_userId: { organizationId: m.orgId, userId: m.userId } },
            create: {
              organizationId: m.orgId,
              userId: m.userId,
              digestMinute: req.body.digestMinute,
            },
            update: { digestMinute: req.body.digestMinute },
          });
        });
        const chosen = new Map(req.body.kinds.map((k) => [k.kind, k.delivery]));
        return {
          kinds: NOTIFICATION_KINDS.map((kind) => ({
            kind,
            delivery: chosen.get(kind) ?? DEFAULT_NOTIFICATION_DELIVERY[kind],
          })),
          digestMinute: req.body.digestMinute,
        };
      },
    );

    app.get(
      "/notifications/stream",
      {
        schema: {
          tags,
          summary: "Live stream (server-sent events): 'changed' when something new arrives",
        },
      },
      async (req, reply) => {
        const m = requireMember(req);
        reply.hijack();
        const res = reply.raw;
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write("retry: 5000\n\n");
        res.write("event: ready\ndata: {}\n\n");
        let done = false;
        const unsubscribe = ctx.bus.subscribe(m.orgId, m.userId, () => {
          if (!done) res.write("event: changed\ndata: {}\n\n");
        });
        const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
        const finish = () => {
          if (done) return;
          done = true;
          clearInterval(heartbeat);
          clearTimeout(limit);
          unsubscribe();
          open.delete(finish);
          res.end();
        };
        const limit = setTimeout(finish, STREAM_MAX_MS);
        open.add(finish);
        req.raw.on("close", finish);
      },
    );
  };
