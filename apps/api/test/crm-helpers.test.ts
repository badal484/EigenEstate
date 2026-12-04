import { describe, expect, it } from "vitest";
import { maskPhone } from "../src/routes/crm/data.ts";
import { domainAllowed, requestHost } from "../src/routes/crm/lead-capture.ts";
import { databaseErrorCode } from "../src/plugins/errors.ts";

describe("CRM route helpers", () => {
  it("masks phones in exports, keeping the country code and last four digits", () => {
    expect(maskPhone("+919000012345")).toBe("+91******2345");
    expect(maskPhone(null)).toBe("");
  });

  it("matches website domains: exact, www and wildcard subdomains only", () => {
    expect(domainAllowed("example.com", ["example.com"])).toBe(true);
    expect(domainAllowed("www.example.com", ["example.com"])).toBe(true);
    expect(domainAllowed("evil-example.com", ["example.com"])).toBe(false);
    expect(domainAllowed("shop.example.com", ["example.com"])).toBe(false);
    expect(domainAllowed("shop.example.com", ["*.example.com"])).toBe(true);
    expect(domainAllowed("example.com.evil.net", ["*.example.com"])).toBe(false);
  });

  it("reads the sending site from Origin, else Referer", () => {
    expect(requestHost({ origin: "https://Example.com" })).toBe("example.com");
    expect(requestHost({ referer: "https://www.example.com/contact?x=1" })).toBe("www.example.com");
    expect(requestHost({ origin: "null" })).toBeNull();
    expect(requestHost({})).toBeNull();
  });

  it("turns database refusals into stable codes", () => {
    expect(databaseErrorCode({ code: "P2002" })).toBe("CONFLICT");
    expect(databaseErrorCode({ code: "P2003" })).toBe("NOT_FOUND");
    expect(
      databaseErrorCode({
        message: 'new row violates row-level security policy for table "contacts"',
      }),
    ).toBe("FORBIDDEN");
    expect(databaseErrorCode(new Error("boom"))).toBeNull();
  });
});
