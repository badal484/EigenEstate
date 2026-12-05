/**
 * Envelope encryption of company secrets: round trip, key rotation, master key rotation, and
 * a value from one company never decrypting in another.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/client.ts";
import {
  createEncryptionService,
  EncryptionError,
  envMasterKeyProvider,
  isSealed,
  secretHint,
} from "../src/crypto.ts";
import { createTestDb, createTestOrganization } from "../src/testing.ts";

let db: Db;
let A: string;
let B: string;
const master = envMasterKeyProvider({ current: "test-master-key-one", currentVersion: 1 });
const service = createEncryptionService(master);

beforeAll(async () => {
  db = createTestDb();
  A = (await createTestOrganization(db, "Crypto A")).organization.id;
  B = (await createTestOrganization(db, "Crypto B")).organization.id;
});
afterAll(async () => {
  await db?.disconnect();
});

describe("EncryptionService", () => {
  it("round-trips a secret and never stores it in plain text", async () => {
    const sealed = await db.withOrg(A, (tx) => service.encrypt(tx, A, "EAAG-secret-token-1234"));
    expect(isSealed(sealed)).toBe(true);
    expect(sealed).not.toContain("secret-token");
    expect(sealed.split(":")[2]).toBe("1");
    expect(await db.withOrg(A, (tx) => service.decrypt(tx, A, sealed))).toBe(
      "EAAG-secret-token-1234",
    );
    // Same text twice gives different values (random IV).
    expect(await db.withOrg(A, (tx) => service.encrypt(tx, A, "EAAG-secret-token-1234"))).not.toBe(
      sealed,
    );
    // The data key is stored only wrapped.
    const rows = await db.withOrg(A, (tx) => tx.organizationDataKey.findMany());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.wrappedKey).not.toHaveLength(0);
    expect(secretHint("EAAG-secret-token-1234")).toBe("1234");
    expect(secretHint("abc")).toBe("••••");
  });

  it("a value from company A cannot be decrypted as company B", async () => {
    const sealed = await db.withOrg(A, (tx) => service.encrypt(tx, A, "only-for-a"));
    await db.withOrg(B, (tx) => service.encrypt(tx, B, "make-b-key"));
    // B's own context cannot even see A's key...
    await expect(db.withOrg(B, (tx) => service.decrypt(tx, A, sealed))).rejects.toBeInstanceOf(
      EncryptionError,
    );
    // ...and with B's key and B's id the authentication check fails.
    await expect(db.withOrg(B, (tx) => service.decrypt(tx, B, sealed))).rejects.toMatchObject({
      code: "CANNOT_DECRYPT",
    });
    // A tampered value fails too: flip one bit of the encrypted bytes (changing base64 letters
    // can leave the bytes unchanged, because the last letter has unused bits).
    const parts = sealed.split(":");
    const data = Buffer.from(parts.at(-1)!, "base64url");
    data[0] = data[0]! ^ 1;
    const tampered = [...parts.slice(0, -1), data.toString("base64url")].join(":");
    await expect(db.withOrg(A, (tx) => service.decrypt(tx, A, tampered))).rejects.toBeInstanceOf(
      EncryptionError,
    );
  });

  it("rotation creates a new data key, re-encrypts stored secrets and keeps old values readable", async () => {
    const org = (await createTestOrganization(db, "Crypto R")).organization;
    const old = await db.withOrg(org.id, (tx) => service.encrypt(tx, org.id, "smtp-password-9876"));
    await db.withOrg(org.id, (tx) =>
      tx.channelConnection.create({
        data: {
          organizationId: org.id,
          channel: "EMAIL",
          provider: "SMTP",
          name: "Mail",
          settings: {},
          encryptedSecrets: { password: old, note: "plain" },
          secretHints: { password: "9876" },
        },
      }),
    );
    const result = await db.withOrg(org.id, (tx) => service.rotateDataKey(tx, org.id));
    expect(result).toEqual({ version: 2, reencrypted: 1 });
    const conn = await db.withOrg(org.id, (tx) => tx.channelConnection.findFirstOrThrow());
    const secrets = conn.encryptedSecrets as Record<string, string>;
    expect(secrets.password!.split(":")[2]).toBe("2");
    expect(secrets.note).toBe("plain");
    expect(await db.withOrg(org.id, (tx) => service.decrypt(tx, org.id, secrets.password!))).toBe(
      "smtp-password-9876",
    );
    // Old values still decrypt; new values use version 2.
    expect(await db.withOrg(org.id, (tx) => service.decrypt(tx, org.id, old))).toBe(
      "smtp-password-9876",
    );
    const fresh = await db.withOrg(org.id, (tx) => service.encrypt(tx, org.id, "x"));
    expect(fresh.split(":")[2]).toBe("2");
    const keys = await db.withOrg(org.id, (tx) =>
      tx.organizationDataKey.findMany({ orderBy: { version: "asc" } }),
    );
    expect(keys.map((k) => k.status)).toEqual(["RETIRED", "ACTIVE"]);
  });

  it("master key rotation re-wraps data keys; the old master key is then not needed", async () => {
    const org = (await createTestOrganization(db, "Crypto M")).organization;
    const sealed = await db.withOrg(org.id, (tx) => service.encrypt(tx, org.id, "api-key-5555"));
    const next = createEncryptionService(
      envMasterKeyProvider({
        current: "test-master-key-two",
        currentVersion: 2,
        previous: { 1: "test-master-key-one" },
      }),
    );
    expect(await db.withOrg(org.id, (tx) => next.rewrapDataKeys(tx, org.id))).toBe(1);
    const onlyNew = createEncryptionService(
      envMasterKeyProvider({ current: "test-master-key-two", currentVersion: 2 }),
    );
    expect(await db.withOrg(org.id, (tx) => onlyNew.decrypt(tx, org.id, sealed))).toBe(
      "api-key-5555",
    );
    // A wrong master key cannot open the data key.
    const wrong = createEncryptionService(
      envMasterKeyProvider({ current: "nope", currentVersion: 2 }),
    );
    await expect(
      db.withOrg(org.id, (tx) => wrong.decrypt(tx, org.id, sealed)),
    ).rejects.toMatchObject({
      code: "CANNOT_DECRYPT",
    });
  });
});
