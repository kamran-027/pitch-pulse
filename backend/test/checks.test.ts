import { describe, expect, test } from "bun:test";
import { runChecks, scoreChecks } from "../src/checks";
import { analyzeHtml, type ScrapedData } from "../src/scraper";

const metrics = (over: Partial<ScrapedData["metrics"]> = {}): ScrapedData["metrics"] => ({
  requestedUrl: "https://x.test/",
  finalUrl: "https://x.test/",
  statusCode: 200,
  responseTimeMs: 300,
  htmlBytes: 40_000,
  redirects: 0,
  https: true,
  compressed: true,
  ...over,
});

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

const goodHtml = `<html lang="en"><head><title>Acme rockets for teams</title>
<meta name="description" content="${"Reliable rockets for modern teams. ".repeat(3)}">
<meta name="viewport" content="width=device-width"><meta property="og:title" content="Acme">
<script type="application/ld+json">{"@type":"Organization"}</script></head>
<body><h1>Launch faster with Acme</h1><a class="btn" href="/s">Start free trial</a><img src="a.png" alt="x"><p>${words(400)}</p></body></html>`;

const byId = (checks: ReturnType<typeof runChecks>) => Object.fromEntries(checks.map((c) => [c.id, c.status]));

describe("runChecks", () => {
  test("a healthy page passes everything", () => {
    const checks = runChecks({ ...analyzeHtml(goodHtml, "https://x.test/"), metrics: metrics() });
    expect(checks.filter((c) => c.status !== "pass")).toEqual([]);
    expect(scoreChecks(checks).overall).toBe(100);
  });

  test("flags slow, bloated, insecure pages with missing basics", () => {
    const page = analyzeHtml('<html><body><img src="a.png"><script src="/b.js"></script></body></html>', "http://x.test/");
    const status = byId(runChecks({ ...page, metrics: metrics({ responseTimeMs: 2500, htmlBytes: 600_000, https: false, compressed: false }) }));
    expect(status).toMatchObject({
      "response-time": "fail",
      "html-size": "fail",
      compression: "warn",
      https: "fail",
      title: "fail",
      description: "fail",
      h1: "fail",
      viewport: "fail",
      "alt-text": "fail",
      ctas: "fail",
      content: "fail",
    });
  });

  test("scores categories from pass/warn/fail", () => {
    const scores = scoreChecks([
      { id: "a", category: "Speed", label: "", status: "pass", detail: "" },
      { id: "b", category: "Speed", label: "", status: "warn", detail: "" },
      { id: "c", category: "SEO", label: "", status: "fail", detail: "" },
    ]);
    expect(scores.categories).toEqual({ Speed: 75, SEO: 0 } as any);
    expect(scores.overall).toBe(38);
  });
});
