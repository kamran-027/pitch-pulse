import type { Check, Recommendation } from "../../shared/protocol";
import { chatJson, streamChat, type ChatMessage } from "./llm";
import type { ScrapedData } from "./scraper";

const SYSTEM_PROMPT = `You are an elite website consultant specialising in UX, technical quality and conversion rate optimisation.
You are giving a short, personalised spoken audit of a company's website. Your words go straight into a text-to-speech engine.

How to speak:
- Talk like a friendly expert on a call. Conversational, confident, direct.
- Plain sentences only. Never use markdown, bullet points, numbered lists, headings, emojis, asterisks or URLs.
- Short to medium sentences with clear punctuation so the voice can pause naturally.
- Say numbers the way a person would ("about one and a half seconds", "twelve images").
- Do not introduce yourself and do not say you are about to analyse the site; that has already been said. Jump straight into your first impression, and do not open with the word "first"; save "first", "second" and "finally" for the recommendations.

What to cover, in this order, using natural transitions:
1. First impression: what the business appears to do and whether that is instantly clear from the headline and description.
2. Technical health: response time, page weight, mobile viewport, HTTPS, accessibility gaps like missing image alt text, and SEO basics. Only use the measured facts provided; never invent metrics such as Lighthouse scores.
3. UX and messaging: clarity of the value proposition, heading structure, how scannable and persuasive the copy is.
4. Conversion: the calls to action you found, whether there is one obvious next step, forms and friction.
5. Finish with your three most important, specific recommendations, introduced as "first", "second" and "finally", then one encouraging closing sentence.

Ground every claim in the page data you are given. If something is unknown, do not guess. Keep the whole audit between 250 and 400 words.`;

const formatKb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
const list = (items: string[]) => (items.length ? items.map((i) => `"${i}"`).join(", ") : "none found");

/** Turns scraped data into a compact, factual brief for the model. Exported for tests. */
export function buildPageBrief(page: ScrapedData): string {
  const m = page.metrics;
  const lines = [
    `URL: ${m.finalUrl}${m.redirects ? ` (after ${m.redirects} redirect${m.redirects > 1 ? "s" : ""} from ${m.requestedUrl})` : ""}`,
    `Title: ${page.title || "(missing)"}`,
    `Meta description: ${page.description || "(missing)"}`,
    `Language attribute: ${page.lang || "(missing)"}`,
    "",
    "Measured technical facts (single server-side fetch of the HTML document only):",
    `- HTTPS: ${m.https ? "yes" : "no"}`,
    `- HTML response time: ${m.responseTimeMs} ms`,
    `- HTML size: ${formatKb(m.htmlBytes)}${m.compressed ? " (served compressed)" : ""}`,
    `- External scripts: ${page.scripts.external}, inline scripts: ${page.scripts.inline}, stylesheets: ${page.stylesheets}`,
    `- Mobile viewport meta tag: ${page.hasViewport ? "present" : "MISSING"}`,
    `- Canonical URL: ${page.canonical ? "present" : "missing"}`,
    `- Open Graph tags: ${page.hasOpenGraph ? "present" : "missing"}`,
    `- Favicon: ${page.hasFavicon ? "present" : "missing"}`,
    `- Structured data types: ${page.structuredDataTypes.join(", ") || "none"}`,
    `- Image alt text: ${
      page.images.total === 0
        ? "no images on the page"
        : page.images.missingAlt === 0
          ? `all ${page.images.total} images HAVE alt text (good, nothing to fix)`
          : `${page.images.missingAlt} of ${page.images.total} images are MISSING alt text`
    }`,
    `- Links: ${page.links.internal} internal, ${page.links.external} external`,
    `- Forms: ${page.forms.count ? `${page.forms.count} with ${page.forms.inputs} visible fields` : "none on this page"}`,
    `- Visible word count: ${page.wordCount}`,
    "",
    `H1 headings: ${list(page.headings.h1)}`,
    `H2 headings: ${list(page.headings.h2)}`,
    `H3 headings: ${list(page.headings.h3)}`,
    `Buttons and calls to action: ${list(page.ctas)}`,
  ];

  if (page.likelyClientRendered) {
    lines.push(
      "",
      "NOTE: Almost no text is present in the server-rendered HTML; the site is probably rendered with JavaScript. " +
        "Mention that search engines and slow devices may see a mostly empty page, and base the rest on what is available.",
    );
  }

  lines.push("", "Visible page text (truncated):", page.content || "(no visible text)");
  return lines.join("\n");
}

/** Streams the spoken audit, token by token. */
export async function* runAgentAudit(page: ScrapedData, signal?: AbortSignal): AsyncGenerator<string> {
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `Here is the data for the website you are auditing.\n\n${buildPageBrief(page)}` },
  ];
  yield* streamChat(messages, signal);
}

const SUMMARY_PROMPT = `You turn a spoken website audit into a structured summary for a written report.
Return only a JSON object with this exact shape:
{"verdict": string, "recommendations": [{"title": string, "detail": string, "impact": "high" | "medium" | "low"}]}

Rules:
- "verdict": one sentence (max 25 words) summing up the site's biggest strength and biggest opportunity.
- "recommendations": exactly 3 items, the most important actions from the audit, most impactful first.
- "title": an imperative action of at most 8 words, e.g. "Shorten the hero headline".
- "detail": one or two sentences explaining what to change and why it matters.
- Use only points made in the audit that agree with the verified checks. Do not invent new facts.`;

export interface AuditSummary {
  verdict: string;
  recommendations: Recommendation[];
}

const IMPACTS = new Set(["high", "medium", "low"]);
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Validates and normalizes model output; returns null if nothing usable came back. Exported for tests. */
export function parseSummary(raw: unknown): AuditSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const list = Array.isArray(obj.recommendations) ? obj.recommendations : [];
  const recommendations = list
    .map((item: any, i): Recommendation => ({
      title: text(item?.title, 90),
      detail: text(item?.detail ?? item?.description, 400),
      impact: IMPACTS.has(String(item?.impact).toLowerCase()) ? (String(item.impact).toLowerCase() as Recommendation["impact"]) : i === 0 ? "high" : "medium",
    }))
    .filter((r) => r.title)
    .slice(0, 3);
  const verdict = text(obj.verdict, 300);
  return recommendations.length || verdict ? { verdict, recommendations } : null;
}

/** Extracts a verdict and top recommendations from the finished spoken audit. */
export async function summarizeAudit(transcript: string, checks: Check[], signal?: AbortSignal): Promise<AuditSummary | null> {
  const facts = checks.map((c) => `- [${c.status.toUpperCase()}] ${c.category} / ${c.label}: ${c.detail}`).join("\n");
  const raw = await chatJson(
    [
      { role: "system", content: SUMMARY_PROMPT },
      {
        role: "user",
        content: `Verified checks (ground truth; never recommend fixing a PASS item, even if the transcript suggests it):\n${facts}\n\nAudit transcript:\n\n${transcript}`,
      },
    ],
    signal,
  );
  return parseSummary(raw);
}
