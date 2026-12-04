import type { Locale } from "./locales.ts";
import { DEFAULT_LOCALE } from "./locales.ts";

/** Stable error codes. Clients rely on these; never rename one, only add. */
export const ErrorCode = {
  BAD_REQUEST: "BAD_REQUEST",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_READY: "NOT_READY",
  INTERNAL: "INTERNAL",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  NOT_READY: 503,
  INTERNAL: 500,
};

/** The one error shape every API error uses. */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: unknown;
  };
}

/** Throw this from application code; the API turns it into the standard error body. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  constructor(code: ErrorCode, options: { details?: unknown; cause?: unknown } = {}) {
    super(code, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.details = options.details;
  }
}

type Messages = Record<ErrorCode, string>;

const en: Messages = {
  BAD_REQUEST: "The request could not be understood.",
  VALIDATION_FAILED: "Some of the information sent is not valid.",
  UNAUTHENTICATED: "Please sign in to continue.",
  FORBIDDEN: "You do not have permission to do this.",
  NOT_FOUND: "We could not find what you were looking for.",
  CONFLICT: "This conflicts with existing data.",
  PAYLOAD_TOO_LARGE: "The request is too large.",
  RATE_LIMITED: "Too many requests. Please wait a moment and try again.",
  NOT_READY: "The service is starting up or temporarily unavailable.",
  INTERNAL: "Something went wrong on our side. Please try again.",
};

const hi: Messages = {
  BAD_REQUEST: "अनुरोध समझा नहीं जा सका।",
  VALIDATION_FAILED: "भेजी गई कुछ जानकारी मान्य नहीं है।",
  UNAUTHENTICATED: "जारी रखने के लिए कृपया साइन इन करें।",
  FORBIDDEN: "आपको यह करने की अनुमति नहीं है।",
  NOT_FOUND: "आप जो खोज रहे थे वह हमें नहीं मिला।",
  CONFLICT: "यह मौजूदा डेटा से टकराता है।",
  PAYLOAD_TOO_LARGE: "अनुरोध बहुत बड़ा है।",
  RATE_LIMITED: "बहुत अधिक अनुरोध। कृपया थोड़ी देर बाद फिर से प्रयास करें।",
  NOT_READY: "सेवा शुरू हो रही है या अस्थायी रूप से उपलब्ध नहीं है।",
  INTERNAL: "हमारी ओर से कुछ गलत हो गया। कृपया फिर से प्रयास करें।",
};

/**
 * API error messages per language. Languages not listed here (or codes missing
 * from a language) fall back to English.
 */
const ERROR_MESSAGES: Partial<Record<Locale, Partial<Messages>>> = { en, hi };

export function errorMessage(code: ErrorCode, locale: Locale): string {
  return ERROR_MESSAGES[locale]?.[code] ?? ERROR_MESSAGES[DEFAULT_LOCALE]?.[code] ?? en[code];
}
