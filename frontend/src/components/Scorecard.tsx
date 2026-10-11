import { useState } from "react";
import type { Check, PageSummary } from "../../../shared/protocol";
import { CATEGORIES } from "../report";
import { scoreTone } from "./ScoreRing";

const ICON: Record<Check["status"], string> = { pass: "✓", warn: "!", fail: "✕" };
const ORDER: Record<Check["status"], number> = { fail: 0, warn: 1, pass: 2 };

/** Deterministic health checks, grouped by category, problems first. */
export function Scorecard({ page }: { page: PageSummary }) {
  const [showPassed, setShowPassed] = useState(false);
  const issues = page.checks.filter((c) => c.status !== "pass").length;

  return (
    <section className="panel scorecard" aria-labelledby="scorecard-title">
      <div className="panel-head">
        <h2 id="scorecard-title">Health checks</h2>
        <span className="muted small">{issues === 0 ? "All clear" : `${issues} to review`}</span>
      </div>

      <div className="category-bars">
        {CATEGORIES.map((category) => {
          const score = page.scores.categories[category] ?? 0;
          return (
            <div key={category} className="category-bar">
              <div className="category-bar-label">
                <span>{category}</span>
                <span className={`score-text ${scoreTone(score)}`}>{score}</span>
              </div>
              <div className="bar">
                <div className={`bar-fill ${scoreTone(score)}`} style={{ width: `${score}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      <ul className="checks">
        {[...page.checks]
          .filter((c) => showPassed || c.status !== "pass")
          .sort((a, b) => ORDER[a.status] - ORDER[b.status])
          .map((check) => (
            <li key={check.id} className={`check ${check.status}`}>
              <span className="check-icon" aria-label={check.status}>
                {ICON[check.status]}
              </span>
              <div>
                <div className="check-label">
                  {check.label} <span className="check-category">{check.category}</span>
                </div>
                <div className="check-detail">{check.detail}</div>
              </div>
            </li>
          ))}
      </ul>
      {page.checks.length - issues > 0 && (
        <button type="button" className="link-button" onClick={() => setShowPassed((v) => !v)}>
          {showPassed ? "Hide passed checks" : `Show ${page.checks.length - issues} passed checks`}
        </button>
      )}

      {page.ctas.length > 0 && (
        <>
          <h3>Calls to action found</h3>
          <div className="tags">
            {page.ctas.slice(0, 12).map((c) => (
              <span key={c} className="tag">
                {c}
              </span>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
