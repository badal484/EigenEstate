import type { Db } from "@eigen/db";
import type { ApiEnv } from "@eigen/shared";
import type { AttemptLimiter } from "./rate-limiter.ts";
import type { SecretBox } from "./security/secret-box.ts";
import type { Storage } from "./storage.ts";

/** Everything route handlers need, created once in buildApp. */
export interface AppContext {
  env: ApiEnv;
  db: Db;
  storage: Storage;
  /** Encrypts two-step secrets. */
  box: SecretBox;
  /** Sign-in/sign-up/reset attempts per IP address and per email (or person). */
  limiters: { ip: AttemptLimiter; email: AttemptLimiter; lead?: AttemptLimiter };
}
