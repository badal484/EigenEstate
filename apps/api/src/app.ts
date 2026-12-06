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
import { type Db, encryptionFromEnv } from "@eigen/db";
import {
  configureSentry,
  configureTelemetry,
  type Logger,
  unsubscribeSigningKey,
} from "@eigen/shared/node";
import { type AdvisorEngine, engineFromConfig, liveKitRooms, type VoiceRooms } from "@eigen/agent";
import { type DocumentDeps, documentDepsFromEnv } from "@eigen/documents";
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
import { bookingRoutes } from "./routes/crm/bookings.ts";
import { contactRoutes } from "./routes/crm/contacts.ts";
import { dataRoutes } from "./routes/crm/data.ts";
import { dealRoutes } from "./routes/crm/deals.ts";
import { enquiryRoutes } from "./routes/crm/enquiries.ts";
import { leadCaptureRoutes } from "./routes/crm/lead-capture.ts";
import { partnerRoutes } from "./routes/crm/partners.ts";
import { propertyRoutes } from "./routes/crm/properties.ts";
import { crmSettingsRoutes } from "./routes/crm/settings.ts";
import { createNotificationBus, type NotificationBus } from "./lib/notification-bus.ts";
import { channelRoutes } from "./routes/notify/channels.ts";
import { inboxRoutes } from "./routes/notify/inbox.ts";
import { messageRoutes } from "./routes/notify/messages.ts";
import { notificationRoutes } from "./routes/notify/notifications.ts";
import { publicNotifyRoutes } from "./routes/notify/public.ts";
import { simulatorRoutes } from "./routes/notify/simulator.ts";
import { templateRoutes } from "./routes/notify/templates.ts";
import { advisorManageRoutes } from "./routes/advisor/manage.ts";
import { advisorKnowledgeRoutes } from "./routes/advisor/knowledge.ts";
import { advisorSessionRoutes } from "./routes/advisor/sessions.ts";
import { advisorPublicRoutes } from "./routes/advisor/public.ts";
import { advisorInternalRoutes } from "./routes/advisor/internal.ts";
import { voiceInternalRoutes } from "./routes/voice/internal.ts";
import { voiceManageRoutes } from "./routes/voice/manage.ts";
import { voiceWebhookRoutes } from "./routes/voice/webhooks.ts";
import { audienceRoutes } from "./routes/campaigns/audiences.ts";
import { campaignRoutes } from "./routes/campaigns/campaigns.ts";
import { journeyRoutes } from "./routes/campaigns/journeys.ts";
import { outboundRoutes } from "./routes/campaigns/outbound.ts";
import { documentRoutes } from "./routes/documents/documents.ts";
import { deadlineRoutes } from "./routes/documents/deadlines.ts";
import { billingRoutes } from "./routes/billing/company.ts";
import { platformBillingRoutes } from "./routes/billing/platform.ts";
import { billingWebhookRoutes, fakePayRoutes } from "./routes/billing/webhooks.ts";
import { supportEmailRoutes } from "./routes/support/email.ts";
import { supportHelpRoutes } from "./routes/support/help.ts";
import { reportRoutes } from "./routes/support/reports.ts";
import { serviceDeskRoutes } from "./routes/support/service.ts";
import { supportStaffRoutes } from "./routes/support/staff.ts";
import { supportTicketRoutes } from "./routes/support/tickets.ts";

