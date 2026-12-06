/** Before the audit (servers running, database freshly seeded): the platform admin. */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { createPlatformAdmin } from "../helpers.ts";
import { EMAIL_DIR, REPO_ROOT } from "../env.ts";
import { PLATFORM_ADMIN } from "./people.ts";

export default async function globalSetup() {
  await rm(EMAIL_DIR, { recursive: true, force: true });
  await rm(join(REPO_ROOT, "docs/qa/.raw"), { recursive: true, force: true });
  // Safe to repeat: an existing account is simply made staff again.
  for (const vp of ["desktop", "tablet", "phone"]) {
    await createPlatformAdmin({
      name: PLATFORM_ADMIN.name,
      email: `platform-${vp}@eigenestate.example.com`,
    });
  }
}
