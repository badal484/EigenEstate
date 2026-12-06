import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { API_PREFIX, GOOGLE_SIGN_IN_PROBLEMS, type GoogleSignInProblem } from "@eigen/shared";
import { Alert, Button } from "../ui/index.ts";

/** The address that starts Google sign-in (the API sends the browser on to Google). */
export function googleStartUrl(options: {
  intent: "login" | "signup";
  next?: string | null;
  locale?: string;
  termsAccepted?: boolean;
}): string {
  const query = new URLSearchParams({ intent: options.intent });
  if (options.termsAccepted) query.set("terms", "accepted");
  if (options.locale) query.set("locale", options.locale);
  if (options.next) query.set("next", options.next);
  return `${API_PREFIX}/auth/google/start?${query.toString()}`;
}

/** Leaves the app for Google (a full-page move, not a fetch). An object so tests can watch it. */
export const googleNavigation = {
  go(url: string) {
    window.location.assign(url);
  },
};

/** "Continue with Google": a full-page move to Google (not a fetch). */
export function GoogleButton({
  url,
  label,
  disabled,
  onBlocked,
}: {
  url: string;
  label: string;
  disabled?: boolean;
  /** Called instead of leaving the page while `disabled` (for example to explain why). */
  onBlocked?: () => void;
}) {
  return (
    <Button
      data-testid="google-sign-in"
      variant="secondary"
      size="lg"
      aria-disabled={disabled || undefined}
      onClick={() => (disabled ? onBlocked?.() : googleNavigation.go(url))}
    >
      <GoogleMark />
      {label}
    </Button>
  );
}

/** A plain outline "G" in the current ink (the official coloured mark needs Google's own colours). */
function GoogleMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="mr-2 size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M20.5 12a8.5 8.5 0 1 1-2.49-6.01" />
      <path d="M20.5 12H12.5" />
    </svg>
  );
}

/** Why the last Google sign-in did not finish (from "?error=" set by the API), if any. */
export function GoogleProblem() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const code = params.get("error");
  if (!code || !(GOOGLE_SIGN_IN_PROBLEMS as readonly string[]).includes(code)) return null;
  return (
    <Alert tone="error" data-testid="google-problem">
      {t(`auth.google.problems.${code as GoogleSignInProblem}`)}
    </Alert>
  );
}