export interface AppDeps {
  env: ApiEnv;
  logger: Logger;
  db: Db;
  storage: Storage;
  version?: string;
  /** Override the sign-in rate limiters (tests). */
  limiters?: AppContext["limiters"];
  /** Override the bell's live-update bus (tests). */
  bus?: NotificationBus;
  /** Override the AI advisor (tests use FAKE models). */
  advisor?: AdvisorEngine;
  /** Override LiveKit (tests use the FAKE rooms). */
  voiceRooms?: VoiceRooms;
  /** Override document pieces (tests: FAKE scanner, reader and model, a temporary folder). */
  documents?: Partial<DocumentDeps>;
  /** Override Google sign-in (tests). */
  google?: AppContext["google"];
  /** Optional route inspection hook (used by the permission sweep test). */
  onRoute?: (route: { method: string; url: string; handlerSource: string }) => void;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env } = deps;
  configureTelemetry({ otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT, serviceName: "eigen-api" });
  configureSentry({ dsn: env.SENTRY_DSN, release: env.APP_RELEASE, environment: env.NODE_ENV });
  const encryption = encryptionFromEnv(env);
  const ctx: AppContext = {
    env,
    db: deps.db,
    storage: deps.storage,
    box: createSecretBox(env.MFA_ENCRYPTION_KEY),
    encryption,
    unsubscribeKey: unsubscribeSigningKey(env.MASTER_ENCRYPTION_KEY),
    bus: deps.bus ?? createNotificationBus(env.DATABASE_URL, deps.logger),
    advisor:
      deps.advisor ??
      engineFromConfig(env, deps.db, {
        log: deps.logger.child({ module: "advisor" }),
        encryption,
      }),
    voiceRooms: deps.voiceRooms ?? liveKitRooms(env),
    documents: documentDepsFromEnv(env, deps.db, encryption, {
      logger: deps.logger.child({ module: "documents" }),
      ...deps.documents,
    }),
    google: deps.google,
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

  if (deps.onRoute) {
    const onRoute = deps.onRoute;
    app.addHook("onRoute", (r) => {
      const methods = Array.isArray(r.method) ? r.method : [r.method];
      const handlerSource = r.handler.toString();
      for (const method of methods) {
        if (method === "HEAD" || method === "OPTIONS") continue;
        onRoute({ method, url: r.url, handlerSource });
      }
    });
  }

  await app.register(requestContextPlugin);
  await app.register(errorsPlugin);

  await app.register(helmet, {
    // The docs UI (development only) needs inline scripts; JSON responses don't need a CSP.
    contentSecurityPolicy: env.ENABLE_API_DOCS ? false : undefined,
  });
  const publicPrefix = `${API_PREFIX}/public/`;
  await app.register(cors, {
    delegator: (req, cb) => {
      // The public website form may be posted from customer websites (no cookies);
      // the allowed domains of each site key are checked by the route itself.
      if (req.url?.startsWith(publicPrefix)) {
        return cb(null, { origin: true, credentials: false, methods: ["GET", "POST"] });
      }
      cb(null, {
        origin: (origin, done) => {
          // Same-origin requests and tools such as curl send no Origin header.
          if (!origin || env.CORS_ORIGINS.includes(origin)) return done(null, true);
          done(null, false);
        },
        credentials: true,
        exposedHeaders: ["x-request-id"],
      });
    },
  });
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    allowList: (req) => req.url === `${API_PREFIX}/health`,
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
  await app.register(csrfPlugin, {
    secret: env.SESSION_SECRET,
    secureCookie: env.COOKIE_SECURE,
    // Public widget/form routes (no cookies) and the voice gateway (service token) skip CSRF.
    exemptPrefixes: [publicPrefix, `${API_PREFIX}/internal/`],
  });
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
    crmSettingsRoutes,
    propertyRoutes,
    contactRoutes,
    enquiryRoutes,
    dealRoutes,
    bookingRoutes,
    partnerRoutes,
    leadCaptureRoutes,
    dataRoutes,
    messageRoutes,
    templateRoutes,
    channelRoutes,
    inboxRoutes,
    notificationRoutes,
    publicNotifyRoutes,
    simulatorRoutes,
    advisorManageRoutes,
    advisorKnowledgeRoutes,
    advisorSessionRoutes,
    advisorPublicRoutes,
    advisorInternalRoutes,
    voiceInternalRoutes,
    voiceManageRoutes,
    voiceWebhookRoutes,
    audienceRoutes,
    campaignRoutes,
    journeyRoutes,
    outboundRoutes,
    documentRoutes,
    deadlineRoutes,
    billingRoutes,
    platformBillingRoutes,
    billingWebhookRoutes,
    fakePayRoutes,
    supportHelpRoutes,
    supportTicketRoutes,
    supportStaffRoutes,
    supportEmailRoutes,
    serviceDeskRoutes,
    reportRoutes,
  ]) {
    await app.register(routes(ctx), { prefix: API_PREFIX });
  }

  app.addHook("onClose", async () => ctx.bus.close());

  // The typed instance (pino logger + Zod provider) is narrowed to the base type for callers.
  return app as unknown as FastifyInstance;
}
