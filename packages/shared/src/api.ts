import { z } from "zod";

/** Shapes shared by the API and the web app. */

export const API_PREFIX = "/api/v1";

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.string(),
  version: z.string(),
  time: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const readinessCheckSchema = z.object({
  status: z.enum(["ok", "error"]),
  latencyMs: z.number().int().nonnegative(),
});

export const readyResponseSchema = z.object({
  status: z.enum(["ready", "not_ready"]),
  checks: z.object({ database: readinessCheckSchema, storage: readinessCheckSchema }),
});
export type ReadyResponse = z.infer<typeof readyResponseSchema>;

export const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.unknown().optional(),
  }),
});
