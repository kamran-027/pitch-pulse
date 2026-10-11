import { useRef, useState } from "react";
import { voicePreviewUrl, type Voice } from "../api";

const GRADE_ORDER = ["A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F+", "F", "F-"];

interface Props {
  voices: Voice[];
  voice: string;
  speed: number;
  disabled: boolean;
  onVoice: (voice: string) => void;
  onSpeed: (speed: number) => void;
}

export function VoicePicker({ voices, voice, speed, disabled, onVoice, onSpeed }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const sorted = [...voices].sort(
    (a, b) => GRADE_ORDER.indexOf(a.grade) - GRADE_ORDER.indexOf(b.grade) || a.name.localeCompare(b.name),
  );

  const preview = () => {
    audioRef.current?.pause();
    const audio = new Audio(voicePreviewUrl(voice));
    audio.playbackRate = speed;
    audioRef.current = audio;
    setPreviewing(true);
    audio.onended = audio.onerror = () => setPreviewing(false);
    audio.play().catch(() => setPreviewing(false));
  };

  return (
    <div className="options">
      <label>
        <span>Voice</span>
        <select value={voice} onChange={(e) => onVoice(e.target.value)} disabled={disabled || voices.length === 0}>
          {sorted.length === 0 && <option value={voice}>Loading voices…</option>}
          {(["American", "British"] as const).map((accent) => (
            <optgroup key={accent} label={accent}>
              {sorted
                .filter((v) => v.accent === accent)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.gender.toLowerCase()}){v.grade.startsWith("A") || v.grade.startsWith("B") ? " ★" : ""}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <button type="button" className="chip" onClick={preview} disabled={voices.length === 0 || previewing}>
        {previewing ? "Playing…" : "▶ Preview"}
      </button>
      <label>
        <span>Speed</span>
        <input type="range" min={0.8} max={1.3} step={0.05} value={speed} onChange={(e) => onSpeed(Number(e.target.value))} disabled={disabled} />
        <span className="muted tabular">{speed.toFixed(2)}×</span>
      </label>
    </div>
  );
}
