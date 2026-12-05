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
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const CSRF_COOKIE = "eigen_csrf";

function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

let csrfRequest: Promise<string> | undefined;

/** The CSRF token (from its cookie, or fetched once). Sent as a header on every change. */
async function csrfToken(): Promise<string> {
  const fromCookie = readCookie(CSRF_COOKIE);
  if (fromCookie) return decodeURIComponent(fromCookie);
  csrfRequest ??= fetch(`${API_PREFIX}/auth/csrf`, { credentials: "same-origin" })
    .then((r) => r.json() as Promise<{ csrfToken: string }>)
    // The cookie is what the API compares with; prefer it if the browser stored one.
    .then((b) => {
      const stored = readCookie(CSRF_COOKIE);
      return stored ? decodeURIComponent(stored) : b.csrfToken;
    })
    .finally(() => {
      csrfRequest = undefined;
    });
  return csrfRequest;
}

/** Called when the API says the session ended (set by the session provider). */
let onSessionEnded: (() => void) | undefined;
export function setSessionEndedHandler(fn: (() => void) | undefined) {
  onSessionEnded = fn;
}

/** Calls the API in the user's language; throws ApiError for error responses. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("accept-language", currentLocale());
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") headers.set("x-csrf-token", await csrfToken());
  const res = await fetch(`${API_PREFIX}${path}`, { credentials: "same-origin", ...init, headers });
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const err = (body as ApiErrorBody | undefined)?.error;
    const error = new ApiError(
      res.status,
      err?.code ?? "INTERNAL",
      err?.message ?? res.statusText,
      err?.requestId,
      err?.details,
    );
    if (error.code === "SESSION_EXPIRED" && path !== "/auth/session") onSessionEnded?.();
    throw error;
  }
  return body;
}

const send = (method: string) => (path: string, body?: unknown) =>
  apiFetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Small typed helpers. Responses are trusted to match the shared schemas. */
export const api = {
  get: <T>(path: string) => apiFetch(path) as Promise<T>,
  post: <T = unknown>(path: string, body?: unknown) => send("POST")(path, body ?? {}) as Promise<T>,
  put: <T = unknown>(path: string, body?: unknown) => send("PUT")(path, body ?? {}) as Promise<T>,
  patch: <T = unknown>(path: string, body?: unknown) =>
    send("PATCH")(path, body ?? {}) as Promise<T>,
  delete: <T = unknown>(path: string) => send("DELETE")(path) as Promise<T>,
  upload: <T = unknown>(path: string, form: FormData) =>
    apiFetch(path, { method: "POST", body: form }) as Promise<T>,
  /** POSTs and returns the response as a file (for downloads such as the evidence pack). */
  download: async (path: string, body: unknown = {}): Promise<Blob> => {
    const res = await fetch(`${API_PREFIX}${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        "accept-language": currentLocale(),
        "x-csrf-token": await csrfToken(),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = ((await res.json().catch(() => undefined)) as ApiErrorBody | undefined)?.error;
      throw new ApiError(res.status, err?.code ?? "INTERNAL", err?.message ?? res.statusText);
    }
    return res.blob();
  },
};

export async function getHealth(): Promise<HealthResponse> {
  return healthResponseSchema.parse(await apiFetch("/health"));
}

/** Reads a one-time link secret from the address (#token=...) and removes it from the bar. */
export function takeLinkToken(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = params.get("token");
  if (token) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return token;
}
