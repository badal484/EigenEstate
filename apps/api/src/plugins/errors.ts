import fp from "fastify-plugin";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { CrmError } from "@eigen/db";
import {
  type ApiErrorBody,
  AppError,
  ERROR_HTTP_STATUS,
  ErrorCode,
  errorMessage,
} from "@eigen/shared";
import { captureException } from "@eigen/shared/node";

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

function send(req: FastifyRequest, reply: FastifyReply, code: ErrorCode, details?: unknown) {
  const body: ApiErrorBody = {
    error: {
      code,
      message: errorMessage(code, req.locale ?? "en"),
      requestId: req.id,
      ...(details === undefined ? {} : { details }),
    },
  };
  return reply.status(ERROR_HTTP_STATUS[code]).send(body);
}

/**
 * One error format for everything:
 *   { error: { code, message, requestId, details? } }
 * `code` is stable; `message` is in the caller's language (English fallback).
 * Internal details (stack traces, SQL) are logged, never returned.
 */
export const errorsPlugin = fp(async (app) => {
  app.setNotFoundHandler((req, reply) => send(req, reply, ErrorCode.NOT_FOUND));

  app.setErrorHandler((error: FastifyError | AppError | Error, req, reply) => {
    if (error instanceof AppError) {
      if (ERROR_HTTP_STATUS[error.code] >= 500) req.log.error({ err: error }, "request failed");
      return send(req, reply, error.code, error.details);
    }
    if (error instanceof CrmError) {
      return send(req, reply, ErrorCode[error.code], error.details);
    }
    const dbCode = databaseErrorCode(error);
    if (dbCode) {
      req.log.info({ err: { message: error.message } }, "database refused the change");
      return send(req, reply, dbCode);
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((v) => ({
        path: v.instancePath || v.params?.issue?.path?.join(".") || "",
        message: v.message,
      }));
      return send(req, reply, ErrorCode.VALIDATION_FAILED, details);
    }
    const status =
      "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
    if (status >= 500) {
      req.log.error({ err: error }, "unhandled error");
      void captureException(error, { requestId: req.id, method: req.method, url: req.url });
      return send(req, reply, ErrorCode.INTERNAL);
    }
    req.log.info(
      { err: { message: error.message, code: (error as FastifyError).code } },
      "client error",
    );
    return send(req, reply, codeForStatus(status));
  });
});
