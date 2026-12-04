import fp from "fastify-plugin";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import {
  type ApiErrorBody,
  AppError,
  ERROR_HTTP_STATUS,
  ErrorCode,
  errorMessage,
} from "@eigen/shared";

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
      return send(req, reply, ErrorCode.INTERNAL);
    }
    req.log.info(
      { err: { message: error.message, code: (error as FastifyError).code } },
      "client error",
    );
    return send(req, reply, codeForStatus(status));
  });
});
