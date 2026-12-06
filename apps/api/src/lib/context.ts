import type { AdvisorEngine, VoiceRooms } from "@eigen/agent";
import type { Db, EncryptionService } from "@eigen/db";
import type { DocumentDeps } from "@eigen/documents";
import type { ApiEnv } from "@eigen/shared";
import type { GoogleProvider } from "./google.ts";
import type { NotificationBus } from "./notification-bus.ts";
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
  /** Encrypts company provider secrets (envelope encryption, per-company data keys). */
  encryption: EncryptionService;
  /** Signs email unsubscribe links (shared with the worker). */
  unsubscribeKey: string;
  /** Wakes open bell streams when a notification arrives. */
  bus: NotificationBus;
  /** Sign-in/sign-up/reset attempts per IP address and per email (or person). */
  limiters: {
    ip: AttemptLimiter;
    email: AttemptLimiter;
    lead?: AttemptLimiter;
    widget?: AttemptLimiter;
  };
  /** The AI advisor (model, embeddings, signed links); FAKE model without an API key. */
  advisor: AdvisorEngine;
  /** LiveKit rooms for calls (FAKE in tests). */
  voiceRooms: VoiceRooms;
  /** Document pipeline: file store, virus scanner, reader and model (FAKE outside production). */
  documents: DocumentDeps;
  /** Google sign-in; tests may replace it (otherwise chosen from GOOGLE_SIGNIN_PROVIDER). */
  google?: GoogleProvider;
}
