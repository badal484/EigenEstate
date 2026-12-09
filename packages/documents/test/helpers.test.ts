/**
 * Pure helpers without a database: corrected values, name matching across scripts, relative
 * due dates, the evidence pack check and the document folder.
 */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { checkEditedValue, ReviewError } from "../src/review.ts";
import { namesMatch } from "../src/link.ts";
import { parsePlanRow, parseRelative } from "../src/normalize.ts";
import { verifyEvidencePack } from "../src/evidence.ts";
import { fileStoreFromEnv } from "../src/storage.ts";
import { ReaderUnavailable, sarvamReader } from "../src/reader.ts";

describe("corrected values", () => {
  it("accepts a calendar date, paise and whole numbers", () => {
    expect(checkEditedValue("DATE", "2027-05-20").value).toBe("2027-05-20");
    expect(checkEditedValue("MONEY", "1250000000").display).toBe("₹1,25,00,000");
    expect(checkEditedValue("PERCENT", 850).display).toBe("8.5%");
    expect(checkEditedValue("MONTHS", 6).value).toBe(6);
  });
  it("refuses impossible dates, decimals in paise and negative numbers", () => {
    expect(() => checkEditedValue("DATE", "2027-02-30")).toThrow(ReviewError);
    expect(() => checkEditedValue("MONEY", "12.50")).toThrow(ReviewError);
    expect(() => checkEditedValue("DAYS", -1)).toThrow(ReviewError);
    expect(() => checkEditedValue("TEXT", "   ")).toThrow(ReviewError);
  });
});

describe("names across scripts", () => {
  it("matches the same person in Devanagari and Latin letters", () => {
    expect(namesMatch("मीरा शाह", "Meera Shah")).toBe(true);
    expect(namesMatch("Meera Specimen Shah", "Meera Shah")).toBe(true);
    expect(namesMatch("Meera Shah", "Ravi Rao")).toBe(false);
  });
});

describe("relative due dates", () => {
  it("never guesses a date: a plan row due 'on possession' keeps its trigger", () => {
    expect(parseRelative("within 30 days of possession")).toMatchObject({ offsetDays: 30 });
    const row = parsePlanRow("10% on possession");
    expect(row.percentBps).toBe(1000);
    expect(row.dueDate).toBeNull();
  });
});

describe("evidence pack check", () => {
  it("anything that is not a signed pack fails", () => {
    expect(verifyEvidencePack(strToU8("not a zip"), "key")).toMatchObject({
      ok: false,
      reason: "NOT_A_PACK",
    });
    const unsigned = zipSync({ "manifest.json": strToU8("{}"), "manifest.sig": strToU8("x") });
    expect(verifyEvidencePack(unsigned, "key")).toMatchObject({
      ok: false,
      reason: "BAD_SIGNATURE",
    });
  });
});

describe("document folder", () => {
  const env = {
    NODE_ENV: "development",
    DOCUMENT_STORAGE: "local" as const,
    DOCUMENT_STORAGE_DIR: ".data/documents",
    S3_REGION: "ap-south-1",
    S3_FORCE_PATH_STYLE: false,
  };
  it("is local in development and refused in production", () => {
    expect(fileStoreFromEnv(env).kind).toBe("local");
    expect(() => fileStoreFromEnv({ ...env, NODE_ENV: "production" })).toThrow();
  });
});

describe("Sarvam reader problems make scans wait, not fail", () => {
  const input = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png", pages: [1] };
  for (const [status, why] of [
    [402, "no credit left"],
    [401, "key refused"],
    [403, "key refused"],
    [500, "down"],
    [503, "busy"],
    [429, "busy"],
  ] as const) {
    it(`${status}: waits (${why})`, async () => {
      const reader = sarvamReader({
        apiKey: "test-key",
        fetchImpl: async () => new Response("{}", { status }),
      });
      await expect(reader.read(input)).rejects.toBeInstanceOf(ReaderUnavailable);
    });
  }
  it("a bad request still fails (it would never work)", async () => {
    const reader = sarvamReader({
      apiKey: "test-key",
      fetchImpl: async () => new Response("{}", { status: 400 }),
    });
    await expect(reader.read(input)).rejects.not.toBeInstanceOf(ReaderUnavailable);
  });
});
