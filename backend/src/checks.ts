import type { Check, CheckCategory } from "../../shared/protocol";
import type { ScrapedData } from "./scraper";

type Status = Check["status"];

const pick = (good: boolean, okay: boolean): Status => (good ? "pass" : okay ? "warn" : "fail");
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/**
 * Deterministic health checks computed from the scraped page. These appear in the UI
 * within a second, long before the spoken audit, and never hallucinate.
 */
export function runChecks(page: ScrapedData): Check[] {
  const m = page.metrics;
  const kb = Math.round(m.htmlBytes / 1024);
  const titleLength = page.title.length;
  const descLength = page.description.length;
  const h1Count = page.headings.h1.length;
  const h1Words = page.headings.h1[0]?.split(/\s+/).length ?? 0;
  const missingAltRatio = page.images.total ? page.images.missingAlt / page.images.total : 0;

  const checks: Check[] = [
    {
      id: "response-time",
      category: "Speed",
      label: "Server response",
      status: pick(m.responseTimeMs < 800, m.responseTimeMs < 2000),
      detail: `HTML arrived in ${m.responseTimeMs.toLocaleString("en-US")} ms`,
    },
    {
      id: "html-size",
      category: "Speed",
      label: "Page weight",
      status: pick(kb < 150, kb < 500),
      detail: `${kb} KB of HTML`,
    },
    {
      id: "compression",
      category: "Speed",
      label: "Compression",
      status: m.compressed ? "pass" : "warn",
      detail: m.compressed ? "Served compressed" : "Not compressed (enable gzip or brotli)",
    },
    {
      id: "scripts",
      category: "Speed",
      label: "Third-party scripts",
      status: pick(page.scripts.external <= 15, page.scripts.external <= 40),
      detail: `${plural(page.scripts.external, "external script")}`,
    },
    {
      id: "https",
      category: "SEO",
      label: "HTTPS",
      status: m.https ? "pass" : "fail",
      detail: m.https ? "Secure connection" : "Served over plain HTTP",
    },
    {
      id: "title",
      category: "SEO",
      label: "Page title",
      status: titleLength === 0 ? "fail" : pick(titleLength >= 10 && titleLength <= 65, true),
      detail: titleLength === 0 ? "Missing" : `${titleLength} characters${titleLength > 65 ? " (may be cut off in search results)" : titleLength < 10 ? " (very short)" : ""}`,
    },
    {
      id: "description",
      category: "SEO",
      label: "Meta description",
      status: descLength === 0 ? "fail" : pick(descLength >= 50 && descLength <= 160, true),
      detail: descLength === 0 ? "Missing" : `${descLength} characters${descLength > 160 ? " (too long)" : descLength < 50 ? " (too short)" : ""}`,
    },
    {
      id: "h1",
      category: "SEO",
      label: "Single H1",
      status: h1Count === 1 ? "pass" : h1Count === 0 ? "fail" : "warn",
      detail: h1Count === 0 ? "No H1 heading" : h1Count === 1 ? "Exactly one H1" : `${h1Count} H1 headings`,
    },
    {
      id: "social",
      category: "SEO",
      label: "Social previews",
      status: page.hasOpenGraph ? "pass" : "warn",
      detail: page.hasOpenGraph ? "Open Graph tags present" : "No Open Graph tags",
    },
    {
      id: "structured-data",
      category: "SEO",
      label: "Structured data",
      status: page.structuredDataTypes.length ? "pass" : "warn",
      detail: page.structuredDataTypes.length ? page.structuredDataTypes.slice(0, 3).join(", ") : "None found",
    },
    {
      id: "viewport",
      category: "Accessibility",
      label: "Mobile viewport",
      status: page.hasViewport ? "pass" : "fail",
      detail: page.hasViewport ? "Responsive viewport set" : "Missing viewport meta tag",
    },
    {
      id: "alt-text",
      category: "Accessibility",
      label: "Image alt text",
      status: pick(page.images.missingAlt === 0, missingAltRatio < 0.25),
      detail: page.images.total
        ? `${page.images.missingAlt} of ${plural(page.images.total, "image")} missing alt`
        : "No images",
    },
    {
      id: "lang",
      category: "Accessibility",
      label: "Language declared",
      status: page.lang ? "pass" : "warn",
      detail: page.lang ? `lang="${page.lang}"` : "No lang attribute on <html>",
    },
    {
      id: "headline",
      category: "Conversion",
      label: "Clear headline",
      status: h1Count === 0 ? "fail" : pick(h1Words <= 12, h1Words <= 20),
      detail: h1Count === 0 ? "No main headline" : `${plural(h1Words, "word")} in the main headline`,
    },
    {
      id: "ctas",
      category: "Conversion",
      label: "Calls to action",
      status: pick(page.ctas.length >= 1 && page.ctas.length <= 12, page.ctas.length > 0),
      detail: page.ctas.length === 0 ? "No buttons found" : `${plural(page.ctas.length, "button")} found${page.ctas.length > 12 ? " (competing for attention)" : ""}`,
    },
    {
      id: "content",
      category: "Conversion",
      label: "Crawlable content",
      status: page.likelyClientRendered ? "fail" : pick(page.wordCount >= 300, page.wordCount >= 100),
      detail: page.likelyClientRendered
        ? "Almost no text in the HTML (JavaScript-rendered)"
        : `${plural(page.wordCount, "word")} of visible text`,
    },
  ];
  return checks;
}

const STATUS_SCORE: Record<Status, number> = { pass: 1, warn: 0.5, fail: 0 };

/** 0–100 score per category plus an overall average. */
export function scoreChecks(checks: Check[]): { overall: number; categories: Record<CheckCategory, number> } {
  const categories = {} as Record<CheckCategory, number>;
  const grouped = new Map<CheckCategory, Check[]>();
  for (const c of checks) grouped.set(c.category, [...(grouped.get(c.category) ?? []), c]);
  for (const [category, list] of grouped) {
    categories[category] = Math.round((list.reduce((n, c) => n + STATUS_SCORE[c.status], 0) / list.length) * 100);
  }
  const values = Object.values(categories);
  const overall = values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
  return { overall, categories };
}
