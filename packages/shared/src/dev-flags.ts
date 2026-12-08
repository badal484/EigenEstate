/**
 * Local-testing switches. Each one is ignored when NODE_ENV is "production" (and the apps refuse
 * to start with it on in production), so it can never weaken a real deployment.
 */

/**
 * DEV_CALLS_ANY_HOUR=true lets "Call with AI" ring outside the 09:00-21:00 India calling window
 * on a developer's machine, to test calls to one's own phone at night. Only the time of day and
 * avoided days are lifted; consent, opt-out, suppression and DND still apply.
 */
export function devCallsAnyHour(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" && env.DEV_CALLS_ANY_HOUR === "true";
}

/** Throws when a local-testing switch is on in production (called when the apps start). */
export function assertNoDevFlagsInProduction(
  env: Record<string, string | undefined> = process.env,
): void {
  if (env.NODE_ENV === "production" && env.DEV_CALLS_ANY_HOUR === "true") {
    throw new Error("DEV_CALLS_ANY_HOUR must not be true in production");
  }
}
