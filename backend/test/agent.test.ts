import { expect, test } from "bun:test";
import { buildPageBrief } from "../src/agent";
import { analyzeHtml, type ScrapedData } from "../src/scraper";

test("buildPageBrief includes measured facts and flags client-rendered pages", () => {
  const page: ScrapedData = {
    ...analyzeHtml('<html><head><title>Shell</title></head><body><script src="/b.js"></script></body></html>', "https://x.test/"),
    metrics: {
      requestedUrl: "http://x.test/",
      finalUrl: "https://x.test/",
      statusCode: 200,
      responseTimeMs: 432,
      htmlBytes: 20480,
      redirects: 1,
      https: true,
      compressed: true,
    },
  };
  const brief = buildPageBrief(page);
  expect(brief).toContain("after 1 redirect from http://x.test/");
  expect(brief).toContain("HTML response time: 432 ms");
  expect(brief).toContain("HTML size: 20 KB (served compressed)");
  expect(brief).toContain("Mobile viewport meta tag: MISSING");
  expect(brief).toContain("probably rendered with JavaScript");
});

test("parseSummary normalizes model output and drops junk", async () => {
  const { parseSummary } = await import("../src/agent");
  expect(parseSummary("nope")).toBeNull();
  expect(parseSummary({})).toBeNull();
  const parsed = parseSummary({
    verdict: "  Clear product,   weak CTA. ",
    recommendations: [
      { title: "Add one primary CTA", detail: "Pick a single next step.", impact: "HIGH" },
      { title: "Compress images", description: "Use WebP.", impact: "huge" },
      { title: "" },
      { title: "Shorten the headline", detail: "x", impact: "low" },
      { title: "Extra", detail: "y", impact: "low" },
    ],
  });
  expect(parsed).toEqual({
    verdict: "Clear product, weak CTA.",
    recommendations: [
      { title: "Add one primary CTA", detail: "Pick a single next step.", impact: "high" },
      { title: "Compress images", detail: "Use WebP.", impact: "medium" },
      { title: "Shorten the headline", detail: "x", impact: "low" },
    ],
  });
});
