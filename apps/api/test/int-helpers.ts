import { type FakeVoiceRooms, fakeVoiceRooms } from "@eigen/agent";
/**
 * Helpers for API integration tests: a real app on the test database, and a small
 * "browser" that keeps cookies and sends the CSRF header.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import pg from "pg";
import { addTestMember, createTestDb, createUser, testDatabaseUrls } from "@eigen/db/testing";
import type { Db } from "@eigen/db";
import type { MembershipRole } from "@eigen/shared";
import { createLogger } from "@eigen/shared/node";
import { createNotificationBus } from "../src/lib/notification-bus.ts";
import { MemoryRateLimiter } from "../src/lib/rate-limiter.ts";
import { fakeCode } from "../src/lib/google.ts";
import { createSecretBox } from "../src/lib/security/secret-box.ts";
import { generateTotpSecret, totpAt } from "../src/lib/security/totp.ts";
import { fakeStorage, testApp } from "./helpers.ts";

/** SESSION_SECRET of the test app (signs FAKE Google codes). */
export const TEST_SESSION_SECRET = "local-dev-only-session-secret-for-tests";
export const MFA_KEY = "local-dev-only-two-step-key-for-tests";

export async function ownerQuery(sql: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrls().owner });
  await client.connect();
  try {
    return await client.query(sql, params);
  } finally {
    await client.end();
  }
}

export interface IntApp {
  app: FastifyInstance;
  db: Db;
  storage: ReturnType<typeof fakeStorage>;
  voiceRooms: FakeVoiceRooms;
  /** Everything the app logged (to explain a 500 in a test). */
  logs: string[];
  limiters: {
    ip: MemoryRateLimiter;
    email: MemoryRateLimiter;
    lead: MemoryRateLimiter;
    widget: MemoryRateLimiter;
  };
  close(): Promise<void>;
}

export async function intApp(
  options: {
    limit?: number;
    leadLimit?: number;
    storageOk?: boolean;
    env?: Record<string, string>;
  } = {},
): Promise<IntApp> {
  const db = createTestDb();
  const storage = fakeStorage(options.storageOk ?? true);
  const limit = options.limit ?? 1000;
  const limiters = {
    ip: new MemoryRateLimiter(limit, 60_000),
    email: new MemoryRateLimiter(limit, 60_000),
    lead: new MemoryRateLimiter(options.leadLimit ?? limit, 60_000),
    widget: new MemoryRateLimiter(limit, 60_000),
  };
  // The bell's live updates listen on the real test database.
  const bus = createNotificationBus(
    testDatabaseUrls().app,
    createLogger({ name: "bus-test", level: "silent" }),
  );
  const voiceRooms = fakeVoiceRooms();
  const { app, logs } = await testApp({ db, storage, env: options.env, limiters, bus, voiceRooms });
  return {
    app,
    db,
    storage,
    voiceRooms,
    logs,
    limiters,
    async close() {
      await app.close();
      await db.disconnect();
    },
  };
}

type Body = Record<string, unknown> | undefined;

/** A browser: keeps cookies between requests and copies the CSRF cookie into the header. */
export class Browser {
  cookies: Record<string, string> = {};
  constructor(
    private readonly app: FastifyInstance,
    readonly userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36",
  ) {}

  get sessionCookie() {
    return this.cookies.eigen_session;
  }

  async request(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    body?: Body,
    extra: { headers?: Record<string, string>; payload?: unknown } = {},
  ): Promise<LightMyRequestResponse> {
    if (method !== "GET" && !this.cookies.eigen_csrf)
      await this.request("GET", "/api/v1/auth/csrf");
    const res = await this.app.inject({
      method,
      url,
      cookies: this.cookies,
      headers: {
        "user-agent": this.userAgent,
        ...(method !== "GET" ? { "x-csrf-token": this.cookies.eigen_csrf ?? "" } : {}),
        ...extra.headers,
      },
      ...(extra.payload !== undefined
        ? { payload: extra.payload as string }
        : body !== undefined
          ? { payload: body }
          : {}),
    });
    for (const c of res.cookies) {
      if (c.maxAge === 0 || (c.expires && c.expires.getTime() < Date.now()) || c.value === "") {
        delete this.cookies[c.name];
      } else {
        this.cookies[c.name] = c.value;
      }
    }
    return res;
  }
  get = (url: string) => this.request("GET", url);
  post = (url: string, body?: Body) => this.request("POST", url, body ?? {});
  put = (url: string, body?: Body) => this.request("PUT", url, body ?? {});
  patch = (url: string, body?: Body) => this.request("PATCH", url, body ?? {});
  delete = (url: string) => this.request("DELETE", url);

