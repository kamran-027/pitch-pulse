import { KokoroTTS } from "kokoro-js";
import { config } from "../config";
import { encodeWav } from "../../../shared/wav";

export interface Voice {
  id: string;
  name: string;
  accent: "American" | "British";
  gender: string;
  grade: string;
}

type TtsState = "idle" | "loading" | "ready" | "error";

let state: TtsState = "idle";
let loadError = "";
let loading: Promise<KokoroTTS> | null = null;

// ONNX inference is not re-entrant on one session; run one generation at a time.
let queue: Promise<unknown> = Promise.resolve();

function load(): Promise<KokoroTTS> {
  if (!loading) {
    state = "loading";
    const started = performance.now();
    console.log(`[tts] Loading ${config.ttsModel} (${config.ttsDtype}). The first run downloads the model, which can take a minute...`);
    loading = KokoroTTS.from_pretrained(config.ttsModel, { dtype: config.ttsDtype, device: "cpu" })
      .then(async (tts) => {
        await tts.generate("Ready.", { voice: config.ttsVoice as any }); // JIT-warm the ONNX session
        state = "ready";
        console.log(`[tts] Ready in ${Math.round(performance.now() - started)} ms`);
        return tts;
      })
      .catch((error) => {
        state = "error";
        loadError = error?.message ?? String(error);
        loading = null; // allow a retry on the next request
        console.error("[tts] Failed to load model:", loadError);
        throw error;
      });
  }
  return loading;
}

/** Starts loading the model in the background so the first audit is fast. */
export function warmUpTts(): void {
  load().catch(() => {});
}

export function ttsStatus(): { state: TtsState; model: string; error?: string } {
  return { state, model: config.ttsModel, ...(state === "error" ? { error: loadError } : {}) };
}

export async function listVoices(): Promise<Voice[]> {
  const tts = await load();
  return Object.entries(tts.voices as Record<string, { name: string; gender: string; overallGrade: string }>).map(
    ([id, v]) => ({
      id,
      name: v.name,
      accent: id.startsWith("b") ? "British" : "American",
      gender: v.gender,
      grade: v.overallGrade,
    }),
  );
}

export async function isValidVoice(voice: string): Promise<boolean> {
  const tts = await load();
  return voice in tts.voices;
}

/** Synthesizes one clause to a 16-bit mono WAV (24 kHz). */
export async function synthesize(text: string, voice = config.ttsVoice, speed = config.ttsSpeed): Promise<Uint8Array> {
  const tts = await load();
  const job = queue.then(() => tts.generate(text, { voice: voice as any, speed }));
  queue = job.catch(() => {});
  const audio = await job;
  return encodeWav(audio.audio as Float32Array, audio.sampling_rate);
}
