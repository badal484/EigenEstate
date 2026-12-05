import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { TenantTx } from "./client.ts";

/**
 * Envelope encryption for company secrets (provider tokens, API keys, SMTP passwords,
 * webhook secrets).
 *
 * - Each company has its own random 256-bit DATA KEY (table organization_data_keys).
 * - The data key is stored only WRAPPED (encrypted) by the MASTER KEY. Locally the master
 *   key comes from MASTER_ENCRYPTION_KEY; in production a KMS adapter (AWS KMS, Mumbai)
 *   implements the same MasterKeyProvider interface.
 * - Values are AES-256-GCM. The company id is the "additional data", so a value copied into
 *   another company cannot be decrypted there, even with the right key.
 * - Format: "enc:v1:<data key version>:<iv>:<tag>:<ciphertext>" (base64url). The key version
 *   travels with every value, so old values keep working after a rotation.
 */
export interface MasterKeyProvider {
  readonly name: string;
  readonly currentVersion: number;
  wrap(dataKey: Buffer): Promise<string>;
  unwrap(wrapped: string, masterKeyVersion: number): Promise<Buffer>;
}

const deriveKey = (material: string) =>
  createHash("sha256").update(`eigen-master-key:${material}`).digest();

function gcmSeal(key: Buffer, plain: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

function gcmOpen(key: Buffer, sealed: string, aad: string): Buffer {
  const [iv, tag, data] = sealed.split(".");
  if (!iv || !tag || data === undefined) throw new EncryptionError("BAD_FORMAT");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]);
  } catch {
    throw new EncryptionError("CANNOT_DECRYPT");
  }
}

export class EncryptionError extends Error {
  constructor(readonly code: "BAD_FORMAT" | "CANNOT_DECRYPT" | "UNKNOWN_KEY") {
    super(`Encryption error: ${code}`);
    this.name = "EncryptionError";
  }
}

/**
 * Master key from environment variables (local and CI). `previous` holds older master key
 * versions until `pnpm keys:rotate --master` has re-wrapped every data key.
 */
export function envMasterKeyProvider(options: {
  current: string;
  currentVersion: number;
  previous?: Record<number, string>;
}): MasterKeyProvider {
  const keys = new Map<number, Buffer>();
  for (const [v, material] of Object.entries(options.previous ?? {})) {
    keys.set(Number(v), deriveKey(material));
  }
  keys.set(options.currentVersion, deriveKey(options.current));
  return {
    name: "env",
    currentVersion: options.currentVersion,
    async wrap(dataKey) {
      return gcmSeal(keys.get(options.currentVersion)!, dataKey, "eigen-data-key");
    },
    async unwrap(wrapped, version) {
      const key = keys.get(version);
      if (!key) throw new EncryptionError("UNKNOWN_KEY");
      return gcmOpen(key, wrapped, "eigen-data-key");
    },
  };
}

/** "1:old-material,2:older" -> { 1: "old-material", 2: "older" } */
export function parsePreviousMasterKeys(value: string | undefined): Record<number, string> {
  const out: Record<number, string> = {};
  for (const part of (value ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)) {
    const i = part.indexOf(":");
    if (i > 0) out[Number(part.slice(0, i))] = part.slice(i + 1);
  }
  return out;
}

export interface EncryptionService {
  encrypt(tx: TenantTx, organizationId: string, plain: string): Promise<string>;
  decrypt(tx: TenantTx, organizationId: string, sealed: string): Promise<string>;
  /**
   * Files (documents, Prompt 8): AES-256-GCM with the company's data key. Format: "EEB1",
   * key version (4 bytes), 12-byte IV, 16-byte tag, ciphertext. The company id is bound in
   * as associated data, so a file cannot be decrypted as another company's.
   */
  encryptBytes(tx: TenantTx, organizationId: string, plain: Uint8Array): Promise<Buffer>;
  decryptBytes(tx: TenantTx, organizationId: string, sealed: Uint8Array): Promise<Buffer>;
  /** New data key version for the company; re-encrypts every stored secret with it. */
  rotateDataKey(
    tx: TenantTx,
    organizationId: string,
  ): Promise<{ version: number; reencrypted: number }>;
  /** Re-wraps the company's data keys with the current master key version. */
  rewrapDataKeys(tx: TenantTx, organizationId: string): Promise<number>;
}

/** Safe to show: the last 4 characters, e.g. "••••1234". */
export const secretHint = (plain: string) => (plain.length <= 4 ? "••••" : plain.slice(-4));

export const isSealed = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("enc:v1:");

