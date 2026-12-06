/**
 * `pnpm audit:app` step 1 (before any server starts): wipe and re-create the TEST database and
 * load the demo data (every role, every module). Set AUDIT_SKIP_RESET=1 to keep the data.
 */
import { execSync } from "node:child_process";
import { REPO_ROOT, serverEnv } from "../env.ts";

if (process.env.AUDIT_SKIP_RESET !== "1") {
  const env = { ...process.env, ...serverEnv };
  const run = (cmd: string) => execSync(cmd, { cwd: REPO_ROOT, env, stdio: "inherit" });
  run("pnpm db:test:prepare");
  run("pnpm db:seed");
}
