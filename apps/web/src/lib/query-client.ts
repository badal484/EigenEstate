import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api.ts";

/**
 * Retry only what can change on a second try: network trouble, a timeout, a server error or
 * "too many requests". A 4xx answer (not found, not allowed, invalid) stays the same, so the
 * page shows it at once instead of "Loading…" through three retries.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 3) return false;
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
    return error.status === 408 || error.status === 429;
  }
  return true;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: shouldRetry } },
  });
}
