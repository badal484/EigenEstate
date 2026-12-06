import { describe, expect, it } from "vitest";
import { assertSafeUrl, isPrivateIp, SsrfError } from "../src/ssrf.ts";

describe("SSRF protection", () => {
  it("detects private, loopback, link-local, metadata, and IPv4-mapped IPv6 addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "fd00::1",
      "fe80::1",
    ]) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "52.66.10.20", "2606:4700:4700::1111"]) {
      expect(isPrivateIp(ip), ip).toBe(false);
    }
  });

  it("blocks private IPs after DNS resolution", async () => {
    await expect(
      assertSafeUrl("https://evil.example.com/hook", {
        lookup: async () => [{ address: "169.254.169.254", family: 4 }],
      }),
    ).rejects.toThrow(SsrfError);

    await expect(
      assertSafeUrl("https://rebind.example.com/hook", {
        lookup: async () => [
          { address: "8.8.8.8", family: 4 },
          { address: "10.0.0.1", family: 4 },
        ],
      }),
    ).rejects.toThrow(SsrfError);
  });

  it("blocks non-https by default and credentials in URL", async () => {
    await expect(assertSafeUrl("http://example.com")).rejects.toThrow(SsrfError);
    await expect(assertSafeUrl("https://user:pass@example.com")).rejects.toThrow(SsrfError);
    await expect(assertSafeUrl("file:///etc/passwd")).rejects.toThrow(SsrfError);
  });

  it("allows public HTTPS URLs resolving to public IPs", async () => {
    const url = await assertSafeUrl("https://graph.facebook.com/v20.0", {
      lookup: async () => [{ address: "157.240.22.35", family: 4 }],
    });
    expect(url.hostname).toBe("graph.facebook.com");
  });
});
