import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { AuditEvent, AuditStage, PageSummary } from "../../shared/protocol";
import { fetchHealth, fetchVoices, streamAudit, type Health, type Voice } from "./api";
import { StreamingAudioPlayer } from "./audio-player";
import { Landing } from "./components/Landing";
import { PlayerBar } from "./components/PlayerBar";
import { Recommendations } from "./components/Recommendations";
import { ReportHeader } from "./components/ReportHeader";
import { Scorecard } from "./components/Scorecard";
import { Stepper } from "./components/Stepper";
import { Transcript } from "./components/Transcript";
import { VoicePicker } from "./components/VoicePicker";
import { deleteAudit, getAudit, listAudits, saveAudit, type AuditSummary, type Clause, type SavedAuditMeta } from "./history";
import { hostOf, toMarkdown } from "./report";

type Phase = "running" | "done" | "error" | "cancelled";

interface AuditState {
  id: string;
  url: string;
  voice: string;
  phase: Phase;
  stage: AuditStage;
  page: PageSummary | null;
  clauses: Clause[];
  audioReady: Set<number>;
  summary: AuditSummary | null;
  error: string;
  warning: string;
  fromHistory: boolean;
}

const EXAMPLES = ["stripe.com", "linear.app", "basecamp.com"];
const INTRO_CLAUSES = 2; // the greeting lines spoken before the audit itself

