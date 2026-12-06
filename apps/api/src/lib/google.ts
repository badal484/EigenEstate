/**
 * Google sign-in (ADR 0063): OpenID Connect authorization code flow with PKCE, state and nonce.
 * The real provider talks to Google through safeFetch; the FAKE twin (development and tests)
 * shows a small page where you type an email, and signs its answer with SESSION_SECRET.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import { z } from "zod";
import { generateToken, safeFetch } from "@eigen/shared/node";

export const OAUTH_COOKIE = "eigen_oauth";
export const OAUTH_COOKIE_MINUTES = 10;

const GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_KEYS = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

/** Who Google says signed in. */
export interface GoogleIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface GoogleProvider {
  readonly kind: "google" | "fake";
  authorizationUrl(input: {
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
  }): string;
  /** Exchanges the code; throws when anything does not check out. */
  exchange(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    nonce: string;
  }): Promise<GoogleIdentity>;
}

export class GoogleSignInError extends Error {}

// ---------- signed values (the state cookie and FAKE codes) ----------

function mac(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function sign(secret: string, value: unknown): string {
  const body = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${body}.${mac(`google-sign-in:${secret}`, body)}`;
}

export function unsign(secret: string, signed: string | undefined): unknown {
  if (!signed) return null;
  const [body, sig] = signed.split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(mac(`google-sign-in:${secret}`, body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** What the browser carries between "start" and "callback". */
export const oauthStateSchema = z.object({
  state: z.string().min(20),
  nonce: z.string().min(20),
  codeVerifier: z.string().min(43),
  intent: z.enum(["login", "signup"]),
  /** Sign-up only: the Terms and Privacy tick, with the versions shown. */
  termsAccepted: z.boolean(),
  locale: z.string(),
  next: z.string(),
  expiresAt: z.number(),
});
export type OAuthState = z.infer<typeof oauthStateSchema>;

export function newOAuthState(input: {
  intent: OAuthState["intent"];
  termsAccepted: boolean;
  locale: string;
  next: string;
}): OAuthState {
  return {
    ...input,
    state: generateToken(),
    nonce: generateToken(),
    codeVerifier: generateToken() + generateToken(),
    expiresAt: Date.now() + OAUTH_COOKIE_MINUTES * 60_000,
  };
}

export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Only paths inside the web app, never another site ("//evil", "/\\evil", "https://..."). */
export function safeNextPath(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  return next.length > 500 ? "/" : next;
}

// ---------- the real Google ----------

const tokenResponseSchema = z.object({ id_token: z.string().min(1) });

export function googleProvider(config: {
  clientId: string;
  clientSecret: string;
  /** Tests replace the network. */
  fetcher?: typeof safeFetch;
  now?: () => Date;
}): GoogleProvider {
  const fetcher = config.fetcher ?? safeFetch;
  let keys: { set: ReturnType<typeof createLocalJWKSet>; until: number } | null = null;

  async function signingKeys() {
    if (keys && keys.until > Date.now()) return keys.set;
    const res = await fetcher(GOOGLE_KEYS, { timeoutMs: 10_000 });
    if (!res.ok) throw new GoogleSignInError(`Google keys: HTTP ${res.status}`);
    const set = createLocalJWKSet((await res.json()) as JSONWebKeySet);
    keys = { set, until: Date.now() + 60 * 60_000 };
    return set;
  }

  return {
    kind: "google",
    authorizationUrl({ state, nonce, codeChallenge: challenge, redirectUri }) {
      const url = new URL(GOOGLE_AUTHORIZE);
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: "S256",
        prompt: "select_account",
      }).toString();
      return url.toString();
    },
    async exchange({ code, codeVerifier, redirectUri, nonce }) {
      const res = await fetcher(GOOGLE_TOKEN, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
          code_verifier: codeVerifier,
        }).toString(),
        timeoutMs: 10_000,
      });
      if (!res.ok) throw new GoogleSignInError(`Google token exchange: HTTP ${res.status}`);
      const parsed = tokenResponseSchema.safeParse(await res.json());
      if (!parsed.success) throw new GoogleSignInError("Google sent no ID token");
      const { payload } = await jwtVerify(parsed.data.id_token, await signingKeys(), {
        issuer: GOOGLE_ISSUERS,
        audience: config.clientId,
        currentDate: config.now?.(),
      }).catch((error: unknown) => {
        throw new GoogleSignInError(`ID token rejected: ${(error as Error).message}`);
      });
      if (payload.nonce !== nonce) throw new GoogleSignInError("ID token nonce does not match");
      return identityFrom(payload);
    },
  };
}

const claimsSchema = z.object({
  sub: z.string().min(1).max(255),
  email: z.string().email(),
  email_verified: z.union([z.boolean(), z.literal("true"), z.literal("false")]).optional(),
  name: z.string().optional(),
});

function identityFrom(claims: unknown): GoogleIdentity {
  const parsed = claimsSchema.safeParse(claims);
  if (!parsed.success) throw new GoogleSignInError("ID token lacks sub or email");
  const c = parsed.data;
  return {
    subject: c.sub,
    email: c.email.trim().toLowerCase(),
    emailVerified: c.email_verified === true || c.email_verified === "true",
    name: (c.name ?? "").trim() || c.email.split("@")[0]!,
  };
}

// ---------- the FAKE twin (development and tests only) ----------

const fakeCodeSchema = z.object({
  sub: z.string(),
  email: z.string(),
  email_verified: z.boolean(),
  name: z.string(),
  nonce: z.string(),
  expiresAt: z.number(),
});

/** A stable FAKE Google account id for an email, so the same person keeps one account. */
export function fakeSubject(email: string): string {
  return `fake-${createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 24)}`;
}

export function fakeGoogleProvider(config: { secret: string; pageUrl: string }): GoogleProvider {
  return {
    kind: "fake",
    authorizationUrl({ state, nonce, redirectUri }) {
      const url = new URL(config.pageUrl);
      url.search = new URLSearchParams({ state, nonce, redirect_uri: redirectUri }).toString();
      return url.toString();
    },
    async exchange({ code, nonce }) {
      const parsed = fakeCodeSchema.safeParse(unsign(config.secret, code));
      if (!parsed.success) throw new GoogleSignInError("FAKE code is not valid");
      if (parsed.data.expiresAt < Date.now()) throw new GoogleSignInError("FAKE code expired");
      if (parsed.data.nonce !== nonce) throw new GoogleSignInError("FAKE code nonce mismatch");
      return identityFrom(parsed.data);
    },
  };
}

/** What the FAKE page returns as the "code": a signed, short-lived identity. */
export function fakeCode(
  secret: string,
  input: { email: string; name: string; nonce: string; subject?: string; emailVerified?: boolean },
): string {
  return sign(secret, {
    sub: input.subject ?? fakeSubject(input.email),
    email: input.email,
    email_verified: input.emailVerified ?? true,
    name: input.name,
    nonce: input.nonce,
    expiresAt: Date.now() + 2 * 60_000,
  });
}
