import { describe, expect, test } from "bun:test";
import { assertPublicHost, isPrivateAddress, normalizeUrl } from "../src/url-guard";

describe("normalizeUrl", () => {
  test("adds https to bare domains", () => {
    expect(normalizeUrl("example.com").toString()).toBe("https://example.com/");
    expect(normalizeUrl("  http://example.com/a ").toString()).toBe("http://example.com/a");
  });

  test.each(["", "ftp://example.com", "file:///etc/passwd", "https://user:pw@example.com", "localhost", "http://intranet"])(
    "rejects %p",
    (input) => {
      expect(() => normalizeUrl(input)).toThrow();
    },
  );
});

describe("isPrivateAddress", () => {
  test.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"])(
    "%p is private",
    (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );

  test.each(["8.8.8.8", "172.32.0.1", "1.1.1.1", "2606:4700:4700::1111"])("%p is public", (ip) =>
    expect(isPrivateAddress(ip)).toBe(false),
  );
});

describe("assertPublicHost", () => {
  test("blocks literal private IPs", async () => {
    await expect(assertPublicHost(new URL("http://127.0.0.1:3000/"))).rejects.toThrow("private");
    await expect(assertPublicHost(new URL("http://[::1]/"))).rejects.toThrow("private");
    await expect(assertPublicHost(new URL("http://169.254.169.254/latest/meta-data"))).rejects.toThrow("private");
  });
});
