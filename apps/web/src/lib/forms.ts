import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "./api.ts";

/**
 * Turns an error into a message for people. API messages already come in the
 * person's language; anything else (network down) gets a translated generic message.
 */
export function useErrorText() {
  const { t } = useTranslation();
  return (error: unknown): string => {
    if (error instanceof ApiError) return error.message;
    return t("errors.network");
  };
}

/** Runs a form action with a busy flag and a translated error message. */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<void>) {
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [details, setDetails] = useState<unknown>(null);
  const run = async (...args: A) => {
    setBusy(true);
    setError(null);
    setErrorCode(null);
    setDetails(null);
    try {
      await fn(...args);
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiError) {
        setErrorCode(e.code);
        setDetails(e.details);
      }
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, errorCode, details, setError };
}

/** Reads a dynamic translation key (e.g. a role or an audit action). */
export function useDynamicT() {
  const { t } = useTranslation();
  return (key: string, fallback?: string) =>
    (t as unknown as (k: string, o?: { defaultValue?: string }) => string)(key, {
      defaultValue: fallback ?? key,
    });
}
