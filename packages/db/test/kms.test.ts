import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encryptionFromEnv, kmsMasterKeyProvider } from "../src/crypto.ts";

describe("AWS KMS master key provider", () => {
  it("wraps and unwraps 256-bit data keys with EncryptionContext", async () => {
    const fakeCiphertext = new Map<string, string>();
    const kms = kmsMasterKeyProvider({
      keyId: "arn:aws:kms:ap-south-1:111122223333:key/test-key",
      region: "ap-south-1",
      invoke: async (target, payload) => {
        expect(payload.EncryptionContext).toEqual({ app: "eigen-estate" });
        if (target === "Encrypt") {
          const blob = Buffer.from(`wrapped:${payload.Plaintext as string}`).toString("base64");
          fakeCiphertext.set(blob, payload.Plaintext as string);
          return { CiphertextBlob: blob };
        }
        const plain = fakeCiphertext.get(payload.CiphertextBlob as string);
        if (!plain) throw new Error("bad ciphertext");
        return { Plaintext: plain };
      },
    });
    expect(kms.name).toBe("aws-kms:ap-south-1");
    const dek = randomBytes(32);
    const wrapped = await kms.wrap(dek);
    expect(wrapped.startsWith("kms:v1:")).toBe(true);
    const unwrapped = await kms.unwrap(wrapped, 1);
    expect(unwrapped.equals(dek)).toBe(true);
  });

  it("encryptionFromEnv requires KMS_KEY_ID when MASTER_KEY_PROVIDER=kms", () => {
    expect(() => encryptionFromEnv({ MASTER_KEY_PROVIDER: "kms" })).toThrow("KMS_KEY_ID");
  });
});
