import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export class SsrfError extends Error {
  constructor(
    message: string,
    readonly code: "INVALID_URL" | "DISALLOWED_PROTOCOL" | "CREDENTIALS_IN_URL" | "PRIVATE_IP",
  ) {
    super(message);
    this.name = "SsrfError";
  }
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map(Number);
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}

function inCidr4(ipInt: number, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipInt & mask) === (ipv4ToInt(base) & mask);
}

const PRIVATE_V4_CIDRS: Array<[string, number]> = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // RFC 1918
  ["100.64.0.0", 10], // CGNAT (RFC 6598)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local & AWS/GCP metadata (169.254.169.254)
  ["172.16.0.0", 12], // RFC 1918
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.168.0.0", 16], // RFC 1918
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved / broadcast
];

/** True if an IPv4 or IPv6 address is loopback, private, link-local, metadata, or reserved. */
export function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp
    .replace(/^\[|\]$/g, "")
    .split("%")[0]!
    .toLowerCase();
  const family = isIP(ip);
  if (family === 4) {
    const n = ipv4ToInt(ip);
    return PRIVATE_V4_CIDRS.some(([base, bits]) => inCidr4(n, base, bits));
  }
  if (family === 6) {
    if (ip === "::" || ip === "::1") return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith("::ffff:")) {
      const rest = ip.slice(7);
      if (isIP(rest) === 4) return isPrivateIp(rest);
      const hexParts = rest.split(":");
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0]!, 16);
        const lo = parseInt(hexParts[1]!, 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateIp(v4);
        }
      }
    }
    // Unique local addresses fc00::/7 (fc.. or fd..)
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
    // Link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
    // Multicast ff00::/8
    if (ip.startsWith("ff")) return true;
    // Documentation 2001:db8::/32
    if (ip.startsWith("2001:db8:")) return true;
    return false;
  }
  return true;
}

export type LookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

export interface SafeUrlOptions {
  allowHttp?: boolean;
  lookup?: LookupFn;
}

/**
 * Validates that a URL is safe for server-side fetching:
 * - https: only (or http: when allowHttp is true)
 * - no embedded username/password
 * - resolves DNS and blocks any private, loopback, link-local, metadata or reserved IP.
 */
export async function assertSafeUrl(rawUrl: string, options: SafeUrlOptions = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfError("Invalid URL", "INVALID_URL");
  }
  const allowed = options.allowHttp ? ["https:", "http:"] : ["https:"];
  if (!allowed.includes(url.protocol)) {
    throw new SsrfError(`Disallowed protocol: ${url.protocol}`, "DISALLOWED_PROTOCOL");
  }
  if (url.username || url.password) {
    throw new SsrfError("Credentials in URL are not allowed", "CREDENTIALS_IN_URL");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new SsrfError(`Blocked private IP: ${host}`, "PRIVATE_IP");
    }
    return url;
  }
  const lookup = options.lookup ?? dnsLookup;
  const rawRecords = await lookup(host, { all: true });
  const records = Array.isArray(rawRecords) ? rawRecords : [rawRecords];
  if (!records.length) {
    throw new SsrfError(`DNS returned no records for ${host}`, "INVALID_URL");
  }
  for (const r of records) {
    if (isPrivateIp(r.address)) {
      throw new SsrfError(`Host ${host} resolved to private IP ${r.address}`, "PRIVATE_IP");
    }
  }
  return url;
}

/** Server-side fetch that blocks private/internal IP ranges after DNS resolution and on redirects. */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit & SafeUrlOptions & { timeoutMs?: number; maxRedirects?: number } = {},
): Promise<Response> {
  const { allowHttp, lookup, timeoutMs = 15_000, maxRedirects = 0, ...fetchInit } = init;
  let current = rawUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const url = await assertSafeUrl(current, { allowHttp, lookup });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url.toString(), {
        ...fetchInit,
        redirect: "manual",
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || i === maxRedirects) {
          throw new SsrfError("Unexpected redirect", "INVALID_URL");
        }
        current = new URL(loc, url).toString();
        continue;
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new SsrfError("Too many redirects", "INVALID_URL");
}
