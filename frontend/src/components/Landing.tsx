import type { SavedAuditMeta } from "../history";
import { hostOf } from "../report";
import { ScoreRing } from "./ScoreRing";

const STEPS = [
  { title: "Instant health check", body: "Speed, SEO, accessibility and conversion basics, scored in about a second." },
  { title: "Spoken expert audit", body: "A consultant-style walkthrough you can listen to while it's still being written." },
  { title: "Clear next steps", body: "Three prioritized recommendations and a report you can copy straight into an email." },
];

interface Props {
  history: SavedAuditMeta[];
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

function timeAgo(ts: number) {
  const minutes = Math.round((Date.now() - ts) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(ts).toLocaleDateString();
}

export function Landing({ history, onOpen, onDelete }: Props) {
  return (
    <>
      <ol className="how-it-works">
        {STEPS.map((s, i) => (
          <li key={s.title} className="panel">
            <span className="how-number">{i + 1}</span>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
          </li>
        ))}
      </ol>

      {history.length > 0 && (
        <section className="history" aria-labelledby="history-title">
          <h2 id="history-title">Recent audits</h2>
          <ul>
            {history.map((a) => (
              <li key={a.id} className="history-item panel">
                <button type="button" className="history-open" onClick={() => onOpen(a.id)}>
                  <ScoreRing score={a.page.scores.overall} size={40} />
                  <span className="history-text">
                    <strong>{a.page.title || hostOf(a.url)}</strong>
                    <span className="muted small">
                      {hostOf(a.page.url)} · {timeAgo(a.createdAt)}
                    </span>
                  </span>
                </button>
                <button type="button" className="icon-button" aria-label={`Delete audit of ${hostOf(a.url)}`} title="Delete" onClick={() => onDelete(a.id)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
