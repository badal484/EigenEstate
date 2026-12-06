import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import {
  codeChallenge,
  fakeCode,
  fakeGoogleProvider,
  googleProvider,
  safeNextPath,
  sign,
  unsign,
} from "../src/lib/google.ts";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
let privateKey: Key;
let jwks: { keys: unknown[] };

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] };
});

async function idToken(claims: Record<string, unknown>, opts: { key?: Key } = {}) {
  return new SignJWT({
    email: "asha@example.com",
    email_verified: true,
    name: "Asha Rao",
    nonce: "the-nonce",
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer((claims.iss as string) ?? "https://accounts.google.com")
    .setAudience((claims.aud as string) ?? CLIENT_ID)
    .setSubject("google-sub-123")
    .setIssuedAt()
    .setExpirationTime((claims.exp as number) ?? "5m")
    .sign(opts.key ?? privateKey);
}

/** A stand-in for Google's token and key endpoints; records what was sent. */
function fakeGoogle(token: string) {
  const calls: Array<{ url: string; body?: string }> = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined });
    if (url.endsWith("/token")) return Response.json({ id_token: token });
    if (url.endsWith("/certs")) return Response.json(jwks);
    return new Response("not found", { status: 404 });
  }) as never;
  return { calls, fetcher };
}

const exchangeInput = {
  code: "auth-code",
  codeVerifier: "v".repeat(64),
  redirectUri: "http://localhost:5173/api/v1/auth/google/callback",
  nonce: "the-nonce",
};

describe("real Google provider", () => {
  it("builds the authorization URL with PKCE, state and nonce", () => {
    const url = new URL(
      googleProvider({ clientId: CLIENT_ID, clientSecret: "s" }).authorizationUrl({
        state: "st",
        nonce: "no",
        codeChallenge: codeChallenge("verifier"),
        redirectUri: exchangeInput.redirectUri,
      }),
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      response_type: "code",
      scope: "openid email profile",
      state: "st",
      nonce: "no",
      code_challenge_method: "S256",
      redirect_uri: exchangeInput.redirectUri,
    });
  });

  it("accepts a valid ID token and sends the PKCE verifier", async () => {
    const g = fakeGoogle(await idToken({}));
    const provider = googleProvider({ clientId: CLIENT_ID, clientSecret: "s", fetcher: g.fetcher });
    const who = await provider.exchange(exchangeInput);
    expect(who).toEqual({
      subject: "google-sub-123",
      email: "asha@example.com",
      emailVerified: true,
      name: "Asha Rao",
    });
    const body = new URLSearchParams(g.calls[0]!.body);
    expect(body.get("code_verifier")).toBe(exchangeInput.codeVerifier);
    expect(body.get("grant_type")).toBe("authorization_code");
  });

  it.each([
    ["another audience", { aud: "someone-else.apps.googleusercontent.com" }],
    ["another issuer", { iss: "https://evil.example.com" }],
    ["another nonce", { nonce: "other" }],
    ["an expired token", { exp: Math.floor(Date.now() / 1000) - 600 }],
  ])("refuses %s", async (_label, claims) => {
    const g = fakeGoogle(await idToken(claims));
    const provider = googleProvider({ clientId: CLIENT_ID, clientSecret: "s", fetcher: g.fetcher });
    await expect(provider.exchange(exchangeInput)).rejects.toThrow();
  });

  it("refuses a token signed with a key Google did not publish", async () => {
    const other = await generateKeyPair("RS256");
    const g = fakeGoogle(await idToken({}, { key: other.privateKey }));
    const provider = googleProvider({ clientId: CLIENT_ID, clientSecret: "s", fetcher: g.fetcher });
    await expect(provider.exchange(exchangeInput)).rejects.toThrow();
  });
});

describe("FAKE provider and helpers", () => {
  it("accepts its own signed code only for the right nonce", async () => {
    const provider = fakeGoogleProvider({ secret: "s".repeat(32), pageUrl: "http://web/fake" });
    const code = fakeCode("s".repeat(32), { email: "A@Example.com", name: "A", nonce: "n1" });
    const who = await provider.exchange({ ...exchangeInput, code, nonce: "n1" });
    expect(who.email).toBe("a@example.com");
    await expect(provider.exchange({ ...exchangeInput, code, nonce: "n2" })).rejects.toThrow();
    const forged = fakeCode("another-secret-value-000000000000", {
      email: "a@example.com",
      name: "A",
      nonce: "n1",
    });
    await expect(
      provider.exchange({ ...exchangeInput, code: forged, nonce: "n1" }),
    ).rejects.toThrow();
  });

  it("signed values cannot be changed", () => {
    const signed = sign("secret", { a: 1 });
    expect(unsign("secret", signed)).toEqual({ a: 1 });
    expect(unsign("other", signed)).toBeNull();
    const [body, mac] = signed.split(".");
    const changed = Buffer.from(JSON.stringify({ a: 2 })).toString("base64url");
    expect(unsign("secret", `${changed}.${mac}`)).toBeNull();
    expect(unsign("secret", `${body}`)).toBeNull();
  });

  it("only allows paths of the web app as the next page", () => {
    expect(safeNextPath("/team")).toBe("/team");
    expect(safeNextPath(undefined)).toBe("/");
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "team"]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });
});
