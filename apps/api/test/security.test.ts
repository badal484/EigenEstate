import { describe, expect, it } from "vitest";
import { generateToken, hashToken } from "@eigen/shared/node";
import {
  burnPasswordCheck,
  hashPassword,
  needsRehash,
  verifyPassword,
} from "../src/lib/security/passwords.ts";
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  looksLikeRecoveryCode,
} from "../src/lib/security/recovery-codes.ts";
import { createSecretBox } from "../src/lib/security/secret-box.ts";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  totpAt,
  totpUri,
  verifyTotp,
} from "../src/lib/security/totp.ts";

describe("password hashing", () => {
  it("uses argon2id and verifies only the right password", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(h, "correct horse battery")).toBe(true);
    expect(await verifyPassword(h, "wrong password here")).toBe(false);
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
    expect(needsRehash(h)).toBe(false);
    await expect(burnPasswordCheck("anything")).resolves.toBeUndefined();
  });
});

describe("tokens", () => {
  it("are long, random and stored only as a hash", () => {
    const a = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(a);
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(a)).toBe(hashToken(a));
  });
});

describe("TOTP", () => {
  // RFC 4226 appendix D and RFC 6238 appendix B (SHA-1 secret "12345678901234567890").
  const rfcSecret = Buffer.from("12345678901234567890");
  it("matches the RFC 4226 HOTP vectors", () => {
    const expected = ["755224", "287082", "359152", "969429", "338314"];
    expected.forEach((code, counter) => expect(hotp(rfcSecret, counter)).toBe(code));
  });
  it("matches the RFC 6238 TOTP vectors (8 digits)", () => {
    const b32 = base32Encode(rfcSecret);
    expect(totpAt(b32, 59_000, 8)).toBe("94287082");
    expect(totpAt(b32, 1_111_111_109_000, 8)).toBe("07081804");
    expect(totpAt(b32, 1_234_567_890_000, 8)).toBe("89005924");
    expect(totpAt(b32, 20_000_000_000_000, 8)).toBe("65353130");
  });
  it("round-trips base32", () => {
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(base32Decode("MZXW6YTBOI").toString()).toBe("foobar");
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
  it("accepts the current code and one step of drift, refuses others", () => {
    const secret = generateTotpSecret();
    const now = 1_800_000_000_000;
    expect(verifyTotp(secret, totpAt(secret, now), now)).toBe(now / 30_000);
    expect(verifyTotp(secret, totpAt(secret, now - 30_000), now)).not.toBeNull();
    expect(verifyTotp(secret, totpAt(secret, now + 30_000), now)).not.toBeNull();
    expect(verifyTotp(secret, totpAt(secret, now - 90_000), now)).toBeNull();
    expect(verifyTotp(secret, "12345", now)).toBeNull();
    expect(verifyTotp(secret, "abcdef", now)).toBeNull();
  });
  it("builds an otpauth link", () => {
    expect(totpUri("ABC", "a@example.com")).toBe(
      "otpauth://totp/Eigen%20Estate%3Aa%40example.com?secret=ABC&issuer=Eigen+Estate&algorithm=SHA1&digits=6&period=30",
    );
  });
});

describe("secret box", () => {
  it("encrypts and decrypts, and refuses tampering or another key", () => {
    const box = createSecretBox("local-dev-only-two-step-key-for-tests");
    const sealed = box.seal("JBSWY3DPEHPK3PXP");
    expect(sealed).not.toContain("JBSWY3DPEHPK3PXP");
    expect(box.open(sealed)).toBe("JBSWY3DPEHPK3PXP");
    expect(box.seal("x")).not.toBe(box.seal("x"));
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => box.open(parts.join("."))).toThrow();
    expect(() => createSecretBox("another-key-another-key-another-key").open(sealed)).toThrow();
  });
});

describe("recovery codes", () => {
  it("makes ten distinct readable codes and hashes typed variants the same", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes)
      expect(c).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    const c = codes[0]!;
    expect(hashRecoveryCode(c.toLowerCase().replace(/-/g, " "))).toBe(hashRecoveryCode(c));
    expect(looksLikeRecoveryCode(c)).toBe(true);
    expect(looksLikeRecoveryCode("123456")).toBe(false);
  });
});
