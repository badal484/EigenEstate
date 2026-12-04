import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { healthResponseSchema, readyResponseSchema } from "@eigen/shared";
import type { Db } from "@eigen/db";
import type { Storage } from "../lib/storage.ts";

async function timed(check: () => Promise<unknown>) {
  const started = performance.now();
  try {
    await check();
    return { status: "ok" as const, latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { status: "error" as const, latencyMs: Math.round(performance.now() - started) };
  }
}

export const healthRoutes =
  (deps: { db: Db; storage: Storage; version: string }): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      "/health",
      {
        schema: {
          tags: ["system"],
          summary: "Quick liveness check (no dependencies)",
          response: { 200: healthResponseSchema },
        },
      },
      async () => ({
        status: "ok" as const,
        service: "eigen-api",
        version: deps.version,
        time: new Date().toISOString(),
      }),
    );

    app.get(
      "/ready",
      {
        schema: {
          tags: ["system"],
          summary: "Readiness: checks the database and file storage",
          response: { 200: readyResponseSchema, 503: readyResponseSchema },
        },
      },
      async (req, reply) => {
        const [database, storage] = await Promise.all([
          timed(() => deps.db.prisma.$queryRaw`SELECT 1`),
          timed(() => deps.storage.checkReady()),
        ]);
        const ready = database.status === "ok" && storage.status === "ok";
        if (!ready) req.log.warn({ database, storage }, "not ready");
        return reply
          .status(ready ? 200 : 503)
          .send({ status: ready ? "ready" : "not_ready", checks: { database, storage } });
      },
    );
  };