export function createEncryptionService(master: MasterKeyProvider): EncryptionService {
  // Unwrapped data keys, per process (never written anywhere), keyed by the WRAPPED value.
  // The wrapped key is always read through the caller's transaction, so Row-Level Security
  // decides every time whether this company's key may be used; the cache only saves the
  // unwrap call (which is a network call with a KMS).
  const cache = new Map<string, Buffer>();

  async function loadKey(tx: TenantTx, organizationId: string, version: number): Promise<Buffer> {
    const row = await tx.organizationDataKey.findUnique({
      where: { organizationId_version: { organizationId, version } },
    });
    if (!row) throw new EncryptionError("UNKNOWN_KEY");
    const cacheKey = `${row.organizationId}:${row.masterKeyVersion}:${row.wrappedKey}`;
    const hit = cache.get(cacheKey);
    if (hit) return hit;
    const key = await master.unwrap(row.wrappedKey, row.masterKeyVersion);
    cache.set(cacheKey, key);
    return key;
  }

  async function createKey(tx: TenantTx, organizationId: string, version: number) {
    const key = randomBytes(32);
    const wrapped = await master.wrap(key);
    // ON CONFLICT: two requests creating the first key at once end up with the same row.
    await tx.$executeRaw`
      INSERT INTO organization_data_keys (organization_id, version, wrapped_key, master_key_version)
      VALUES (${organizationId}::uuid, ${version}, ${wrapped}, ${master.currentVersion})
      ON CONFLICT (organization_id, version) DO NOTHING`;
  }

  async function activeVersion(tx: TenantTx, organizationId: string): Promise<number> {
    const active = await tx.organizationDataKey.findFirst({
      where: { organizationId, status: "ACTIVE" },
      orderBy: { version: "desc" },
    });
    if (active) return active.version;
    await createKey(tx, organizationId, 1);
    return 1;
  }

  async function encryptWith(tx: TenantTx, organizationId: string, version: number, plain: string) {
    const key = await loadKey(tx, organizationId, version);
    return `enc:v1:${version}:${gcmSeal(key, Buffer.from(plain, "utf8"), organizationId).replace(/\./g, ":")}`;
  }

  async function decrypt(tx: TenantTx, organizationId: string, sealed: string) {
    const parts = sealed.split(":");
    if (parts.length !== 6 || parts[0] !== "enc" || parts[1] !== "v1") {
      throw new EncryptionError("BAD_FORMAT");
    }
    const version = Number(parts[2]);
    const key = await loadKey(tx, organizationId, version);
    return gcmOpen(key, parts.slice(3).join("."), organizationId).toString("utf8");
  }

  const MAGIC = Buffer.from("EEB1", "ascii");
  return {
    async encrypt(tx, organizationId, plain) {
      return encryptWith(tx, organizationId, await activeVersion(tx, organizationId), plain);
    },
    decrypt,
    async encryptBytes(tx, organizationId, plain) {
      const version = await activeVersion(tx, organizationId);
      const key = await loadKey(tx, organizationId, version);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(organizationId, "utf8"));
      const data = Buffer.concat([cipher.update(plain), cipher.final()]);
      const head = Buffer.alloc(4);
      head.writeUInt32BE(version);
      return Buffer.concat([MAGIC, head, iv, cipher.getAuthTag(), data]);
    },
    async decryptBytes(tx, organizationId, sealed) {
      const buf = Buffer.from(sealed);
      if (buf.length < 36 || !buf.subarray(0, 4).equals(MAGIC))
        throw new EncryptionError("BAD_FORMAT");
      const version = buf.readUInt32BE(4);
      const key = await loadKey(tx, organizationId, version);
      const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(8, 20));
      decipher.setAAD(Buffer.from(organizationId, "utf8"));
      decipher.setAuthTag(buf.subarray(20, 36));
      try {
        return Buffer.concat([decipher.update(buf.subarray(36)), decipher.final()]);
      } catch {
        throw new EncryptionError("CANNOT_DECRYPT");
      }
    },
    async rotateDataKey(tx, organizationId) {
      const current = await activeVersion(tx, organizationId);
      const version = current + 1;
      await createKey(tx, organizationId, version);
      await tx.organizationDataKey.updateMany({
        where: { organizationId, version: { lt: version } },
        data: { status: "RETIRED" },
      });
      // Every place that stores encrypted values is re-encrypted here.
      let reencrypted = 0;
      const connections = await tx.channelConnection.findMany({ where: { organizationId } });
      for (const c of connections) {
        const secrets = (c.encryptedSecrets ?? {}) as Record<string, string>;
        const next: Record<string, string> = {};
        for (const [name, value] of Object.entries(secrets)) {
          if (!isSealed(value)) {
            next[name] = value;
            continue;
          }
          next[name] = await encryptWith(
            tx,
            organizationId,
            version,
            await decrypt(tx, organizationId, value),
          );
          reencrypted++;
        }
        await tx.channelConnection.update({
          where: { id: c.id },
          data: { encryptedSecrets: next },
        });
      }
      return { version, reencrypted };
    },
    async rewrapDataKeys(tx, organizationId) {
      const rows = await tx.organizationDataKey.findMany({ where: { organizationId } });
      let count = 0;
      for (const row of rows) {
        if (row.masterKeyVersion === master.currentVersion) continue;
        const key = await master.unwrap(row.wrappedKey, row.masterKeyVersion);
        await tx.organizationDataKey.update({
          where: { id: row.id },
          data: { wrappedKey: await master.wrap(key), masterKeyVersion: master.currentVersion },
        });
        count++;
      }
      return count;
    },
  };
}

/** The encryption service configured from environment variables (API, worker, scripts). */
export function encryptionFromEnv(env: {
  MASTER_ENCRYPTION_KEY?: string;
  MASTER_ENCRYPTION_KEY_VERSION?: number;
  MASTER_ENCRYPTION_KEYS_PREVIOUS?: string;
}): EncryptionService {
  if (!env.MASTER_ENCRYPTION_KEY)
    throw new Error("MASTER_ENCRYPTION_KEY is not set (see .env.example)");
  return createEncryptionService(
    envMasterKeyProvider({
      current: env.MASTER_ENCRYPTION_KEY,
      currentVersion: env.MASTER_ENCRYPTION_KEY_VERSION ?? 1,
      previous: parsePreviousMasterKeys(env.MASTER_ENCRYPTION_KEYS_PREVIOUS),
    }),
  );
}
