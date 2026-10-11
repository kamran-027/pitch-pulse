import { FrameDecoder, type AuditEvent } from "../../shared/protocol";

export interface Voice {
  id: string;
  name: string;
  accent: "American" | "British";
  gender: string;
  grade: string;
}

export interface Health {
  ok: boolean;
  llm: { ok: boolean; baseUrl: string; model: string; message?: string };
  tts: { state: "idle" | "loading" | "ready" | "error"; model: string; error?: string };
}

export async function fetchHealth(): Promise<Health> {
  const res = await fetch("/api/health");
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  return res.json();
}

export async function fetchVoices(): Promise<{ default: string; voices: Voice[] }> {
  const res = await fetch("/api/voices");
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Could not load voices");
  return res.json();
}

export interface AuditHandlers {
  onEvent(event: AuditEvent): void;
  onAudio(index: number, wav: Uint8Array): void;
}

/** Streams /api/audit and dispatches decoded frames until the response ends or is aborted. */
export async function streamAudit(
  params: { url: string; voice: string; speed: number },
  handlers: AuditHandlers,
  signal: AbortSignal,
): Promise<void> {
  const query = new URLSearchParams({ url: params.url, voice: params.voice, speed: String(params.speed) });
  const res = await fetch(`/api/audit?${query}`, { signal });

  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }

  const decoder = new FrameDecoder();
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const frame of decoder.push(value)) {
      if (frame.kind === "event") handlers.onEvent(frame.event);
      else handlers.onAudio(frame.index, frame.wav);
    }
  }
}

export const voicePreviewUrl = (voice: string) => `/api/voices/${encodeURIComponent(voice)}/preview`;
