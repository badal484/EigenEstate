import {
  API_PREFIX,
  type ApiErrorBody,
  healthResponseSchema,
  type HealthResponse,
} from "@eigen/shared";
import { currentLocale } from "../i18n/index.ts";

/** An error returned by the API in the standard shape. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Calls the API in the user's language; throws ApiError for error responses. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("accept-language", currentLocale());
  const res = await fetch(`${API_PREFIX}${path}`, { ...init, headers });
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const err = (body as ApiErrorBody | undefined)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? "INTERNAL",
      err?.message ?? res.statusText,
      err?.requestId,
    );
  }
  return body;
}

export async function getHealth(): Promise<HealthResponse> {
  return healthResponseSchema.parse(await apiFetch("/health"));
}
