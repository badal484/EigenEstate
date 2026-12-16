import type { IncomingMessage } from "node:http";
import busboy from "busboy";
import { HttpError } from "./errors.ts";

/**
 * File uploads (multipart/form-data), read with busboy. A route asks for them with
 * `req.file()` (the first file) or `req.parts()` (every field and file, in order).
 * Limits: by default one file of at most 1 MB; a route passes its own limits.
 */
export interface MultipartLimits {
  fileSize?: number;
  files?: number;
  fields?: number;
  fieldSize?: number;
  parts?: number;
}

export interface MultipartField {
  type: "field";
  fieldname: string;
  value: string;
  valueTruncated: boolean;
}

export interface MultipartFile {
  type: "file";
  fieldname: string;
  filename: string;
  mimetype: string;
  encoding: string;
  /** Fields of the same form, by name. */
  fields: Record<string, MultipartField | undefined>;
  /** `truncated` is true when the file was larger than the limit. */
  file: { truncated: boolean; bytesRead: number };
  /** The file's bytes; refuses (413) a file larger than the limit. */
  toBuffer(): Promise<Buffer>;
}

export type MultipartPart = MultipartField | MultipartFile;

export const DEFAULT_MULTIPART_LIMITS: MultipartLimits = { fileSize: 1_000_000, files: 1 };

const tooLarge = () => new HttpError(413, "request file too large");

export function isMultipart(req: IncomingMessage): boolean {
  return /^multipart\/form-data/i.test(req.headers["content-type"] ?? "");
}

/** Reads the whole form. Files over the size limit are kept short and marked truncated. */
export function readMultipart(
  req: IncomingMessage,
  limits: MultipartLimits,
): Promise<{ parts: MultipartPart[]; overLimit: HttpError | null }> {
  if (!isMultipart(req)) return Promise.reject(new HttpError(406, "the request is not multipart"));
  return new Promise((resolve, reject) => {
    const parts: MultipartPart[] = [];
    const fields: Record<string, MultipartField | undefined> = {};
    const pending: Promise<void>[] = [];
    let overLimit: HttpError | null = null;
    let bb: busboy.Busboy;
    try {
      bb = busboy({ headers: req.headers, limits });
    } catch (err) {
      reject(new HttpError(400, (err as Error).message));
      return;
    }
    bb.on("field", (name, value, info) => {
      const field: MultipartField = {
        type: "field",
        fieldname: name,
        value,
        valueTruncated: info.valueTruncated,
      };
      fields[name] = field;
      parts.push(field);
    });
    bb.on("file", (name, stream, info) => {
      const chunks: Buffer[] = [];
      const meta = { truncated: false, bytesRead: 0 };
      const file: MultipartFile = {
        type: "file",
        fieldname: name,
        filename: info.filename ?? "",
        mimetype: info.mimeType,
        encoding: info.encoding,
        fields,
        file: meta,
        toBuffer: async () => {
          if (meta.truncated) throw tooLarge();
          return Buffer.concat(chunks);
        },
      };
      parts.push(file);
      pending.push(
        new Promise((done, fail) => {
          stream.on("data", (c: Buffer) => {
            chunks.push(c);
            meta.bytesRead += c.length;
          });
          stream.on("limit", () => {
            meta.truncated = true;
          });
          stream.on("end", () => done());
          stream.on("error", fail);
        }),
      );
    });
    bb.on("filesLimit", () => (overLimit ??= new HttpError(413, "reach files limit")));
    bb.on("fieldsLimit", () => (overLimit ??= new HttpError(413, "reach fields limit")));
    bb.on("partsLimit", () => (overLimit ??= new HttpError(413, "reach parts limit")));
    bb.on("error", (err) => reject(new HttpError(400, (err as Error).message)));
    bb.on("close", () => {
      Promise.all(pending).then(() => resolve({ parts, overLimit }), reject);
    });
    req.on("error", reject);
    req.pipe(bb);
  });
}

/** `req.file()` and `req.parts()` for one request (the body can only be read once). */
export function multipartAccessors(req: IncomingMessage) {
  let read: ReturnType<typeof readMultipart> | null = null;
  const load = (limits?: MultipartLimits) =>
    (read ??= readMultipart(req, { ...DEFAULT_MULTIPART_LIMITS, ...limits }));
  return {
    async file(options?: { limits?: MultipartLimits }) {
      const { parts } = await load(options?.limits);
      return parts.find((p): p is MultipartFile => p.type === "file");
    },
    parts(options?: { limits?: MultipartLimits }): AsyncIterable<MultipartPart> {
      return {
        async *[Symbol.asyncIterator]() {
          const { parts, overLimit } = await load(options?.limits);
          yield* parts;
          if (overLimit) throw overLimit;
        },
      };
    },
  };
}
