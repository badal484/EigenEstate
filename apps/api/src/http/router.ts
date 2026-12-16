import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { rateLimit } from "express-rate-limit";
import type { z } from "zod";
import type { Logger } from "@eigen/shared/node";
import { defaultParsers, parseBody } from "./body.ts";
import { HttpError, ValidationError } from "./errors.ts";
import { replyOf } from "./request.ts";
import type {
  ApiRequest,
  BodyParser,
  Handler,
  InjectFn,
  RouteApp,
  RouteOptions,
  RoutePlugin,
  RouteSchema,
} from "./types.ts";

export interface RegisteredRoute {
  method: string;
  url: string;
  schema: RouteSchema | undefined;
}

/** What every route module shares: limits, the route list (for docs) and close hooks. */
export interface RouterShared {
  bodyLimit: number;
  rateLimit: { max: number; windowMs: number; allowList: (req: Request) => boolean };
  routes: RegisteredRoute[];
  closers: Array<() => Promise<void> | void>;
  onRoute?: (route: { method: string; url: string; handlerSource: string }) => void;
  inject: InjectFn;
  log: Logger;
}

const METHODS = ["get", "post", "put", "patch", "delete"] as const;
type Method = (typeof METHODS)[number];

function limiter(max: number, windowMs: number, skip?: (req: Request) => boolean): RequestHandler {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: false,
    legacyHeaders: true,
    keyGenerator: (req) => req.ip ?? "unknown",
    skip,
    validate: false,
    handler: (_req, _res, next) => next(new HttpError(429, "Rate limit exceeded")),
  });
}

function check<T extends z.ZodType>(
  part: ValidationError["part"],
  schema: T | undefined,
  value: unknown,
): unknown {
  if (!schema) return value;
  const result = schema.safeParse(value);
  if (!result.success) throw ValidationError.from(part, result.error);
  return result.data;
}

/** Replaces a request property Express defines as a getter (query) or sets per layer. */
function setOwn(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    configurable: true,
    enumerable: true,
  });
}

/** Where a route module's routes go: an Express router now, or a list sorted later. */
export type RouteTarget = (method: Method, url: string, handlers: RequestHandler[]) => void;

/**
 * Creates the routes of one module. Each module gets its own body parsers (like a Fastify
 * plugin scope): a module that keeps raw bytes for signature checks changes only its own
 * routes.
 */
export function createRouteApp(
  shared: RouterShared,
  prefix: string,
  globalLimiter: RequestHandler,
  target: RouteTarget,
): RouteApp {
  const parsers = defaultParsers();

  function add<S extends RouteSchema>(
    method: (typeof METHODS)[number],
    url: string,
    optionsOrHandler: RouteOptions<S> | Handler<S>,
    maybeHandler?: Handler<S>,
  ) {
    const options: RouteOptions<S> = typeof optionsOrHandler === "function" ? {} : optionsOrHandler;
    const handler = (typeof optionsOrHandler === "function" ? optionsOrHandler : maybeHandler)!;
    const fullUrl = `${prefix}${url}`;
    const schema = options.schema;
    shared.routes.push({ method: method.toUpperCase(), url: fullUrl, schema });
    shared.onRoute?.({
      method: method.toUpperCase(),
      url: fullUrl,
      handlerSource: handler.toString(),
    });
    const own = options.config?.rateLimit;
    const limit = own ? limiter(own.max, own.timeWindow) : globalLimiter;

    const run = async (expressReq: Request, res: Response) => {
      const req = expressReq as unknown as ApiRequest<S>;
      const reply = replyOf(expressReq);
      reply.responseSchemas = schema?.response;
      reply.routeUrl = fullUrl;
      req.routeOptions = { url: fullUrl };
      setOwn(req, "params", check("params", schema?.params, { ...expressReq.params }));
      const body = await parseBody(req as ApiRequest, parsers, shared.bodyLimit, options.bodyLimit);
      setOwn(req, "body", check("body", schema?.body, body));
      setOwn(req, "query", check("querystring", schema?.querystring, { ...expressReq.query }));
      check("headers", schema?.headers, req.headers);

      const result = await handler(req, reply);
      if (reply.hijacked || reply.sent || res.headersSent) return;
      if (result === reply) return;
      if (result === undefined) {
        if (reply.statusCode === 204) {
          reply.send();
          return;
        }
        throw new Error(`Handler of ${method.toUpperCase()} ${fullUrl} returned nothing`);
      }
      reply.send(result);
    };

    target(method, fullUrl, [
      limit,
      (req: Request, res: Response, next: NextFunction) => {
        run(req, res).catch(next);
      },
    ]);
  }

  const app = {} as RouteApp;
  for (const m of METHODS) {
    (app as unknown as Record<string, unknown>)[m] = (
      url: string,
      o: RouteOptions | Handler<RouteSchema>,
      h?: Handler<RouteSchema>,
    ) => add(m, url, o, h);
  }
  app.addContentTypeParser = (types, opts, parse) => {
    const parser: BodyParser = {
      parseAs: opts.parseAs,
      bodyLimit: opts.bodyLimit,
      parse: (req, body) => {
        let out: unknown;
        let failure: Error | null = null;
        parse(req, body, (err, value) => {
          failure = err;
          out = value;
        });
        if (failure) throw failure;
        return out;
      },
    };
    for (const t of types) parsers.set(t.toLowerCase(), parser);
  };
  app.removeContentTypeParser = (types) => {
    for (const t of types) parsers.delete(t.toLowerCase());
  };
  app.addHook = (_name, fn) => {
    shared.closers.push(fn);
  };
  app.inject = (o) => shared.inject(o);
  app.log = shared.log;
  return app;
}

