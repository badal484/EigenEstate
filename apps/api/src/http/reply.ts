import type { ServerResponse } from "node:http";
import { stringifySetCookie } from "cookie";
import type { z } from "zod";
import { ResponseValidationError } from "./errors.ts";

export interface CookieOptions {
  path?: string;
  domain?: string;
  /** Seconds. */
  maxAge?: number;
  expires?: Date;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none" | boolean;
}

interface Pending {
  name: string;
  value: string;
  opts: CookieOptions;
}

/**
 * The answer being built for one request. Handlers set the status, headers and cookies, then
 * return a value (or call `send`). Objects are checked against the route's response schema
 * for that status (unknown keys are dropped) and sent as JSON.
 */
export class Reply {
  /** True once the answer was written. */
  sent = false;
  /** True when the handler writes to `raw` itself (server-sent events). */
  hijacked = false;
  /** Response schemas of the matched route (set by the router). */
  responseSchemas: Record<string | number, z.ZodType> | undefined;
  /** Route pattern, for error messages. */
  routeUrl = "";
  /** Makes sure the browser has a CSRF cookie; returns its value (set by the CSRF middleware). */
  ensureCsrfCookie: () => string = () => {
    throw new Error("CSRF middleware not installed");
  };

  private readonly cookies = new Map<string, Pending>();

  constructor(
    readonly raw: ServerResponse,
    private readonly method: string,
  ) {}

  get statusCode(): number {
    return this.raw.statusCode;
  }
  set statusCode(code: number) {
    this.raw.statusCode = code;
  }

  status(code: number): this {
    this.raw.statusCode = code;
    return this;
  }
  code(code: number): this {
    return this.status(code);
  }

  header(name: string, value: string | number | string[]): this {
    this.raw.setHeader(name, value);
    return this;
  }
  getHeader(name: string) {
    return this.raw.getHeader(name);
  }
  removeHeader(name: string): this {
    this.raw.removeHeader(name);
    return this;
  }
  type(contentType: string): this {
    return this.header("content-type", contentType);
  }

  /** SameSite=Lax unless given; one cookie per name, domain and path (the last one wins). */
  setCookie(name: string, value: string, options: CookieOptions = {}): this {
    const opts: CookieOptions = { sameSite: "lax", ...options };
    this.cookies.set(`${name};${opts.domain};${opts.path || "/"}`, { name, value, opts });
    return this;
  }
  clearCookie(name: string, options: CookieOptions = {}): this {
    return this.setCookie(name, "", {
      path: "/",
      ...options,
      expires: new Date(0),
      maxAge: 0,
    });
  }

  redirect(url: string, code = 302): this {
    this.header("location", url).status(code);
    return this.send();
  }

  /** The handler takes over the raw response (it must end it). */
  hijack(): this {
    this.hijacked = true;
    return this;
  }

  send(payload?: unknown): this {
    if (this.hijacked) return this;
    if (this.sent || this.raw.headersSent) return this;
    let body: string | Buffer | undefined;
    const hasType = this.raw.hasHeader("content-type");
    if (payload === undefined) {
      body = undefined;
    } else if (Buffer.isBuffer(payload) || payload instanceof Uint8Array) {
      if (!hasType) this.type("application/octet-stream");
      body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    } else if (typeof payload === "string") {
      if (!hasType) this.type("text/plain; charset=utf-8");
      body = payload;
    } else if (isStream(payload)) {
      this.flushCookies();
      this.sent = true;
      payload.pipe(this.raw);
      return this;
    } else {
      body = this.serialize(payload);
      if (!hasType) this.type("application/json; charset=utf-8");
    }
    this.flushCookies();
    this.sent = true;
    if (body === undefined) {
      this.raw.end();
      return this;
    }
    this.raw.setHeader("content-length", Buffer.byteLength(body));
    if (this.method === "HEAD") this.raw.end();
    else this.raw.end(body);
    return this;
  }

  /** JSON for an object, checked against the response schema of the current status. */
  private serialize(payload: unknown): string {
    const schema = this.schemaFor(this.raw.statusCode);
    if (!schema) return JSON.stringify(payload);
    const result = schema.safeParse(payload);
    if (!result.success) {
      throw new ResponseValidationError(this.method, this.routeUrl, result.error);
    }
    return JSON.stringify(result.data);
  }

  private schemaFor(status: number): z.ZodType | undefined {
    const all = this.responseSchemas;
    if (!all) return undefined;
    return (
      all[status] ?? all[String(status)] ?? all[`${Math.floor(status / 100)}xx`] ?? all.default
    );
  }

  private flushCookies() {
    if (!this.cookies.size) return;
    const existing = this.raw.getHeader("set-cookie");
    const list: string[] =
      existing === undefined ? [] : Array.isArray(existing) ? [...existing] : [String(existing)];
    for (const c of this.cookies.values()) {
      list.push(stringifySetCookie({ name: c.name, value: c.value, ...c.opts }));
    }
    this.cookies.clear();
    this.raw.setHeader("set-cookie", list.length === 1 ? list[0]! : list);
  }
}

function isStream(v: unknown): v is NodeJS.ReadableStream {
  return !!v && typeof (v as { pipe?: unknown }).pipe === "function";
}
