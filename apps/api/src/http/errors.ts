import type { z } from "zod";

/** A plain HTTP problem (body too large, not JSON, ...); the error handler maps the status. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** A request part did not match the route's schema. */
export class ValidationError extends Error {
  readonly statusCode = 400;
  constructor(
    readonly part: "params" | "querystring" | "headers" | "body",
    readonly issues: Array<{ path: string; message: string }>,
  ) {
    super(`${part} is not valid`);
    this.name = "ValidationError";
  }

  static from(part: ValidationError["part"], error: z.ZodError): ValidationError {
    return new ValidationError(
      part,
      error.issues.map((i) => ({ path: `/${i.path.join("/")}`, message: i.message })),
    );
  }
}

/** The handler's answer did not match its response schema (our bug: answered as 500). */
export class ResponseValidationError extends Error {
  constructor(
    readonly method: string,
    readonly url: string,
    override readonly cause: z.ZodError,
  ) {
    super(`Response does not match the schema of ${method} ${url}`);
    this.name = "ResponseValidationError";
  }
}
