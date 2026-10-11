import { useEffect, useRef } from "react";
import type { Clause } from "../history";

interface Props {
  clauses: Clause[];
  activeIndex: number | null;
  audioReady: Set<number>;
  writing: boolean;
  onSeek: (index: number) => void;
}

const FOLLOW_PAUSE_MS = 5000;

/** Full spoken audit. Click a sentence to jump to it; follows playback unless the user is scrolling. */
export function Transcript({ clauses, activeIndex, audioReady, writing, onSeek }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const lastUserScroll = useRef(0);

  useEffect(() => {
    const mark = () => (lastUserScroll.current = Date.now());
    window.addEventListener("wheel", mark, { passive: true });
    window.addEventListener("touchmove", mark, { passive: true });
    return () => {
      window.removeEventListener("wheel", mark);
      window.removeEventListener("touchmove", mark);
    };
  }, []);

  useEffect(() => {
    if (activeIndex === null || Date.now() - lastUserScroll.current < FOLLOW_PAUSE_MS) return;
    const el = ref.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Keep clear of the sticky player at the top.
    if (rect.top < 140 || rect.bottom > window.innerHeight - 40) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeIndex]);

  return (
    <section className="panel transcript-panel" aria-labelledby="transcript-title">
      <div className="panel-head">
        <h2 id="transcript-title">Spoken audit</h2>
        <span className="muted small">Click any sentence to jump to it</span>
      </div>
      <div className="transcript" ref={ref}>
        {clauses.map((c) => {
          const ready = audioReady.has(c.index);
          return (
            <span
              key={c.index}
              data-index={c.index}
              role="button"
              tabIndex={ready ? 0 : -1}
              aria-disabled={!ready}
              className={`clause${c.index === activeIndex ? " active" : ""}${ready ? "" : " pending"}`}
              onClick={() => ready && onSeek(c.index)}
              onKeyDown={(e) => {
                if (ready && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onSeek(c.index);
                }
              }}
            >
              {c.text}{" "}
            </span>
          );
        })}
        {writing && <span className="typing" aria-label="Writing">●●●</span>}
      </div>
    </section>
  );
}
