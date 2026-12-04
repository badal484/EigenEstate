import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logger.ts";
import { REDACTED, redactString, redactValue } from "../src/redact.ts";

// All values below are fictional.
describe("redaction", () => {
  it("hides phone numbers in all common forms", () => {
    for (const phone of [
      "+919876500001",
      "+91 98765 00001",
      "+91-98765-00001",
      "9876500001",
      "98765 00001",
    ]) {
      expect(redactString(`call ${phone} now`)).toBe("call [PHONE] now");
    }
  });

  it("hides emails, Aadhaar-like numbers and bearer tokens", () => {
    expect(redactString("mail priya.test@example.com")).toBe("mail [EMAIL]");
    expect(redactString("aadhaar 1234 5678 9012 ok")).toBe("aadhaar [AADHAAR] ok");
    expect(redactString("id 123456789012")).toBe("id [AADHAAR]");
    expect(redactString("Authorization: Bearer abc.def.ghi")).toBe(
      `Authorization: Bearer ${REDACTED}`,
    );
  });

  it("leaves ids, UUIDs, prices and timestamps alone", () => {
    const text =
      "req 0b7c1f2e-3a4b-4c5d-8e9f-123456789012 at 2026-12-04T10:45:00.000Z price 1250000 took 15ms";
    expect(redactString(text)).toBe(text);
  });

  it("hides sensitive keys and nested values", () => {
    const input = {
      password: "hunter2",
      accessToken: "x",
      headers: { authorization: "Bearer y", cookie: "sid=1" },
      lead: { phone: "+919876500001", note: "wife's number 9876500002" },
      list: ["owner@example.com"],
      count: 3,
    };
    expect(redactValue(input)).toEqual({
      password: REDACTED,
      accessToken: REDACTED,
      headers: { authorization: REDACTED, cookie: REDACTED },
      lead: { phone: REDACTED, note: "wife's number [PHONE]" },
      list: ["[EMAIL]"],
      count: 3,
    });
  });

  it("handles cycles", () => {
    const a: Record<string, unknown> = { name: "a" };
    a.self = a;
    expect(() => redactValue(a)).not.toThrow();
  });

  it("logger output never contains personal data", () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = createLogger({ name: "test", level: "info" }, sink);
    logger.info(
      { user: { email: "owner@example.com", token: "secret-token" }, aadhaar: "1234 5678 9012" },
      "otp sent to +91 98765 00001 for owner@example.com",
    );
    logger.error({ err: new Error("lookup failed for 9876500001") }, "failed");
    const out = lines.join("\n");
    expect(out).not.toMatch(/98765|owner@example|secret-token|1234 5678/);
    expect(out).toContain("[PHONE]");
    expect(out).toContain("[EMAIL]");
    expect(out).toContain('"level":"info"');
  });
});

describe("request logging", () => {
  it("redacts URL-encoded personal data in request URLs", async () => {
    const { redactUrl } = await import("../src/logger.ts");
    expect(redactUrl("/api/v1/x?phone=%2B919876500001&email=owner%40example.com")).toBe(
      "/api/v1/x?phone=[PHONE]&email=[EMAIL]",
    );
  });
});