/** A route waiting to be installed (see `installRoutes`). */
export interface PendingRoute {
  method: Method;
  url: string;
  handlers: RequestHandler[];
}

/** Registers one route module under the API prefix (installed later by `installRoutes`). */
export async function mountRoutes(
  pending: PendingRoute[],
  shared: RouterShared,
  prefix: string,
  globalLimiter: RequestHandler,
  plugin: RoutePlugin,
) {
  const app = createRouteApp(shared, prefix, globalLimiter, (method, url, handlers) =>
    pending.push({ method, url, handlers }),
  );
  await plugin(app);
}

/** 0 for a fixed segment, 1 for a parameter (":id"), 2 for a wildcard. */
function segmentKind(segment: string): number {
  if (segment.startsWith("*")) return 2;
  return segment.includes(":") ? 1 : 0;
}

/**
 * Fastify's router picks a fixed path segment before a parameter in the same place
 * ("/contacts/export" before "/contacts/:id"), whatever the order routes were added in.
 * Express takes the first route that matches, so the routes are added in that order:
 * segment by segment, fixed before parameter before wildcard. Ties keep their order.
 */
export function compareRoutes(a: string, b: string): number {
  const as = a.split("/");
  const bs = b.split("/");
  for (let i = 0; i < Math.min(as.length, bs.length); i++) {
    const kind = segmentKind(as[i]!) - segmentKind(bs[i]!);
    if (kind !== 0) return kind;
    // Two different fixed segments never match the same path: any fixed order will do.
    if (segmentKind(as[i]!) === 0 && as[i] !== bs[i]) return as[i]! < bs[i]! ? -1 : 1;
  }
  return as.length - bs.length;
}

/** Puts the collected routes on one Express router, in Fastify's order. */
export function installRoutes(pending: PendingRoute[]): Router {
  const router = Router({ caseSensitive: true, strict: true, mergeParams: false });
  const sorted = pending
    .map((route, index) => ({ route, index }))
    .sort((x, y) => compareRoutes(x.route.url, y.route.url) || x.index - y.index);
  for (const { route } of sorted) router[route.method](route.url, ...route.handlers);
  return router;
}

/** Routes added once the app is built (tests): straight onto their own router. */
export function lateRoutes(
  shared: RouterShared,
  globalLimiter: RequestHandler,
): { router: Router; app: RouteApp } {
  const router = Router({ caseSensitive: true, strict: true, mergeParams: false });
  const app = createRouteApp(shared, "", globalLimiter, (method, url, handlers) =>
    router[method](url, ...handlers),
  );
  return { router, app };
}

export function sharedLimiter(shared: RouterShared): RequestHandler {
  return limiter(shared.rateLimit.max, shared.rateLimit.windowMs, shared.rateLimit.allowList);
}
