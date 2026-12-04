import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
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
import type { Storage } from "./lib/storage.ts";
import { errorsPlugin } from "./plugins/errors.ts";
import { genRequestId, requestContextPlugin } from "./plugins/request-context.ts";
import { healthRoutes } from "./routes/health.ts";

export interface AppDeps {
  env: ApiEnv;
  logger: Logger;
  db: Db;
  storage: Storage;
  version?: string;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env } = deps;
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

  // The typed instance (pino logger + Zod provider) is narrowed to the base type for callers.
  return app as unknown as FastifyInstance;
}
