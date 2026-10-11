import { useEffect, useState } from "react";
import type { StreamingAudioPlayer } from "../audio-player";
import { Visualizer } from "./Visualizer";

function formatTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

interface Props {
  player: StreamingAudioPlayer | null;
  /** More audio is still on its way. */
  streaming: boolean;
  onIndexChange: (index: number | null) => void;
}

/** Sticky transport: play/pause, previous/next sentence, seek bar and a live visualizer. */
export function PlayerBar({ player, streaming, onIndexChange }: Props) {
  const [state, setState] = useState({ position: 0, duration: 0, paused: false, hasAudio: false, atEnd: false });

  useEffect(() => {
    if (!player) return;
    let frame = 0;
    let lastIndex: number | null | undefined;
    const tick = () => {
      const next = {
        position: player.position,
        duration: player.duration,
        paused: player.paused,
        hasAudio: player.hasAudio,
        atEnd: player.atEnd,
      };
      setState((prev) =>
        prev.position === next.position && prev.duration === next.duration && prev.paused === next.paused && prev.atEnd === next.atEnd
          ? prev
          : next,
      );
      const index = player.currentIndex();
      if (index !== lastIndex) onIndexChange((lastIndex = index));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [player, onIndexChange]);

  const finished = state.atEnd && !streaming;
  const waiting = state.atEnd && streaming && !state.paused;
  const playing = !state.paused && !finished;

  const toggle = () => {
    if (!player) return;
    void (playing ? player.pause() : player.play());
  };

  const label = !state.hasAudio
    ? "Preparing audio…"
    : waiting
      ? "Generating more audio…"
      : finished
        ? "Finished"
        : state.paused
          ? "Paused"
          : "Playing";

  return (
    <div className="player panel">
      <button
        type="button"
        className="round"
        onClick={toggle}
        disabled={!state.hasAudio}
        aria-label={finished ? "Replay" : playing ? "Pause" : "Play"}
        title={`${finished ? "Replay" : playing ? "Pause" : "Play"} (space)`}
      >
        {finished ? "↺" : playing ? "❚❚" : "▶"}
      </button>
      <button type="button" className="icon-button" onClick={() => player?.step(-1)} disabled={!state.hasAudio} aria-label="Previous sentence" title="Previous sentence (←)">
        ⏮
      </button>
      <button type="button" className="icon-button" onClick={() => player?.step(1)} disabled={!state.hasAudio} aria-label="Next sentence" title="Next sentence (→)">
        ⏭
      </button>

      <div className="player-body">
        <div className="player-top">
          <span className={`player-label${waiting ? " pulse-text" : ""}`}>{label}</span>
          {player && <Visualizer analyser={player.analyser} active={playing && state.hasAudio && !waiting} />}
        </div>
        <input
          type="range"
          className="seek"
          min={0}
          max={Math.max(state.duration, 0.01)}
          step={0.1}
          value={state.position}
          onChange={(e) => player?.seek(Number(e.target.value))}
          disabled={!state.hasAudio}
          aria-label="Seek"
          style={{ ["--progress" as string]: `${state.duration ? (state.position / state.duration) * 100 : 0}%` }}
        />
        <div className="player-time">
          <span>{formatTime(state.position)}</span>
          <span>
            {formatTime(state.duration)}
            {streaming ? "+" : ""}
          </span>
        </div>
      </div>
    </div>
  );
}
