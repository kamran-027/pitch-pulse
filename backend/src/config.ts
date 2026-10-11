/**
 * Central configuration. Every value has a sensible free/local default so the app
 * runs with zero environment setup as long as Ollama is running.
 */

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: int("PORT", 3000),

  // Any OpenAI-compatible chat endpoint: Ollama (default), LM Studio, llama.cpp, vLLM, Groq free tier...
  llmBaseUrl: (process.env.LLM_BASE_URL ?? "http://localhost:11434/v1").replace(/\/+$/, ""),
  llmModel: process.env.LLM_MODEL ?? "qwen2.5:7b",
  llmApiKey: process.env.LLM_API_KEY ?? "",
  llmTemperature: Number(process.env.LLM_TEMPERATURE ?? 0.6),

  // Kokoro-82M (Apache-2.0), runs locally on CPU via ONNX.
  // fp32 (~330 MB) is ~2.7x faster than q8 on Apple Silicon/modern CPUs; use "q8" (~90 MB) if download size matters.
  ttsModel: process.env.TTS_MODEL ?? "onnx-community/Kokoro-82M-v1.0-ONNX",
  ttsDtype: (process.env.TTS_DTYPE ?? "fp32") as "fp32" | "fp16" | "q8" | "q4" | "q4f16",
  ttsVoice: process.env.TTS_VOICE ?? "af_heart",
  ttsSpeed: Number(process.env.TTS_SPEED ?? 1),

  // Scraper safety limits.
  fetchTimeoutMs: int("FETCH_TIMEOUT_MS", 15_000),
  maxHtmlBytes: int("MAX_HTML_BYTES", 3 * 1024 * 1024),
  maxContentChars: int("MAX_CONTENT_CHARS", 4_000),
  // Set to "true" only for local development if you need to audit localhost / LAN sites.
  allowPrivateUrls: process.env.ALLOW_PRIVATE_URLS === "true",

  maxConcurrentAudits: int("MAX_CONCURRENT_AUDITS", 2),
};
