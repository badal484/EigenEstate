import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import type { z } from "zod";
import type { Locale } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import type { Auth } from "../lib/auth.ts";
import type { MultipartFile, MultipartLimits, MultipartPart } from "./multipart.ts";
import type { Reply } from "./reply.ts";

/**
 * What a route declares: Zod schemas for what it accepts and returns, plus the words shown in
 * the API docs. Requests are checked against `params`, `querystring`, `headers` and `body`
 * before the handler runs; the answer is checked (and trimmed) against `response`.
 */
export interface RouteSchema {
  tags?: string[];
  summary?: string;
  description?: string;
  /** Content types the route reads (docs only, e.g. multipart/form-data). */
  consumes?: string[];
  /** Leave the route out of the API docs. */
  hide?: boolean;
  params?: z.ZodType;
  querystring?: z.ZodType;
  headers?: z.ZodType;
  body?: z.ZodType;
  /** By status code ("200", 201, "2xx" or "default"). */
  response?: Record<string | number, z.ZodType>;
}

export interface RouteOptions<S extends RouteSchema = RouteSchema> {
  schema?: S;
  /** A route's own request limit, instead of the shared one. */
  config?: { rateLimit?: { max: number; timeWindow: number } };
  /** A larger body limit for this route only (bytes). */
  bodyLimit?: number;
}

type Out<S, K extends keyof RouteSchema> =
  S extends Record<K, infer T> ? (T extends z.ZodType ? z.output<T> : unknown) : unknown;

/** What a handler may return: the input of any of its response schemas, or the reply. */
export type HandlerResult<S extends RouteSchema> = S extends {
  response: infer R extends Record<string | number, z.ZodType>;
}
  ? z.input<R[keyof R]> | Reply | void
  : unknown;

/**
 * The request a handler sees: an Express request whose params, query and body are the values
 * checked by the route's schemas, plus the request id, its logger and the signed-in person.
 */
export interface ApiRequest<S extends RouteSchema = RouteSchema> {
  /** X-Request-Id (kept from the caller when it looks safe, else a new UUID). */
  id: string;
  method: string;
  /** Path and query string, as received. */
  url: string;
  ip: string;
  headers: IncomingHttpHeaders;
  cookies: Record<string, string | undefined>;
  params: Out<S, "params">;
  query: Out<S, "querystring">;
  body: Out<S, "body">;
  /** The underlying Node request (for streams such as server-sent events). */
  raw: IncomingMessage;
  /** The matched route pattern, e.g. /api/v1/contacts/:id. */
  routeOptions: { url: string | undefined };
  log: Logger;
  /** Language for messages in this response. */
  locale: Locale;
  /** OpenTelemetry trace id linked to X-Request-Id. */
  traceId: string;
  startMs: number;
  /** The signed-in person (session middleware). */
  auth: Auth | null;
  /** Why there is no auth although a cookie was sent. */
  authProblem: "EXPIRED" | null;
  /** The first uploaded file of a multipart/form-data request, with the fields before it. */
  file(options?: { limits?: MultipartLimits }): Promise<MultipartFile | undefined>;
  /** Every field and file of a multipart/form-data request, in order. */
  parts(options?: { limits?: MultipartLimits }): AsyncIterable<MultipartPart>;
}

export type Handler<S extends RouteSchema> = (
  req: ApiRequest<S>,
  reply: Reply,
) => Promise<HandlerResult<S>> | HandlerResult<S>;

type Route = <const S extends RouteSchema>(
  url: string,
  options: RouteOptions<S>,
  handler: Handler<S>,
) => void;
type RouteNoOptions = (url: string, handler: Handler<RouteSchema>) => void;

/** How a request body of some content type becomes `req.body`. */
export interface BodyParser {
  /** "buffer": the exact bytes (for signature checks); "string": text. */
  parseAs: "buffer" | "string";
  bodyLimit?: number;
  parse: (req: ApiRequest, body: Buffer | string) => unknown;
}

/**
 * What a route module receives. Each module gets its own instance, so body parsers it adds
 * (for example "keep the raw bytes" for signed webhooks) apply to its own routes only.
 */
export interface RouteApp {
  get: Route & RouteNoOptions;
  post: Route & RouteNoOptions;
  put: Route & RouteNoOptions;
  patch: Route & RouteNoOptions;
  delete: Route & RouteNoOptions;
  addContentTypeParser(
    types: string[],
    options: { parseAs: "buffer" | "string"; bodyLimit?: number },
    parse: (
      req: ApiRequest,
      body: Buffer | string,
      done: (err: Error | null, body?: unknown) => void,
    ) => void,
  ): void;
  removeContentTypeParser(types: string[]): void;
  /** Runs when the app closes (stop timers, close streams). */
  addHook(name: "onClose", fn: () => Promise<void> | void): void;
  /** The app's logger (no request id). */
  log: Logger;
  /**
   * Sends a request through the whole app in memory (no network), as a test or a built-in
   * client would. Used by the text agent to reach the voice gateway.
   */
  inject: InjectFn;
}

/** A route module: registers its routes on the app it is given. */
export type RoutePlugin = (app: RouteApp) => Promise<void> | void;

export type InjectFn = (options: InjectOptions | string) => Promise<InjectResponse>;

export interface InjectOptions {
  method?: string;
  url: string;
  headers?: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string>;
  payload?: unknown;
  query?: Record<string, string | string[]>;
  remoteAddress?: string;
}

export interface InjectResponse {
  statusCode: number;
  headers: Record<string, string | string[] | number | undefined>;
  body: string;
  rawPayload: Buffer;
  payload: string;
  cookies: Array<{
    name: string;
    value: string;
    path?: string;
    domain?: string;
    expires?: Date;
    maxAge?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: string;
  }>;
  json<T = any>(): T; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export type RawResponse = ServerResponse;
