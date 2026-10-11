import type { AuditSummary } from "../history";

/** The three headline actions, or a skeleton while the audit is still being written. */
export function Recommendations({ summary, pending }: { summary: AuditSummary | null; pending: boolean }) {
  if (!summary?.recommendations.length && !pending) return null;

  return (
    <section className="recommendations" aria-labelledby="recs-title">
      <h2 id="recs-title">Top recommendations</h2>
      {summary?.recommendations.length ? (
        <ol className="rec-list">
          {summary.recommendations.map((r, i) => (
            <li key={i} className="rec">
              <span className="rec-number">{i + 1}</span>
              <div>
                <div className="rec-title">
                  {r.title}
                  <span className={`impact ${r.impact}`}>{r.impact} impact</span>
                </div>
                <p>{r.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="rec-list" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rec skeleton">
              <span className="rec-number">{i + 1}</span>
              <div className="skeleton-lines">
                <span />
                <span />
              </div>
            </div>
          ))}
          <p className="muted small">Recommendations appear once the audit has been written.</p>
        </div>
      )}
    </section>
  );
}
