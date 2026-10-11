import type { CheckCategory, PageSummary } from "../../shared/protocol";
import type { AuditSummary, Clause } from "./history";

export const CATEGORIES: CheckCategory[] = ["Speed", "SEO", "Accessibility", "Conversion"];
const ICON = { pass: "✅", warn: "⚠️", fail: "❌" } as const;

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A shareable Markdown write-up of the audit, e.g. to paste into an email to a prospect. */
export function toMarkdown(page: PageSummary, summary: AuditSummary | null, clauses: Clause[], skipIntro = 2): string {
  const lines = [`# Website audit: ${page.title || hostOf(page.url)}`, "", `${page.url}  `, `Audited ${new Date().toLocaleDateString()}`, ""];

  if (summary?.verdict) lines.push(`> ${summary.verdict}`, "");

  if (summary?.recommendations.length) {
    lines.push("## Top recommendations", "");
    summary.recommendations.forEach((r, i) => {
      lines.push(`${i + 1}. **${r.title}** _(${r.impact} impact)_  `, `   ${r.detail}`);
    });
    lines.push("");
  }

  lines.push(`## Health checks: ${page.scores.overall}/100`, "");
  for (const category of CATEGORIES) {
    const checks = page.checks.filter((c) => c.category === category);
    if (!checks.length) continue;
    lines.push(`**${category}** (${page.scores.categories[category]}/100)`, "");
    for (const c of checks) lines.push(`- ${ICON[c.status]} ${c.label}: ${c.detail}`);
    lines.push("");
  }

  const body = clauses.slice(skipIntro).map((c) => c.text).join(" ");
  if (body) lines.push("## Full audit", "", body, "");

  lines.push("---", "_Generated with Pitch Pulse_");
  return lines.join("\n");
}
