import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Constant-time comparison of two strings (false if lengths differ). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Meta webhooks: X-Hub-Signature-256 is "sha256=" + HMAC-SHA256(app secret, raw body).
 * The RAW bytes must be used (re-serialised JSON would not match).
 */
export function metaSignature(rawBody: Buffer | string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}
export function verifyMetaSignature(
  rawBody: Buffer | string,
  appSecret: string,
  header: string | undefined,
): boolean {
  return !!header && safeEqual(metaSignature(rawBody, appSecret), header);
}

/**
 * Plivo callbacks (signature V3): base64(HMAC-SHA256(auth token, url + sorted POST params +
 * "." + nonce)), sent in X-Plivo-Signature-V3 with X-Plivo-Signature-V3-Nonce.
 * CHECK against Plivo's current documentation before going live.
 */
export function plivoSignatureV3(
  url: string,
  params: Record<string, string>,
  nonce: string,
  authToken: string,
): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join("");
  return createHmac("sha256", authToken).update(`${url}${sorted}.${nonce}`).digest("base64");
}
export function verifyPlivoSignature(
  url: string,
  params: Record<string, string>,
  nonce: string | undefined,
  authToken: string,
  header: string | undefined,
): boolean {
  if (!nonce || !header) return false;
  const expected = plivoSignatureV3(url, params, nonce, authToken);
  // Plivo may send several comma-separated signatures.
  return header.split(",").some((h) => safeEqual(expected, h.trim()));
}

/** Our own webhooks (email bounce reports from the fake/SES bridge): hex HMAC-SHA256. */
export function hmacHex(body: Buffer | string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/**
 * Signed tokens for links that work without logging in (email unsubscribe). Format:
 * base64url(JSON payload) + "." + base64url(HMAC-SHA256). Not encrypted: put ids only.
 */
export function signToken(payload: Record<string, unknown>, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}
export function readSignedToken<T>(token: string, secret: string): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  if (!safeEqual(expected, sig)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

/**
 * Key that signs unsubscribe links. Derived from the master key, so the API (which checks the
 * link) and the worker (which writes it) agree without another secret.
 */
export function unsubscribeSigningKey(masterKey: string): string {
  return createHash("sha256").update(`eigen-unsubscribe:${masterKey}`).digest("hex");
}

export interface UnsubscribeToken {
  /** Company. */
  o: string;
  /** Contact. */
  c: string;
  /** Channel (EMAIL). */
  ch: "EMAIL";
}

/**
 * Key that signs webhooks for connections without a provider secret of their own: the FAKE
 * provider (simulator, tests) and email bounce reports. Derived from the master key and the
 * connection id, so it differs per connection and needs no extra secret.
 */
export function connectionWebhookKey(masterKey: string, connectionId: string): string {
  return createHash("sha256").update(`eigen-webhook:${connectionId}:${masterKey}`).digest("hex");
}

/** Header carrying hmacHex(raw body, key) on our own webhook format. */
export const EIGEN_SIGNATURE_HEADER = "x-eigen-signature";
