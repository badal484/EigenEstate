import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { PlatformBillingConfig } from "@prisma/client";
import type { TenantTx } from "../client.ts";

/** Our own billing settings (one row). Readable by the billing code; secrets stay sealed. */
export async function platformBillingConfig(tx: TenantTx): Promise<PlatformBillingConfig> {
  const row = await tx.platformBillingConfig.findUnique({ where: { id: 1 } });
  if (!row) throw new Error("platform billing configuration missing");
  return row;
}

/**
 * Platform secrets (our Razorpay key secret and webhook secret) are sealed with a key derived
 * from the master key (AES-256-GCM, "platform-billing" as associated data). Company secrets use
 * their own company keys instead (see crypto.ts); these belong to no company.
 * Format: "penc:v1:<iv>.<tag>.<data>" (base64url).
 */
const PREFIX = "penc:v1:";
const keyFrom = (masterKey: string) =>
  createHash("sha256").update(`eigen-platform-secret:${masterKey}`).digest();

export function sealPlatformSecret(masterKey: string, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(masterKey), iv);
  cipher.setAAD(Buffer.from("platform-billing"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function openPlatformSecret(masterKey: string, sealed: string): string {
  if (!sealed.startsWith(PREFIX)) throw new Error("not a sealed platform secret");
  const [iv, tag, data] = sealed.slice(PREFIX.length).split(".");
  if (!iv || !tag || data === undefined) throw new Error("bad sealed platform secret");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyFrom(masterKey),
    Buffer.from(iv, "base64url"),
    { authTagLength: 16 },
  );
  decipher.setAAD(Buffer.from("platform-billing"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