  /**
   * Signs in with the FAKE Google provider, the way a browser does: start, the FAKE page's
   * code, then Google's redirect back. `signup` ticks Terms and Privacy (needed for a new person).
   * A custom `subject` or `emailVerified` stands for a different Google account or an unverified
   * address (the code is then signed directly with the test secret).
   */
  async login(
    email: string,
    options: {
      name?: string;
      signup?: boolean;
      subject?: string;
      emailVerified?: boolean;
      next?: string;
    } = {},
  ): Promise<GoogleLogin> {
    const query = new URLSearchParams({ intent: options.signup ? "signup" : "login" });
    if (options.signup) query.set("terms", "accepted");
    if (options.next) query.set("next", options.next);
    const start = await this.get(`/api/v1/auth/google/start?${query}`);
    if (start.statusCode !== 302) return { status: "START_FAILED", location: "", response: start };
    const page = new URL(String(start.headers.location));
    const state = page.searchParams.get("state") ?? "";
    const nonce = page.searchParams.get("nonce") ?? "";
    const name = options.name ?? email.split("@")[0]!;
    let code: string;
    if (options.subject !== undefined || options.emailVerified !== undefined) {
      code = fakeCode(TEST_SESSION_SECRET, {
        email,
        name,
        nonce,
        subject: options.subject,
        emailVerified: options.emailVerified,
      });
    } else {
      const res = await this.post("/api/v1/auth/google/fake-code", { email, name, nonce });
      if (res.statusCode !== 200) return { status: "START_FAILED", location: "", response: res };
      code = (res.json() as { code: string }).code;
    }
    const callback = await this.get(
      `/api/v1/auth/google/callback?${new URLSearchParams({ code, state })}`,
    );
    const location = new URL(String(callback.headers.location ?? "/"), "http://web.test");
    const problem = location.searchParams.get("error");
    const status = problem
      ? problem
      : location.pathname === "/two-step"
        ? "TWO_STEP_REQUIRED"
        : "SIGNED_IN";
    return { status, location: `${location.pathname}${location.search}`, response: callback };
  }
}

export interface GoogleLogin {
  /** SIGNED_IN, TWO_STEP_REQUIRED, START_FAILED or a GoogleSignInProblem. */
  status: string;
  /** Where the browser is sent next (path and query). */
  location: string;
  response: LightMyRequestResponse;
}

export const api = (path: string) => `/api/v1${path}`;
export const errorCode = (res: LightMyRequestResponse) =>
  (res.json() as { error?: { code: string } }).error?.code;

/** A verified person (they sign in with the FAKE Google account of their email). */
export async function person(db: Db, label = "Person", extra: { verified?: boolean } = {}) {
  const suffix = randomUUID().slice(0, 8);
  return createUser(db, {
    email: `${label.toLowerCase().replace(/\W+/g, "-")}-${suffix}@example.com`,
    name: `${label} ${suffix}`,
    verified: extra.verified ?? true,
  });
}

/** A verified person signed in through the API. */
export async function signedIn(t: IntApp, label = "Person") {
  const user = await person(t.db, label);
  const browser = new Browser(t.app);
  const res = await browser.login(user.email);
  if (res.status !== "SIGNED_IN") throw new Error(`login failed: ${res.status} ${res.location}`);
  return { user, browser };
}

/** A company created through the API by a new owner, who is signed in. */
export async function companyWithOwner(t: IntApp, name = "Asha Test Realty") {
  const { user, browser } = await signedIn(t, "Owner");
  const res = await browser.post(api("/organizations"), {
    name,
    type: "BROKERAGE",
    city: "Pune",
    state: "MH",
  });
  if (res.statusCode !== 201) throw new Error(`create company failed: ${res.body}`);
  const org = res.json() as { id: string };
  return { owner: user, ownerBrowser: browser, orgId: org.id };
}

/** Adds a signed-in member with a role to a company (active company set). */
export async function member(t: IntApp, orgId: string, role: MembershipRole) {
  const { user, browser } = await signedIn(t, role);
  const membership = await addTestMember(t.db, orgId, user.id, role);
  const res = await browser.post(api("/account/active-organization"), { organizationId: orgId });
  if (res.statusCode !== 200) throw new Error(`switch failed: ${res.body}`);
  return { user, browser, membershipId: membership.id };
}

/** Turns on two-step login for a person directly (as if they had set it up). */
export async function enableTwoStep(db: Db, userId: string) {
  const secret = generateTotpSecret();
  const sealed = createSecretBox(MFA_KEY).seal(secret);
  await db.withUser(userId, (tx) =>
    tx.user.update({
      where: { id: userId },
      data: { twoStepSecretEnc: sealed, twoStepEnabledAt: new Date() },
    }),
  );
  return { secret, code: (offsetSteps = 0) => totpAt(secret, Date.now() + offsetSteps * 30_000) };
}

export async function makePlatformAdmin(userId: string) {
  await ownerQuery("INSERT INTO platform_admins (user_id, created_by) VALUES ($1, 'test')", [
    userId,
  ]);
}

/** Latest outbox event types for a company or person (owner view, for assertions). */
export async function eventTypes(where: { organizationId?: string; userId?: string }) {
  const res = where.organizationId
    ? await ownerQuery(
        "SELECT type FROM outbox_events WHERE organization_id = $1 ORDER BY created_at",
        [where.organizationId],
      )
    : await ownerQuery("SELECT type FROM outbox_events WHERE user_id = $1 ORDER BY created_at", [
        where.userId,
      ]);
  return res.rows.map((r: { type: string }) => r.type);
}
