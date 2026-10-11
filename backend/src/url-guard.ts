import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { config } from "./config";

export class UrlError extends Error {}

/**
 * Normalizes user input into an absolute http(s) URL. Accepts bare domains like "example.com".
 */
export function normalizeUrl(input: string): URL {
  const trimmed = input.trim();
  if (!trimmed) throw new UrlError("Please provide a website URL.");

  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new UrlError(`"${input}" is not a valid URL.`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UrlError("Only http and https URLs can be audited.");
  }
  if (url.username || url.password) {
    throw new UrlError("URLs with embedded credentials are not allowed.");
  }
  if (!url.hostname.includes(".") && isIP(url.hostname) === 0 && !config.allowPrivateUrls) {
    throw new UrlError(`"${url.hostname}" does not look like a public domain.`);
  }
  return url;
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

const PRIVATE_V4_CIDRS: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, includes cloud metadata 169.254.169.254
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
];

export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const value = ipv4ToInt(ip);
    return PRIVATE_V4_CIDRS.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (value & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") || // unique local
      /^fe[89ab]/.test(lower) || // link-local
      lower.startsWith("ff") // multicast
    );
  }
  return true; // not an IP at all: treat as unsafe
}

/**
 * Throws unless every address the hostname resolves to is public.
 * Prevents the server from being used to probe internal networks (SSRF).
 */
export async function assertPublicHost(url: URL): Promise<void> {
  if (config.allowPrivateUrls) return;

  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);

  if (addresses.length === 0) {
    throw new UrlError(`Could not resolve "${url.hostname}". Check the domain and try again.`);
  }
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw new UrlError("That URL points to a private or internal network address, which is not allowed.");
  }
}
