import { z } from "zod";

/**
 * Environment helpers. Each app defines its own schema from these parts and calls
 * parseEnv() at startup; a missing or wrong value stops the app with a clear list.
 */

export const nodeEnvSchema = z.enum(["development", "test", "production"]).default("development");
export type NodeEnv = z.infer<typeof nodeEnvSchema>;

/** "true"/"false"/"1"/"0" -> boolean. Anything else is an error (no silent guessing). */
export const booleanFlag = (defaultValue: boolean) =>
  z
    .enum(["true", "false", "1", "0"], { message: 'Must be "true" or "false"' })
    .optional()
    .transform((v) => (v === undefined ? defaultValue : v === "true" || v === "1"));

export const postgresUrl = z
  .string({ message: "Required" })
  .refine((v) => /^postgres(ql)?:\/\//.test(v), "Must be a postgres:// connection URL");

export const portSchema = (defaultPort: number) =>
  z.coerce.number().int().min(1).max(65535).default(defaultPort);

export const logLevelSchema = z
  .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
  .optional();

export const commaList = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

export class EnvError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `Invalid configuration. Fix these environment variables (see .env.example):\n` +
        problems.map((p) => `  - ${p}`).join("\n"),
    );
    this.name = "EnvError";
  }
}

export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  // Treat empty strings as "not set" so defaults apply and required checks fire.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ""));
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(env)"}: ${issue.message}`),
    );
  }
  return result.data;
}

/** Default log level per environment, unless LOG_LEVEL is set. */
export function defaultLogLevel(nodeEnv: NodeEnv): "debug" | "silent" | "info" {
  return nodeEnv === "development" ? "debug" : nodeEnv === "test" ? "silent" : "info";
}

/**
 * Safety rule: demo/test login must never be on in production.
 * Use inside a schema's superRefine.
 */
export function refineDemoLogin(
  env: { NODE_ENV: NodeEnv; ENABLE_DEMO_LOGIN: boolean },
  ctx: z.RefinementCtx,
): void {
  if (env.NODE_ENV === "production" && env.ENABLE_DEMO_LOGIN) {
    ctx.addIssue({
      code: "custom",
      path: ["ENABLE_DEMO_LOGIN"],
      message: "Must be false when NODE_ENV=production. Demo login is never allowed in production.",
    });
  }
}
