import type { IncomingMessage, ServerResponse } from "node:http";
import lightMyRequest from "light-my-request";
import type { InjectFn, InjectOptions, InjectResponse } from "./types.ts";

/** Node classes Express keeps in its own request/response prototypes. */
const NODE_BASES = new Set([
  "Readable",
  "IncomingMessage",
  "ServerResponse",
  "OutgoingMessage",
  "Stream",
  "EventEmitter",
  "Object",
]);

/**
 * Express replaces the prototype of every request and response with its own (built on
 * IncomingMessage and ServerResponse). The in-memory request and response of light-my-request
 * keep their behaviour (writing the answer back to the caller) in their own prototypes, which
 * that swap would drop: the answer would vanish. So their methods are copied onto the objects
 * themselves first, where the swap cannot reach them.
 */
export function pinOwnMethods(obj: object) {
  const descriptors = new Map<string, PropertyDescriptor>();
  let proto: { constructor: { name: string } } | null = Object.getPrototypeOf(obj);
  while (proto && !NODE_BASES.has(proto.constructor.name)) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === "constructor" || descriptors.has(key)) continue;
      descriptors.set(key, Object.getOwnPropertyDescriptor(proto, key)!);
    }
    proto = Object.getPrototypeOf(proto);
  }
  for (const [key, descriptor] of descriptors) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) continue;
    Object.defineProperty(obj, key, { ...descriptor, configurable: true });
  }
}

/**
 * Sends requests through the app in memory (no network, no port), as Fastify's `inject` did:
 * used by the tests and by the text agent to reach the voice gateway.
 */
export function createInject(
  handle: (req: IncomingMessage, res: ServerResponse) => void,
): InjectFn {
  const dispatch = (req: IncomingMessage, res: ServerResponse) => {
    pinOwnMethods(req);
    pinOwnMethods(res);
    handle(req, res);
  };
  return async (options: InjectOptions | string): Promise<InjectResponse> => {
    const opts = typeof options === "string" ? { url: options } : options;
    const res = await lightMyRequest(dispatch, {
      method: (opts.method ?? "GET") as "GET",
      url: opts.url,
      headers: opts.headers as Record<string, string>,
      cookies: opts.cookies,
      payload: opts.payload as string,
      query: opts.query,
      remoteAddress: opts.remoteAddress,
    });
    return res as unknown as InjectResponse;
  };
}
