import type { IncomingMessage } from "node:http";
import { HttpError } from "./errors.ts";
import { isMultipart } from "./multipart.ts";
import type { ApiRequest, BodyParser } from "./types.ts";

/** Methods whose body is never read. */
const BODYLESS = new Set(["GET", "HEAD", "TRACE"]);

/** Media type without parameters, lower case ("application/json; charset=utf-8" -> "application/json"). */
export function mediaType(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  return header.split(";")[0]!.trim().toLowerCase();
}

/** JSON that cannot change object prototypes ("__proto__" and "constructor.prototype" refused). */
export function safeJsonParse(text: string): unknown {
  return JSON.parse(text, (key, value) => {
    if (key === "__proto__")
      throw new HttpError(400, "Object contains forbidden prototype property");
    if (key === "constructor" && value && typeof value === "object" && "prototype" in value) {
      throw new HttpError(400, "Object contains forbidden prototype property");
    }
    return value;
  });
}

/** The default parsers: JSON and plain text. Route modules may replace or add their own. */
export function defaultParsers(): Map<string, BodyParser> {
  return new Map<string, BodyParser>([
    [
      "application/json",
      {
        parseAs: "string",
        parse: (_req, body) => {
          const text = body as string;
          if (text === "")
            throw new HttpError(
              400,
              "Body cannot be empty when content-type is set to 'application/json'",
            );
          try {
            return safeJsonParse(text);
          } catch (err) {
            if (err instanceof HttpError) throw err;
            throw new HttpError(400, (err as Error).message);
          }
        },
      },
    ],
    ["text/plain", { parseAs: "string", parse: (_req, body) => body }],
  ]);
}

/** Reads the whole body, refusing (413) more than `limit` bytes. */
export function readRaw(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (!Number.isNaN(declared) && declared > limit) {
      req.resume();
      reject(new HttpError(413, "Request body is too large"));
      return;
    }
    const chunks: Buffer[] = [];
    let received = 0;
    let failed = false;
    req.on("data", (chunk: Buffer) => {
      if (failed) return;
      received += chunk.length;
      if (received > limit) {
        failed = true;
        reject(new HttpError(413, "Request body is too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
      if (!Number.isNaN(declared) && declared !== received) {
        reject(new HttpError(400, "Request body size did not match Content-Length"));
        return;
      }
      resolve(Buffer.concat(chunks, received));
    });
    req.on("error", (err) => {
      if (!failed) reject(new HttpError(400, err.message));
    });
  });
}

/**
 * Turns the request body into `req.body` with the parser for its content type:
 * no body -> undefined; multipart -> left for `req.file()`; unknown type -> 415.
 */
export async function parseBody(
  req: ApiRequest,
  parsers: Map<string, BodyParser>,
  defaultLimit: number,
  routeLimit?: number,
): Promise<unknown> {
  const raw = req.raw;
  if (BODYLESS.has(req.method)) return undefined;
  const ctHeader = raw.headers["content-type"];
  if (ctHeader === undefined) {
    const length = raw.headers["content-length"];
    const chunked = raw.headers["transfer-encoding"] !== undefined;
    if (!chunked && (length === undefined || length === "0")) return undefined;
    throw new HttpError(415, "Unsupported Media Type");
  }
  if (isMultipart(raw)) return undefined;
  const type = mediaType(ctHeader)!;
  const parser = parsers.get(type);
  if (!parser) throw new HttpError(415, `Unsupported Media Type: ${type}`);
  const bytes = await readRaw(raw, routeLimit ?? parser.bodyLimit ?? defaultLimit);
  return parser.parse(req, parser.parseAs === "buffer" ? bytes : bytes.toString("utf8"));
}