function loadSetting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`pitch-pulse:${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function storeSetting(key: string, value: unknown) {
  try {
    localStorage.setItem(`pitch-pulse:${key}`, JSON.stringify(value));
  } catch {
    // storage disabled: settings just won't persist
  }
}

function errorHint(message: string): string {
  if (/40[13]|blocked|forbidden/i.test(message)) return "Some sites block automated visitors. Try a different page on the same site, or another site.";
  if (/resolve|valid url|public domain/i.test(message)) return "Check the spelling of the address and try again.";
  if (/ollama|language model|model "/i.test(message)) return "The local language model isn't available. See the setup notice above.";
  if (/took longer|reach/i.test(message)) return "The site was slow or unreachable. It may be down; try again in a moment.";
  return "";
}

export function App() {
  const [input, setInput] = useState(() => new URLSearchParams(location.search).get("url") ?? "");
  const [voice, setVoice] = useState(() => loadSetting("voice", "af_heart"));
  const [speed, setSpeed] = useState(() => loadSetting("speed", 1));
  const [voices, setVoices] = useState<Voice[]>([]);
  const [health, setHealth] = useState<Health | null | undefined>(undefined);
  const [history, setHistory] = useState<SavedAuditMeta[]>([]);

  const [audit, setAudit] = useState<AuditState | null>(null);
  const [player, setPlayer] = useState<StreamingAudioPlayer | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const playerRef = useRef<StreamingAudioPlayer | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => storeSetting("voice", voice), [voice]);
  useEffect(() => storeSetting("speed", speed), [speed]);

  const refreshHistory = useCallback(() => listAudits().then(setHistory), []);
  useEffect(() => void refreshHistory(), [refreshHistory]);

  // Health + voices. Keep polling until both the LLM and the voice model are ready.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    let haveVoices = false;
    const poll = async () => {
      try {
        const h = await fetchHealth();
        if (cancelled) return;
        setHealth(h);
        if (h.tts.state === "ready" && !haveVoices) {
          const v = await fetchVoices();
          if (cancelled) return;
          haveVoices = true;
          setVoices(v.voices);
          setVoice((current) => (v.voices.some((x) => x.id === current) ? current : v.default));
        }
        if (h.tts.state !== "ready" || !h.llm.ok) timer = setTimeout(poll, 3000);
      } catch {
        if (cancelled) return;
        setHealth(null);
        timer = setTimeout(poll, 3000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const teardown = useCallback(async () => {
    abortRef.current?.abort();
    abortRef.current = null;
    const p = playerRef.current;
    playerRef.current = null;
    setPlayer(null);
    setActiveIndex(null);
    await p?.close();
  }, []);

  useEffect(() => () => void teardown(), [teardown]);

  const goHome = async () => {
    await teardown();
    setAudit(null);
    void refreshHistory();
    window.history.replaceState(null, "", location.pathname);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const start = async (e?: FormEvent, target = input) => {
    e?.preventDefault();
    const url = target.trim();
    if (!url) return;
    await teardown();

    const p = new StreamingAudioPlayer();
    const controller = new AbortController();
    playerRef.current = p;
    abortRef.current = controller;
    setPlayer(p);
    setInput(url);
    window.history.replaceState(null, "", `?url=${encodeURIComponent(url)}`);

    const id = crypto.randomUUID();
    // Mutable mirror of what arrives, used to save the finished audit.
    const live = { page: null as PageSummary | null, clauses: [] as Clause[], summary: null as AuditSummary | null, audio: new Map<number, Uint8Array>() };

    setAudit({
      id,
      url,
      voice,
      phase: "running",
      stage: "fetch",
      page: null,
      clauses: [],
      audioReady: new Set(),
      summary: null,
      error: "",
      warning: "",
      fromHistory: false,
    });
    const update = (fn: (a: AuditState) => AuditState) => setAudit((a) => (a && a.id === id ? fn(a) : a));

    const onEvent = (event: AuditEvent) => {
      switch (event.type) {
        case "status":
          update((a) => ({ ...a, stage: event.stage }));
          break;
        case "page":
          live.page = event.page;
          update((a) => ({ ...a, page: event.page }));
          break;
        case "clause":
          live.clauses.push({ index: event.index, text: event.text });
          update((a) => ({ ...a, clauses: [...a.clauses, { index: event.index, text: event.text }] }));
          break;
        case "summary":
          live.summary = { verdict: event.verdict, recommendations: event.recommendations };
          update((a) => ({ ...a, summary: live.summary }));
          break;
        case "warning":
          update((a) => ({ ...a, warning: event.message }));
          break;
        case "error":
          update((a) => ({ ...a, phase: "error", error: event.message }));
          break;
        case "done":
          update((a) => ({ ...a, phase: "done" }));
          if (live.page) {
            void saveAudit({
              id,
              url,
              voice,
              createdAt: Date.now(),
              page: live.page,
              clauses: live.clauses,
              summary: live.summary,
              audio: [...live.audio.entries()].map(([index, wav]) => ({ index, wav })),
            }).then(refreshHistory);
          }
          break;
      }
    };

    try {
      await streamAudit(
        { url, voice, speed },
        {
          onEvent,
          onAudio: (index, wav) => {
            live.audio.set(index, wav);
            p.enqueue(index, wav)
              .then(() => update((a) => ({ ...a, audioReady: new Set(a.audioReady).add(index) })))
              .catch(() => update((a) => ({ ...a, warning: "A sentence could not be played." })));
          },
        },
        controller.signal,
      );
      // Stream ended without "done" or "error" (e.g. the server restarted).
      update((a) => (a.phase === "running" ? { ...a, phase: "error", error: "The connection to the server was lost." } : a));
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      update((a) => ({ ...a, phase: "error", error: err?.message ?? "Connection failed" }));
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setAudit((a) => (a ? { ...a, phase: "cancelled" } : a));
  };

  const openSaved = async (id: string) => {
    const saved = await getAudit(id);
    if (!saved) return;
    await teardown();
    const p = new StreamingAudioPlayer({ autoplay: false });
    playerRef.current = p;
    setPlayer(p);
    setInput(saved.url);
    window.history.replaceState(null, "", `?url=${encodeURIComponent(saved.url)}`);
    setAudit({
      id: saved.id,
      url: saved.url,
      voice: saved.voice,
      phase: "done",
      stage: "voice",
      page: saved.page,
      clauses: saved.clauses,
      audioReady: new Set(saved.audio.map((a) => a.index)),
      summary: saved.summary,
      error: "",
      warning: "",
      fromHistory: true,
    });
    for (const { index, wav } of [...saved.audio].sort((a, b) => a.index - b.index)) await p.enqueue(index, wav);
  };

  const removeSaved = async (id: string) => {
    await deleteAudit(id);
    void refreshHistory();
  };

  const download = () => {
    const blob = player?.toWavBlob();
    if (!blob || !audit) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pitch-pulse-${hostOf(audit.page?.url ?? audit.url)}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const copyReport = async () => {
    if (!audit?.page) return;
    await navigator.clipboard.writeText(toMarkdown(audit.page, audit.summary, audit.clauses, INTRO_CLAUSES));
  };

  const seekTo = useCallback(
    (index: number) => {
      if (!player) return;
      player.seekToIndex(index);
      void player.play();
    },
    [player],
  );

  // Keyboard shortcuts: space = play/pause, ←/→ = previous/next sentence.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (!player || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(target.tagName) || target.isContentEditable) return;
      if (e.key === " ") {
        e.preventDefault();
        void (player.paused || player.atEnd ? player.play() : player.pause());
      } else if (e.key === "ArrowLeft") player.step(-1);
      else if (e.key === "ArrowRight") player.step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player]);

  useEffect(() => {
    if (!audit) document.title = "Pitch Pulse — Voice Website Audit";
    else document.title = `${audit.phase === "running" ? "Auditing " : ""}${hostOf(audit.page?.url ?? audit.url)} · Pitch Pulse`;
  }, [audit?.phase, audit?.url, audit?.page]);

  const running = audit?.phase === "running";
  const ttsLoading = health?.tts.state === "loading" || health?.tts.state === "idle";

  const banners = (
    <>
      {health === null && (
        <div className="banner error" role="alert">
          Can't reach the Pitch Pulse server. Start it with <code>bun run dev</code>.
        </div>
      )}
      {health && !health.llm.ok && (
        <div className="banner error" role="alert">
          {health.llm.message}
        </div>
      )}
      {health?.tts.state === "error" && (
        <div className="banner error" role="alert">
          Voice model failed to load: {health.tts.error}
        </div>
      )}
      {health && ttsLoading && <div className="banner info">Loading the voice model. The first run downloads about 330 MB, so it can take a minute or two.</div>}
    </>
  );

  const searchForm = (compact: boolean) => (
    <form className={`search${compact ? " compact" : ""}`} onSubmit={start} role="search">
      <input
        ref={compact ? undefined : inputRef}
        type="text"
        inputMode="url"
        autoComplete="url"
        spellCheck={false}
        autoFocus={!compact}
        placeholder={compact ? "Audit another site" : "yourcompany.com"}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        aria-label="Website URL"
        disabled={running}
      />
      {running ? (
        <button type="button" className="secondary" onClick={cancel}>
          Stop
        </button>
      ) : (
        <button type="submit" disabled={!input.trim()}>
          {compact ? "Audit" : "Audit my site"}
        </button>
      )}
    </form>
  );

  if (!audit) {
    return (
      <div className="app home">
        <div className="brand">
          <Logo />
          <span>Pitch Pulse</span>
        </div>
        <section className="hero">
          <h1>Hear what's holding your website back.</h1>
          <p className="tagline">
            Get a scored health check and a spoken expert audit of any website in under two minutes. It all runs on your own machine.
          </p>
          {banners}
          {searchForm(false)}
          <VoicePicker voices={voices} voice={voice} speed={speed} disabled={false} onVoice={setVoice} onSpeed={setSpeed} />
          <div className="examples">
            <span className="muted small">Try one:</span>
            {EXAMPLES.map((ex) => (
              <button key={ex} type="button" className="chip" onClick={() => start(undefined, ex)}>
                {ex}
              </button>
            ))}
          </div>
        </section>
        <Landing history={history} onOpen={openSaved} onDelete={removeSaved} />
        <Footer health={health} />
      </div>
    );
  }

  const writing = running && audit.stage !== "voice";

  return (
    <div className="app report">
      <div className="topbar">
        <button type="button" className="brand brand-button" onClick={goHome} title="Back to start">
          <Logo />
          <span>Pitch Pulse</span>
        </button>
        {searchForm(true)}
      </div>

      {banners}

      <ReportHeader
        url={audit.url}
        page={audit.page}
        verdict={audit.summary?.verdict ?? ""}
        canExport={!!player?.hasAudio && !running}
        onCopy={copyReport}
        onDownload={download}
      />

      {running && <Stepper stage={audit.stage} />}

      {audit.phase === "error" && (
        <div className="banner error error-card" role="alert">
          <div>
            <strong>{audit.error}</strong>
            {errorHint(audit.error) && <p>{errorHint(audit.error)}</p>}
          </div>
          <button type="button" className="secondary small" onClick={() => start(undefined, audit.url)}>
            Try again
          </button>
        </div>
      )}
      {audit.phase === "cancelled" && (
        <div className="banner warn error-card">
          <strong>Audit stopped.</strong>
          <button type="button" className="secondary small" onClick={() => start(undefined, audit.url)}>
            Run again
          </button>
        </div>
      )}
      {audit.warning && <div className="banner warn">{audit.warning}</div>}
      {audit.fromHistory && <div className="banner info">Saved audit from your history. Press play to listen again, or run a fresh audit above.</div>}

      {(audit.clauses.length > 0 || running) && <PlayerBar player={player} streaming={running} onIndexChange={setActiveIndex} />}

      <main className="results">
        <div className="results-main">
          <Recommendations summary={audit.summary} pending={running} />
          {audit.clauses.length > 0 && (
            <Transcript clauses={audit.clauses} activeIndex={activeIndex} audioReady={audit.audioReady} writing={writing} onSeek={seekTo} />
          )}
        </div>
        <aside className="results-side">
          {audit.page ? <Scorecard page={audit.page} /> : running && <div className="panel scorecard skeleton-card" aria-busy="true" />}
        </aside>
      </main>

      <Footer health={health} />
    </div>
  );
}

function Logo() {
  return (
    <span className="logo" aria-hidden>
      <span />
      <span />
      <span />
    </span>
  );
}

function Footer({ health }: { health: Health | null | undefined }) {
  return (
    <footer className="footer">
      Runs locally on open-source models: {health?.llm.model ?? "a local LLM"} via Ollama and Kokoro-82M text-to-speech. No paid APIs, and audits stay
      on your machine.
    </footer>
  );
}
