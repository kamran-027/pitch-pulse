# Pitch Pulse

**Pitch Pulse** gives any website a spoken UX, technical and conversion audit. Paste a URL and it fetches the page, measures it, has a language model write an expert critique, and reads it aloud while it's still being written. The transcript highlights in sync with the voice.

Everything runs **locally on open-source models**. There are no paid APIs and no API keys.

| Stage | Open-source component |
| --- | --- |
| Page analysis | [cheerio](https://cheerio.js.org/) + built-in metrics (response time, size, headings, CTAs, alt text, viewport, forms, structured data…) |
| Audit writing | Any OpenAI-compatible LLM server. The default is [Ollama](https://ollama.com) with `qwen2.5:7b` (Apache-2.0) |
| Voice | [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0), running in-process via [kokoro-js](https://www.npmjs.com/package/kokoro-js) / ONNX |
| UI | React + Vite, Web Audio API for gapless streaming playback |

## Quick start

Prerequisites: [Bun](https://bun.sh) ≥ 1.3 and [Ollama](https://ollama.com).

```bash
ollama pull qwen2.5:7b      # one-time, ~4.7 GB
bun install                 # from the repo root (Bun workspace)
bun run dev                 # API on :3000, UI on http://localhost:5173
```

On first start the server downloads the Kokoro voice model (~330 MB) into `node_modules/@huggingface/transformers/.cache`. The UI shows a banner until it's ready.

**Production / single process:** `bun run start` builds the UI and serves it, together with the API, from http://localhost:3000.

**Command line:** with the server running:

```bash
cd backend
bun run cli stripe.com stripe-audit.wav --voice bm_george
```

## How it works

```
URL ─► url-guard ─► scraper ─► agent (LLM, streamed tokens)
                       │              │
                       │      stream-aggregator (tokens → speakable clauses)
                       │              │
                       ▼              ▼
                 "page" event   "clause" event ──► Kokoro TTS (one clause at a time) ──► audio frame
                                                                    │
                       ◄──────────── framed binary stream ◄─────────┘
```

1. **Fetch safely.** `url-guard.ts` only allows public http(s) hosts and re-checks every redirect, which blocks SSRF against localhost, LANs and cloud metadata endpoints. The scraper enforces a 15 s timeout and a 3 MB cap.
2. **Analyse.** `scraper.ts` extracts the facts an auditor needs, so the model critiques real data instead of guessing. If the page has almost no server-rendered text, it is flagged as a client-rendered app.
3. **Write.** `agent.ts` builds a factual brief and streams a conversational audit from the LLM. While the model warms up, a short greeting is synthesized so you hear something within about 2 s.
4. **Speak.** `stream-aggregator.ts` splits tokens into clauses. It is aware of abbreviations, decimals, domains and quotes, merges tiny fragments and strips markdown. Kokoro synthesizes each clause while the LLM keeps writing.
5. **Stream.** Text and audio share one response, described below. The browser schedules each WAV clause back-to-back on an `AudioContext` and highlights the clause that's playing. The full audio can be downloaded as a single WAV.

If the client disconnects, LLM and TTS work stops immediately.

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/audit?url=&voice=&speed=` | Streams the audit (framed protocol below). `voice` defaults to `af_heart`, `speed` 0.5–2. |
| `GET /api/scrape?url=` | JSON page analysis + fetch metrics (no LLM/TTS). |
| `GET /api/voices` | Available Kokoro voices with quality grades. |
| `GET /api/health` | LLM reachability/model presence and voice model state. |

### Streaming protocol

The response is `application/octet-stream`, a sequence of frames:

```
[type: u8][length: u32 big-endian][payload]
```

- `0x01` **event**: UTF-8 JSON, one of `status`, `page`, `clause {index, text}`, `warning`, `error`, `done`
- `0x02` **audio**: `[clause index: u32 BE][16-bit mono WAV, 24 kHz]`

A clause's text always arrives before its audio. `shared/protocol.ts` has an isomorphic encoder and an incremental `FrameDecoder` used by the server, the CLI and the browser:

```ts
import { FrameDecoder } from "./shared/protocol";

const res = await fetch("http://localhost:3000/api/audit?url=example.com");
const decoder = new FrameDecoder();
for await (const chunk of res.body!) {
  for (const frame of decoder.push(chunk)) {
    if (frame.kind === "event") console.log(frame.event);
    else playWav(frame.index, frame.wav);
  }
}
```

## Configuration

All settings are optional environment variables. See [`backend/.env.example`](backend/.env.example); Bun loads `backend/.env` automatically.

| Variable | Default | Notes |
| --- | --- | --- |
| `LLM_BASE_URL` | `http://localhost:11434/v1` | Any OpenAI-compatible server: Ollama, LM Studio (`:1234/v1`), llama.cpp, vLLM… |
| `LLM_MODEL` | `qwen2.5:7b` | `qwen2.5:3b` or `llama3.2:3b` are ~2× faster on 8–16 GB machines |
| `LLM_API_KEY` | – | Only for hosted endpoints |
| `TTS_DTYPE` | `fp32` | `fp32`/`fp16` are ~2.7× faster than `q8` on Apple Silicon; `q8` is a ~90 MB download |
| `TTS_VOICE` | `af_heart` | See `/api/voices` |
| `TTS_SPEED` | `1` | |
| `MAX_CONTENT_CHARS` | `4000` | Page text sent to the LLM. Ollama's default context is 4096 tokens, so keep the prompt under ~3k tokens |
| `ALLOW_PRIVATE_URLS` | `false` | Set `true` only to audit localhost/LAN sites during development |
| `MAX_CONCURRENT_AUDITS` | `2` | Extra requests get HTTP 429 |
| `PORT` | `3000` | |

## Development

```bash
bun run test        # backend unit tests (protocol, aggregator, scraper, URL guard, SSE parser, WAV)
bun run typecheck   # backend + frontend
```

```
pitch-pulse/
├── shared/                 # isomorphic code used by server, CLI and browser
│   ├── protocol.ts         # frame encoder/decoder + event types
│   └── wav.ts              # 16-bit WAV encoder
├── backend/
│   ├── index.ts            # Express server (API + serves frontend/dist)
│   ├── cli.ts              # terminal client, saves a WAV
│   ├── src/
│   │   ├── config.ts
│   │   ├── url-guard.ts    # URL normalisation + SSRF protection
│   │   ├── scraper.ts      # safe fetch + HTML analysis
│   │   ├── llm.ts          # streaming OpenAI-compatible client
│   │   ├── agent.ts        # prompt + page brief
│   │   ├── stream-aggregator.ts
│   │   ├── audit-pipeline.ts
│   │   └── tts/index.ts    # Kokoro, serialized inference
│   └── test/
└── frontend/               # React + Vite UI
    └── src/{App,Visualizer}.tsx, audio-player.ts, api.ts
```

## Performance notes

On an Apple M5 (16 GB), the first audio plays after about 2 s and a full audit of about 2.5 minutes of speech finishes generating in about 1.5 minutes. Kokoro fp32 runs at about 5× real time on CPU. The LLM is the main cost. If speech starts slowly or pauses mid-audit, try a 3B model, close memory-heavy apps (Ollama slows down sharply when the machine is swapping), or lower `MAX_CONTENT_CHARS`.

## Limitations

- Only the HTML document is fetched. JavaScript-rendered content, images and other assets are not loaded, so "speed" means server response time and HTML weight, not a full Lighthouse run.
- Small local models occasionally misread facts. The brief is designed to keep them grounded, and larger models (for example `qwen2.5:14b`) give noticeably sharper audits if you have the RAM.

## License

MIT
