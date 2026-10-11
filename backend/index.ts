import express from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { encodeAudio, encodeEvent } from "../shared/protocol";
import { runAudit } from "./src/audit-pipeline";
import { config } from "./src/config";
import { checkLlm, warmUpLlm } from "./src/llm";
import { scrapeWebsite } from "./src/scraper";
import { isValidVoice, listVoices, synthesize, ttsStatus, warmUpTts } from "./src/tts";
import { UrlError } from "./src/url-guard";

const app = express();
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", process.env.CORS_ORIGIN ?? "*");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
  next();
});

app.get("/api/health", async (_req, res) => {
  const llm = await checkLlm();
  const tts = ttsStatus();
  res.json({ ok: llm.ok && tts.state !== "error", llm, tts });
});

app.get("/api/voices", async (_req, res) => {
  try {
    res.json({ default: config.ttsVoice, voices: await listVoices() });
  } catch (error: any) {
    res.status(503).json({ error: `Voice model unavailable: ${error.message}` });
  }
});

const previewCache = new Map<string, Uint8Array>();

app.get("/api/voices/:id/preview", async (req, res) => {
  try {
    const voice = (await listVoices()).find((v) => v.id === req.params.id);
    if (!voice) {
      res.status(404).json({ error: "Unknown voice" });
      return;
    }
    let wav = previewCache.get(voice.id);
    if (!wav) {
      wav = await synthesize(`Hi, I'm ${voice.name}. This is how your website audit will sound.`, voice.id);
      previewCache.set(voice.id, wav);
    }
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.end(Buffer.from(wav));
  } catch (error: any) {
    res.status(503).json({ error: `Voice model unavailable: ${error.message}` });
  }
});

app.get("/api/scrape", async (req, res) => {
  const url = String(req.query.url ?? "");
  if (!url) {
    res.status(400).json({ error: "Missing url parameter" });
    return;
  }
  try {
    res.json(await scrapeWebsite(url));
  } catch (error: any) {
    if (error instanceof UrlError) {
      res.status(400).json({ error: error.message });
    } else {
      console.error("[scrape] Failed:", error);
      res.status(500).json({ error: "Failed to scrape the page." });
    }
  }
});

let activeAudits = 0;

app.get("/api/audit", async (req, res) => {
  const url = String(req.query.url ?? "");
  const voice = req.query.voice ? String(req.query.voice) : config.ttsVoice;
  const speed = req.query.speed ? Number(req.query.speed) : config.ttsSpeed;

  if (!url) {
    res.status(400).json({ error: "Missing url parameter" });
    return;
  }
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
    res.status(400).json({ error: "speed must be between 0.5 and 2" });
    return;
  }
  if (activeAudits >= config.maxConcurrentAudits) {
    res.status(429).json({ error: "The server is busy with other audits. Please try again in a minute." });
    return;
  }
  try {
    if (!(await isValidVoice(voice))) {
      res.status(400).json({ error: `Unknown voice "${voice}"` });
      return;
    }
  } catch (error: any) {
    res.status(503).json({ error: `Voice model unavailable: ${error.message}` });
    return;
  }

  activeAudits++;
  const controller = new AbortController();
  // Stop LLM/TTS work when the listener goes away. Bun's node:http does not emit
  // res "close" on client disconnect, so also watch the socket.
  const onDisconnect = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on("close", onDisconnect);
  req.socket.once("close", onDisconnect);

  res.status(200);
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no"); // disable proxy buffering (nginx)
  res.flushHeaders();

  const write = (bytes: Uint8Array) => {
    if (!controller.signal.aborted) res.write(bytes);
  };

  console.log(`[audit] Start ${url} (voice=${voice}, speed=${speed})`);
  const started = performance.now();
  try {
    await runAudit(
      url,
      {
        event: (event) => write(encodeEvent(event)),
        audio: (index, wav) => write(encodeAudio(index, wav)),
      },
      { voice, speed, signal: controller.signal },
    );
  } finally {
    req.socket.off("close", onDisconnect); // keep-alive sockets are reused across requests
    activeAudits--;
    console.log(
      `[audit] ${controller.signal.aborted ? "Cancelled" : "Finished"} ${url} in ${Math.round(performance.now() - started)} ms`,
    );
    if (!res.writableEnded) res.end();
  }
});

// Serve the built frontend (bun run build) so production is a single process.
const frontendDist = join(import.meta.dir, "..", "frontend", "dist");
if (existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get("/{*splat}", (_req, res) => res.sendFile(join(frontendDist, "index.html")));
}

app.listen(config.port, async () => {
  console.log(`Pitch Pulse API listening on http://localhost:${config.port}`);
  warmUpTts();
  const llm = await checkLlm();
  console.log(llm.ok ? `[llm] Using ${llm.model} at ${llm.baseUrl}` : `[llm] WARNING: ${llm.message}`);
  if (llm.ok) void warmUpLlm();
});
