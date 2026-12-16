import type { ErrorRequestHandler, RequestHandler } from "express";
import { CrmError } from "@eigen/db";
import {
  type ApiErrorBody,
  AppError,
  ERROR_HTTP_STATUS,
  ErrorCode,
  errorMessage,
} from "@eigen/shared";
import { captureException } from "@eigen/shared/node";
import { ValidationError } from "../http/errors.ts";
import type { Reply } from "../http/reply.ts";
import { replyOf } from "../http/request.ts";
import type { ApiRequest } from "../http/types.ts";

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return ErrorCode.BAD_REQUEST;
    case 401:
      return ErrorCode.UNAUTHENTICATED;
    case 403:
      return ErrorCode.FORBIDDEN;
    case 404:
      return ErrorCode.NOT_FOUND;
    case 409:
      return ErrorCode.CONFLICT;
    case 413:
      return ErrorCode.PAYLOAD_TOO_LARGE;
    case 429:
      return ErrorCode.RATE_LIMITED;
    case 503:
      return ErrorCode.NOT_READY;
    default:
      return status >= 400 && status < 500 ? ErrorCode.BAD_REQUEST : ErrorCode.INTERNAL;
  }
}

/**
 * Database refusals that are the caller's fault, not ours:
 * - a reference to a row the person cannot see (other company or outside their scope) -> 404
 * - a row-level-security refusal (writing a record outside their scope) -> 403
 * - a unique rule (e.g. two units with the same number) -> 409
 */
export function databaseErrorCode(error: unknown): ErrorCode | null {
  const e = error as { code?: string; message?: string; name?: string };
  if (!e || typeof e !== "object") return null;
  const msg = e.message ?? "";
  if (e.code === "P2025") return ErrorCode.NOT_FOUND;
  if (e.code === "P2003" || /violates foreign key constraint/.test(msg)) return ErrorCode.NOT_FOUND;
  if (e.code === "P2002" || /duplicate key value violates unique constraint/.test(msg)) {
    return ErrorCode.CONFLICT;
  }
  if (/row-level security policy/.test(msg)) return ErrorCode.FORBIDDEN;
  if (/violates check constraint/.test(msg)) return ErrorCode.VALIDATION_FAILED;
  return null;
}

function send(req: ApiRequest, reply: Reply, code: ErrorCode, details?: unknown) {
  const body: ApiErrorBody = {
    error: {
      code,
      message: errorMessage(code, req.locale ?? "en"),
      requestId: req.id,
      ...(details === undefined ? {} : { details }),
    },
  };
  // A schema of the route must not be applied to the error body.
  reply.responseSchemas = undefined;
  if (reply.sent || reply.raw.headersSent) {
    reply.raw.end();
    return reply;
  }
  return reply.status(ERROR_HTTP_STATUS[code]).send(body);
}

/**
 * One error format for everything:
 *   { error: { code, message, requestId, details? } }
 * `code` is stable; `message` is in the caller's language (English fallback).
 * Internal details (stack traces, SQL) are logged, never returned.
 */
export const notFound: RequestHandler = (expressReq) => {
  const req = expressReq as unknown as ApiRequest;
  send(req, replyOf(req), ErrorCode.NOT_FOUND);
};

export const errorHandler: ErrorRequestHandler = (error: Error, expressReq, _res, _next) => {
  const req = expressReq as unknown as ApiRequest;
  const reply = replyOf(req);
  if (error instanceof AppError) {
    if (ERROR_HTTP_STATUS[error.code] >= 500) req.log.error({ err: error }, "request failed");
    return void send(req, reply, error.code, error.details);
  }
  if (error instanceof CrmError) {
    return void send(req, reply, ErrorCode[error.code], error.details);
  }
  const dbCode = databaseErrorCode(error);
  if (dbCode) {
    req.log.info({ err: { message: error.message } }, "database refused the change");
    return void send(req, reply, dbCode);
  }
  if (error instanceof ValidationError) {
    return void send(req, reply, ErrorCode.VALIDATION_FAILED, error.issues);
  }
  // Our own HTTP errors carry `statusCode`; Express's (a URL that cannot be decoded) `status`.
  const withStatus = error as { statusCode?: unknown; status?: unknown };
  const status =
    typeof withStatus.statusCode === "number"
      ? withStatus.statusCode
      : typeof withStatus.status === "number"
        ? withStatus.status
        : 500;
  if (status >= 500) {
    req.log.error({ err: error }, "unhandled error");
    void captureException(error, { requestId: req.id, method: req.method, url: req.url });
    return void send(req, reply, ErrorCode.INTERNAL);
  }
  req.log.info(
    { err: { message: error.message, code: (error as { code?: unknown }).code } },
    "client error",
  );
  send(req, reply, codeForStatus(status));
};
