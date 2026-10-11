import * as cheerio from "cheerio";
import { config } from "./config";
import { assertPublicHost, normalizeUrl, UrlError } from "./url-guard";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";
const MAX_REDIRECTS = 5;

export interface FetchMetrics {
  requestedUrl: string;
  finalUrl: string;
  statusCode: number;
  responseTimeMs: number;
  htmlBytes: number;
  redirects: number;
  https: boolean;
  compressed: boolean;
}

export interface PageAnalysis {
  title: string;
  description: string;
  lang: string;
  canonical: string;
  hasViewport: boolean;
  hasOpenGraph: boolean;
  hasFavicon: boolean;
  /** Absolute URLs for display; empty when absent. */
  image: string;
  favicon: string;
  structuredDataTypes: string[];
  headings: { h1: string[]; h2: string[]; h3: string[] };
  ctas: string[];
  forms: { count: number; inputs: number };
  images: { total: number; missingAlt: number };
  links: { internal: number; external: number };
  scripts: { external: number; inline: number };
  stylesheets: number;
  wordCount: number;
  likelyClientRendered: boolean;
  content: string;
}

export interface ScrapedData extends PageAnalysis {
  metrics: FetchMetrics;
}

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

const NON_CTA_TEXT =
  /^(menu|close|back|next|previous|prev|toggle.*|open menu|close menu|search|skip.*|play|pause|mute|unmute|accept( all)?( cookies)?|reject( all)?|dismiss|ok|got it|cookie settings|[×x✕<>‹›←→]|\d+)$/i;

