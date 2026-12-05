import pg from "pg";
import type { Logger } from "@eigen/shared/node";

type Listener = () => void;

/**
 * One Postgres LISTEN connection per API process. The database trigger on
 * in_app_notifications sends "orgId:userId" (ids only, never content); the bus wakes the open
 * bell streams of that person, which then read their own notifications through RLS.
 */
export interface NotificationBus {
  subscribe(orgId: string, userId: string, listener: Listener): () => void;
  close(): Promise<void>;
}

export const NOTIFICATION_CHANNEL = "in_app_notifications";

export function createNotificationBus(url: string, logger: Logger): NotificationBus {
  const listeners = new Map<string, Set<Listener>>();
  let client: pg.Client | null = null;
  let starting: Promise<void> | null = null;
  let closed = false;
  let retry: NodeJS.Timeout | null = null;

  const start = (): Promise<void> => {
    if (closed || client) return Promise.resolve();
    if (starting) return starting;
    const c = new pg.Client({ connectionString: url });
    c.on("notification", (msg) => {
      if (msg.channel !== NOTIFICATION_CHANNEL || !msg.payload) return;
      for (const l of listeners.get(msg.payload) ?? []) l();
    });
    c.on("error", (error) => {
      logger.warn({ err: error.message }, "notification bus connection lost");
      client = null;
      void c.end().catch(() => undefined);
      if (!closed && listeners.size && !retry) {
        retry = setTimeout(() => {
          retry = null;
          void start();
        }, 5_000);
        retry.unref();
      }
    });
    starting = c
      .connect()
      .then(() => c.query(`LISTEN ${NOTIFICATION_CHANNEL}`))
      .then(() => {
        client = c;
      })
      .catch((error: Error) => {
        logger.warn({ err: error.message }, "notification bus could not listen");
        void c.end().catch(() => undefined);
      })
      .finally(() => {
        starting = null;
      });
    return starting;
  };

  return {
    subscribe(orgId, userId, listener) {
      const key = `${orgId}:${userId}`;
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(listener);
      void start();
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(key);
      };
    },
    async close() {
      closed = true;
      if (retry) clearTimeout(retry);
      listeners.clear();
      if (starting) await starting;
      const c = client;
      client = null;
      if (c) await c.end().catch(() => undefined);
    },
  };
}
