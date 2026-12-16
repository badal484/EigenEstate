import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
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
import { cors } from "./http/cors.ts";
import { HttpError } from "./http/errors.ts";
import { createInject } from "./http/inject.ts";
import { openApiDocument } from "./http/openapi.ts";
import { prepareRequest } from "./http/request.ts";
import {
  installRoutes,
  lateRoutes,
  mountRoutes,
  type PendingRoute,
  type RouterShared,
  sharedLimiter,
} from "./http/router.ts";
import type { InjectFn, RouteApp } from "./http/types.ts";
import { csrf } from "./plugins/csrf.ts";
import { errorHandler, notFound } from "./plugins/errors.ts";
import { genRequestId, requestContext } from "./plugins/request-context.ts";
import { session } from "./plugins/session.ts";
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

/**
 * The running API: an Express app plus what Fastify gave its callers. `inject` sends a request
 * through the app in memory (tests, the text agent); routes added with get/post/... after
 * the build (tests only) still pass every check and end in the same 404 and error answers.
 */
export interface ApiApp {
  readonly express: express.Express;
  readonly log: Logger;
  inject: InjectFn;
  get: RouteApp["get"];
  post: RouteApp["post"];
  put: RouteApp["put"];
  patch: RouteApp["patch"];
  delete: RouteApp["delete"];
  /** Starts the HTTP server; returns its address. */
  listen(options: { host: string; port: number }): Promise<string>;
  /** Stops new requests, runs the close hooks (live streams end), then stops the server. */
  close(): Promise<void>;
}

/** Fastify's default, kept: longer than the proxy's idle time, so it never reuses a closed connection. */
const KEEP_ALIVE_TIMEOUT_MS = 72_000;
/** How long close() waits for open requests before cutting them. */
const CLOSE_GRACE_MS = 10_000;

export async function buildApp(deps: AppDeps): Promise<ApiApp> {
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

  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.set("trust proxy", env.TRUST_PROXY);
  app.set("query parser", "simple");

  const inject = createInject((req, res) => app(req as express.Request, res as express.Response));
  const shared: RouterShared = {
    bodyLimit: env.BODY_LIMIT_BYTES,
    rateLimit: {
      max: env.RATE_LIMIT_MAX,
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      allowList: (req) => req.url === `${API_PREFIX}/health`,
    },
    routes: [],
    closers: [],
    onRoute: deps.onRoute,
    inject,
    log: deps.logger,
  };
  const limiter = sharedLimiter(shared);

  let closing = false;
  app.use(prepareRequest(deps.logger, genRequestId));
  app.use(requestContext);
  app.use((_req, res, next) => {
    if (!closing) return next();
    // As Fastify did while closing: tell keep-alive clients to reconnect elsewhere.
    res.setHeader("connection", "close");
    next(new HttpError(503, "Service Unavailable"));
  });

  // The docs UI (development only) needs inline scripts; JSON responses don't need a CSP.
  app.use(helmet({ contentSecurityPolicy: env.ENABLE_API_DOCS ? false : undefined }));
  const publicPrefix = `${API_PREFIX}/public/`;
  app.use(
    cors((url) =>
      // The public website form may be posted from customer websites (no cookies);
      // the allowed domains of each site key are checked by the route itself.
      url.startsWith(publicPrefix)
        ? { allowOrigin: () => true, credentials: false, methods: "GET, POST" }
        : {
            // Same-origin requests and tools such as curl send no Origin header.
            allowOrigin: (origin) => !origin || env.CORS_ORIGINS.includes(origin),
            credentials: true,
            methods: "GET,HEAD,POST",
            exposedHeaders: "x-request-id",
          },
    ),
  );
  // A preflight CORS did not answer has no route (Express would answer it with 200).
  app.use((req, res, next) => (req.method === "OPTIONS" ? notFound(req, res, next) : next()));

  app.use(
    csrf({
      secret: env.SESSION_SECRET,
      secureCookie: env.COOKIE_SECURE,
      // Public widget/form routes (no cookies) and the voice gateway (service token) skip CSRF.
      exemptPrefixes: [publicPrefix, `${API_PREFIX}/internal/`],
    }),
  );
  app.use(session(ctx));

  const pending: PendingRoute[] = [];
  await mountRoutes(
    pending,
    shared,
    API_PREFIX,
    limiter,
    healthRoutes({ db: deps.db, storage: deps.storage, version: deps.version ?? "0.0.0" }),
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
    await mountRoutes(pending, shared, API_PREFIX, limiter, routes(ctx));
  }

  if (env.ENABLE_API_DOCS) {
    const version = deps.version ?? "0.0.0";
    let doc: ReturnType<typeof openApiDocument> | null = null;
    // Built on first use, so it lists every route (the same document as /api/docs/json).
    const document = () => (doc ??= openApiDocument(shared.routes, version));
    app.get("/api/docs/json", limiter, (_req, res) => {
      res.json(document());
    });
    app.use(
      "/api/docs",
      limiter,
      swaggerUi.serve,
      swaggerUi.setup(undefined, { swaggerOptions: { url: "/api/docs/json" } }),
    );
  }

  app.use(installRoutes(pending));
  const late = lateRoutes(shared, limiter);
  app.use(late.router);
  app.use(notFound);
  app.use(errorHandler);

  let server: Server | null = null;
  return {
    express: app,
    log: deps.logger,
    inject,
    get: late.app.get,
    post: late.app.post,
    put: late.app.put,
    patch: late.app.patch,
    delete: late.app.delete,
    async listen({ host, port }) {
      server = createServer(app);
      server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
      const s = server;
      await new Promise<void>((resolve, reject) => {
        s.once("error", reject);
        s.listen(port, host, () => {
          s.off("error", reject);
          resolve();
        });
      });
      const address = s.address() as AddressInfo;
      const url = `http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}`;
      deps.logger.info(`Server listening at ${url}`);
      return url;
    },
    async close() {
      if (closing) return;
      closing = true;
      // Route modules first (live streams end and leave the bus), then the bus itself;
      // a failing hook stops no other.
      for (const close of [...shared.closers, () => ctx.bus.close()]) {
        try {
          await close();
        } catch (err) {
          deps.logger.error({ err }, "close hook failed");
        }
      }
      const s = server;
      if (!s) return;
      await new Promise<void>((resolve) => {
        const force = setTimeout(() => s.closeAllConnections(), CLOSE_GRACE_MS);
        force.unref();
        s.close(() => {
          clearTimeout(force);
          resolve();
        });
        s.closeIdleConnections();
      });
    },
  };
}
