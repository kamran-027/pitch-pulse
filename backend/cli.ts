/**
 * Command-line client: streams an audit from a running server and saves it as one WAV file.
 *
 *   bun run cli https://example.com [out.wav] [--voice af_heart] [--server http://localhost:3000]
 */
import { FrameDecoder } from "../shared/protocol";
import { encodeWav } from "../shared/wav";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const [value] = args.splice(i, 2).slice(1);
  return value ?? fallback;
};

const server = flag("server", process.env.PITCH_PULSE_SERVER ?? "http://localhost:3000");
const voice = flag("voice", "");
const [target, outFile = "audit.wav"] = args;

if (!target) {
  console.error("Usage: bun run cli <url> [out.wav] [--voice af_heart] [--server http://localhost:3000]");
  process.exit(1);
}

const query = new URLSearchParams({ url: target, ...(voice ? { voice } : {}) });
const response = await fetch(`${server}/api/audit?${query}`);
if (!response.ok || !response.body) {
  console.error(`Request failed (${response.status}):`, await response.text());
  process.exit(1);
}

/** Reads the 16-bit PCM samples back out of a WAV produced by encodeWav. */
function pcmFromWav(wav: Uint8Array): { rate: number; samples: Float32Array } {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const rate = view.getUint32(24, true);
  const samples = new Float32Array((wav.length - 44) / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(44 + i * 2, true) / 0x8000;
  return { rate, samples };
}

const decoder = new FrameDecoder();
const parts = new Map<number, Float32Array>();
let sampleRate = 24_000;
let failed = false;

for await (const chunk of response.body) {
  for (const frame of decoder.push(chunk)) {
    if (frame.kind === "audio") {
      const { rate, samples } = pcmFromWav(frame.wav);
      sampleRate = rate;
      parts.set(frame.index, samples);
      continue;
    }
    const e = frame.event;
    if (e.type === "status") console.log(`… ${e.message}`);
    else if (e.type === "page") console.log(`✓ ${e.page.title || e.page.url} (${e.page.responseTimeMs} ms)`);
    else if (e.type === "clause") console.log(`  ${e.text}`);
    else if (e.type === "warning") console.warn(`! ${e.message}`);
    else if (e.type === "error") {
      console.error(`✗ ${e.message}`);
      failed = true;
    }
  }
}

if (parts.size === 0) {
  console.error("No audio received.");
  process.exit(1);
}

// Join clauses in order with a short natural pause between them.
const gap = new Float32Array(Math.round(sampleRate * 0.12));
const ordered = [...parts.entries()].sort(([a], [b]) => a - b).flatMap(([, s]) => [s, gap]);
const total = new Float32Array(ordered.reduce((n, s) => n + s.length, 0));
let offset = 0;
for (const s of ordered) {
  total.set(s, offset);
  offset += s.length;
}

await Bun.write(outFile, encodeWav(total, sampleRate));
console.log(`\nSaved ${(total.length / sampleRate).toFixed(1)}s of audio to ${outFile}`);
process.exit(failed ? 1 : 0);