function absoluteUrl(href: string | undefined, base: URL): string {
  if (!href) return "";
  try {
    const url = new URL(href.trim(), base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

/** Shortens text at a word boundary, adding an ellipsis. */
export function truncateWords(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > maxLength / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

function uniqueNonEmpty(values: string[], limit: number, maxLength = 160): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = truncateWords(clean(raw), maxLength);
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Pure HTML analysis: extracts the signals an auditor actually needs (messaging,
 * calls-to-action, accessibility and SEO basics) plus a trimmed copy of the visible text.
 */
export function analyzeHtml(html: string, pageUrl: string): PageAnalysis {
  const $ = cheerio.load(html);
  const base = new URL(pageUrl);

  const title = clean($("title").first().text()) || clean($("meta[property='og:title']").attr("content"));
  const description =
    clean($("meta[name='description']").attr("content")) || clean($("meta[property='og:description']").attr("content"));

  const structuredDataTypes: string[] = [];
  $("script[type='application/ld+json']").each((_, el) => {
    try {
      const data = JSON.parse($(el).text());
      const nodes = Array.isArray(data) ? data : data["@graph"] ?? [data];
      for (const node of nodes) {
        const type = node?.["@type"];
        if (type) structuredDataTypes.push(...(Array.isArray(type) ? type : [type]));
      }
    } catch {
      // Malformed JSON-LD is common; ignore it.
    }
  });

  let internal = 0;
  let external = 0;
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    if (href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) return;
    try {
      new URL(href, base).hostname === base.hostname ? internal++ : external++;
    } catch {
      // Ignore unparsable hrefs.
    }
  });

  // Calls to action. Links styled as buttons and form submits are what visitors act on;
  // plain <button>s are mostly UI widgets (menus, tabs, carousels, product mockups), so
  // they only count when a page has no link-style CTAs at all.
  const ctaText = (el: Parameters<typeof $>[0]): string => {
    const $el = $(el);
    if ($el.is("[aria-expanded], [aria-haspopup], [aria-controls], [disabled]")) return "";
    if ($el.closest("[hidden], [aria-hidden='true'], dialog, template, [role='menu'], [role='tablist']").length) return "";
    let text = clean($el.text() || $el.attr("value") || $el.attr("aria-label"));
    const half = text.length / 2;
    if (Number.isInteger(half) && text.slice(0, half) === text.slice(half)) text = text.slice(0, half); // "Sign inSign in"
    if (text.length < 2 || text.length > 50 || NON_CTA_TEXT.test(text)) return "";
    return text;
  };
  const collect = (selector: string) => $(selector).map((_, el) => ctaText(el)).get().filter(Boolean);
  const primaryCtas = collect(
    "a[role='button'], a[class*='btn'], a[class*='button'], a[class*='Button'], a[class*='cta'], a[class*='CTA'], input[type='submit'], button[type='submit'], form button",
  );
  const ctaTexts = primaryCtas.length ? primaryCtas : collect("button, input[type='button']");

  const images = $("img");
  const missingAlt = images.filter((_, el) => $(el).attr("alt") === undefined).length;

  const scriptsExternal = $("script[src]").length;
  const scriptsInline = $("script:not([src])").not("[type='application/ld+json']").length;

  const headings = {
    h1: uniqueNonEmpty($("h1").map((_, el) => $(el).text()).get(), 5),
    h2: uniqueNonEmpty($("h2").map((_, el) => $(el).text()).get(), 12),
    h3: uniqueNonEmpty($("h3").map((_, el) => $(el).text()).get(), 12),
  };

  // Visible text: drop non-content and site chrome. Keep <header>, which often holds the hero.
  $("script, style, noscript, svg, iframe, template, nav, footer, [aria-hidden='true']").remove();
  const fullText = clean($("body").text());
  const wordCount = fullText ? fullText.split(" ").length : 0;
  const content =
    fullText.length > config.maxContentChars ? `${fullText.slice(0, config.maxContentChars)}…` : fullText;

  return {
    title,
    description,
    lang: clean($("html").attr("lang")),
    canonical: clean($("link[rel='canonical']").attr("href")),
    hasViewport: $("meta[name='viewport']").length > 0,
    hasOpenGraph: $("meta[property^='og:']").length > 0,
    hasFavicon: $("link[rel~='icon']").length > 0,
    image: absoluteUrl($("meta[property='og:image']").attr("content") ?? $("meta[name='twitter:image']").attr("content"), base),
    favicon: absoluteUrl($("link[rel~='icon']").first().attr("href") ?? "/favicon.ico", base),
    structuredDataTypes: uniqueNonEmpty(structuredDataTypes, 10),
    headings,
    ctas: uniqueNonEmpty(ctaTexts, 15, 60),
    forms: { count: $("form").length, inputs: $("form input:not([type='hidden']), form textarea, form select").length },
    images: { total: images.length, missingAlt },
    links: { internal, external },
    scripts: { external: scriptsExternal, inline: scriptsInline },
    stylesheets: $("link[rel='stylesheet']").length,
    wordCount,
    // Very little server-rendered text but lots of JS usually means a client-side app shell.
    likelyClientRendered: wordCount < 60 && scriptsExternal > 0,
    content,
  };
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      throw new UrlError(`The page is larger than ${Math.round(maxBytes / 1024 / 1024)} MB and was not audited.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Fetches a page safely (public hosts only, redirects re-validated, timeout and size cap)
 * and returns the HTML analysis together with basic performance metrics.
 */
export async function scrapeWebsite(input: string, signal?: AbortSignal): Promise<ScrapedData> {
  let url = normalizeUrl(input);
  const requestedUrl = url.toString();
  const timeout = AbortSignal.timeout(config.fetchTimeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const started = performance.now();
  let response: Response | undefined;
  let redirects = 0;

  try {
    for (; redirects <= MAX_REDIRECTS; redirects++) {
      await assertPublicHost(url);
      response = await fetch(url, {
        redirect: "manual",
        signal: combined,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        url = normalizeUrl(new URL(location, url).toString());
        continue;
      }
      break;
    }
  } catch (error: any) {
    if (error instanceof UrlError) throw error;
    if (error?.name === "TimeoutError") {
      throw new UrlError(`The site took longer than ${config.fetchTimeoutMs / 1000}s to respond.`);
    }
    if (error?.name === "AbortError") throw error;
    throw new UrlError(`Could not reach ${url.hostname}: ${error?.message ?? "network error"}`);
  }

  if (!response || redirects > MAX_REDIRECTS) throw new UrlError("Too many redirects.");
  if (!response.ok) {
    throw new UrlError(`The site responded with ${response.status} ${response.statusText}.`.trim());
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType && !/html|xml/i.test(contentType)) {
    throw new UrlError(`That URL returned "${contentType.split(";")[0]}", not a web page.`);
  }

  const bytes = await readCapped(response, config.maxHtmlBytes);
  const responseTimeMs = Math.round(performance.now() - started);
  const html = new TextDecoder().decode(bytes);
  const finalUrl = url.toString();

  return {
    ...analyzeHtml(html, finalUrl),
    metrics: {
      requestedUrl,
      finalUrl,
      statusCode: response.status,
      responseTimeMs,
      htmlBytes: bytes.length,
      redirects,
      https: url.protocol === "https:",
      compressed: /gzip|br|deflate|zstd/i.test(response.headers.get("content-encoding") ?? ""),
    },
  };
}
