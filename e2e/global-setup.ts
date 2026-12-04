import { rm } from "node:fs/promises";
import { EMAIL_DIR, MAILPIT_URL } from "./env.ts";

/** Starts every run with an empty inbox. (The database is reset by `pnpm test:e2e`.) */
export default async function globalSetup() {
  await rm(EMAIL_DIR, { recursive: true, force: true });
  if (MAILPIT_URL) await fetch(`${MAILPIT_URL}/api/v1/messages`, { method: "DELETE" });
}
