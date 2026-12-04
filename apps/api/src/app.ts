import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify, { type FastifyInstance } from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { API_PREFIX, type ApiEnv } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import type { Db } from "@eigen/db";
import type { AppContext } from "./lib/context.ts";
import { PostgresRateLimiter } from "./lib/rate-limiter.ts";
import { createSecretBox } from "./lib/security/secret-box.ts";
import type { Storage } from "./lib/storage.ts";
import { csrfPlugin } from "./plugins/csrf.ts";
import { errorsPlugin } from "./plugins/errors.ts";
import { genRequestId, requestContextPlugin } from "./plugins/request-context.ts";
import { sessionPlugin } from "./plugins/session.ts";
import { accountRoutes } from "./routes/account.ts";
import { authRoutes } from "./routes/auth.ts";
import { companyAdminRoutes } from "./routes/company-admin.ts";
import { healthRoutes } from "./routes/health.ts";
import { invitationRoutes } from "./routes/invitations.ts";
import { organizationRoutes } from "./routes/organization.ts";
import { platformRoutes } from "./routes/platform.ts";
import { teamRoutes } from "./routes/team.ts";

export interface AppDeps {
  env: ApiEnv;
  logger: Logger;
  db: Db;
  storage: Storage;
  version?: string;
  /** Override the sign-in rate limiters (tests). */
  limiters?: AppContext["limiters"];
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env } = deps;
  const ctx: AppContext = {
    env,
    db: deps.db,
    storage: deps.storage,
    box: createSecretBox(env.MFA_ENCRYPTION_KEY),
    limiters: deps.limiters ?? {
      ip: new PostgresRateLimiter(deps.db, "ip", env.AUTH_RATE_LIMIT_PER_MINUTE, 60_000),
      email: new PostgresRateLimiter(deps.db, "who", env.AUTH_RATE_LIMIT_PER_MINUTE, 60_000),
    },
  };
  const app = Fastify({
    loggerInstance: deps.logger,
    genReqId: genRequestId,
    requestIdLogLabel: "requestId",
    bodyLimit: env.BODY_LIMIT_BYTES,
    trustProxy: env.TRUST_PROXY,
    disableRequestLogging: false,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(requestContextPlugin);
  await app.register(errorsPlugin);

  await app.register(helmet, {
    // The docs UI (development only) needs inline scripts; JSON responses don't need a CSP.
    contentSecurityPolicy: env.ENABLE_API_DOCS ? false : undefined,
  });
  await app.register(cors, {
    origin: (origin, cb) => {
      // Same-origin requests and tools such as curl send no Origin header.
      if (!origin || env.CORS_ORIGINS.includes(origin)) return cb(null, true);
      cb(null, false);
    },
    credentials: true,
    exposedHeaders: ["x-request-id"],
  });
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    allowList: (req) => req.url === `${API_PREFIX}/health`,
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
  await app.register(csrfPlugin, { secret: env.SESSION_SECRET, secureCookie: env.COOKIE_SECURE });
  await app.register(sessionPlugin, { ctx });

  if (env.ENABLE_API_DOCS) {
    await app.register(swagger, {
      openapi: {
        info: { title: "Eigen Estate API", version: deps.version ?? "0.0.0" },
        servers: [],
      },
      transform: jsonSchemaTransform,
    });
    await app.register(swaggerUi, { routePrefix: "/api/docs" });
  }

  await app.register(
    healthRoutes({ db: deps.db, storage: deps.storage, version: deps.version ?? "0.0.0" }),
    {
      prefix: API_PREFIX,
    },
  );

  for (const routes of [
    authRoutes,
    accountRoutes,
    organizationRoutes,
    teamRoutes,
    invitationRoutes,
    companyAdminRoutes,
    platformRoutes,
  ]) {
    await app.register(routes(ctx), { prefix: API_PREFIX });
  }

  // The typed instance (pino logger + Zod provider) is narrowed to the base type for callers.
  return app as unknown as FastifyInstance;
}
