import { encodeWav } from "../../shared/wav";

interface Clip {
  index: number;
  buffer: AudioBuffer;
  /** Start position on the audit timeline, in seconds. */
  offset: number;
}

const GAP_SECONDS = 0.12;
const START_DELAY = 0.05;

/**
 * Seekable, gapless playback of streamed WAV clauses using the Web Audio API.
 *
 * Clauses are laid out on a timeline as they arrive. Playback maps timeline position to
 * AudioContext time through an anchor (`anchorCtx` ↔ `anchorPos`); seeking re-anchors and
 * reschedules. Pausing suspends the context, which freezes its clock, so anchors stay valid.
 * If playback catches up with synthesis (an underrun), the next clause re-anchors on arrival.
 */
export class StreamingAudioPlayer {
  readonly ctx: AudioContext;
  readonly analyser: AnalyserNode;
  private clips: Clip[] = [];
  private end = 0; // timeline end including trailing gap
  private anchorCtx = 0;
  private anchorPos = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private decodeChain: Promise<void> = Promise.resolve();

  /** Pass `autoplay: false` to start paused (e.g. when reopening a saved audit). */
  constructor({ autoplay = true } = {}) {
    // Construct inside a user gesture (click/submit) to satisfy browser autoplay rules.
    this.ctx = new AudioContext();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.7;
    this.analyser.connect(this.ctx.destination);
    if (!autoplay) void this.ctx.suspend();
  }

  /** Adds a clause to the end of the timeline. Decoding is chained to keep arrival order. */
  enqueue(index: number, wav: Uint8Array): Promise<void> {
    this.decodeChain = this.decodeChain.then(async () => {
      if (this.ctx.state === "closed") return;
      const buffer = await this.ctx.decodeAudioData(wav.slice().buffer); // decode detaches its input
      const clip: Clip = { index, buffer, offset: this.end };
      this.clips.push(clip);
      this.end = clip.offset + buffer.duration + GAP_SECONDS;

      if (this.rawPosition() >= clip.offset) {
        // Underrun (or very first clip): start this clause right away.
        this.anchorPos = clip.offset;
        this.anchorCtx = this.ctx.currentTime + START_DELAY;
      }
      this.schedule(clip, this.anchorPos);
    });
    return this.decodeChain;
  }

  private rawPosition(): number {
    return this.anchorPos + (this.ctx.currentTime - this.anchorCtx);
  }

  /** Current timeline position in seconds. */
  get position(): number {
    return Math.min(Math.max(this.rawPosition(), 0), this.duration);
  }

  /** Total seconds of audio received so far. */
  get duration(): number {
    return Math.max(0, this.end - GAP_SECONDS);
  }

  get hasAudio(): boolean {
    return this.clips.length > 0;
  }

  get paused(): boolean {
    return this.ctx.state === "suspended";
  }

  /** True when playback has reached the end of everything received. */
  get atEnd(): boolean {
    return this.hasAudio && this.rawPosition() >= this.duration;
  }

  /** Index of the clause at the playhead, or null if nothing is playing yet. */
  currentIndex(): number | null {
    const pos = this.rawPosition();
    if (!this.hasAudio || pos < 0) return null;
    for (const clip of this.clips) {
      if (pos >= clip.offset && pos < clip.offset + clip.buffer.duration + GAP_SECONDS) return clip.index;
    }
    return pos >= this.duration ? (this.clips.at(-1)?.index ?? null) : null;
  }

  has(index: number): boolean {
    return this.clips.some((c) => c.index === index);
  }

  private schedule(clip: Clip, fromPos: number) {
    const clipEnd = clip.offset + clip.buffer.duration;
    if (clipEnd <= fromPos) return;

    const source = this.ctx.createBufferSource();
    source.buffer = clip.buffer;
    source.connect(this.analyser);
    source.onended = () => this.sources.delete(source);
    this.sources.add(source);

    if (clip.offset >= fromPos) source.start(this.anchorCtx + (clip.offset - fromPos));
    else source.start(this.anchorCtx, fromPos - clip.offset);
  }

  private stopSources() {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // never started
      }
    }
    this.sources.clear();
  }

  /** Jumps to a timeline position (seconds). Keeps the paused/playing state. */
  seek(position: number) {
    this.stopSources();
    this.anchorPos = Math.min(Math.max(position, 0), this.duration);
    this.anchorCtx = this.ctx.currentTime + START_DELAY;
    for (const clip of this.clips) this.schedule(clip, this.anchorPos);
  }

  /** Jumps to the start of a clause. Returns false if its audio has not arrived yet. */
  seekToIndex(index: number): boolean {
    const clip = this.clips.find((c) => c.index === index);
    if (!clip) return false;
    this.seek(clip.offset);
    return true;
  }

  /** Moves to the previous/next clause relative to the playhead. */
  step(direction: -1 | 1) {
    const current = this.currentIndex();
    const i = this.clips.findIndex((c) => c.index === current);
    const target = this.clips[Math.min(Math.max(i + direction, 0), this.clips.length - 1)];
    if (target) this.seek(target.offset);
  }

  async play() {
    if (this.atEnd) this.seek(0);
    await this.ctx.resume();
  }

  pause() {
    return this.ctx.suspend();
  }

  async close() {
    this.stopSources();
    if (this.ctx.state !== "closed") await this.ctx.close();
  }

  /** Joins all received clauses into one downloadable WAV file. */
  toWavBlob(): Blob | null {
    if (this.clips.length === 0) return null;
    const rate = this.clips[0]!.buffer.sampleRate;
    const samples = new Float32Array(Math.ceil(this.duration * rate) + this.clips.length); // slack for rounding
    for (const clip of this.clips) samples.set(clip.buffer.getChannelData(0), Math.round(clip.offset * rate));
    return new Blob([encodeWav(samples, rate) as Uint8Array<ArrayBuffer>], { type: "audio/wav" });
  }
}
