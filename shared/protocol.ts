/**
 * Pitch Pulse streaming protocol (isomorphic: used by the server, the CLI and the browser).
 *
 * The /api/audit response body is a sequence of frames:
 *
 *   [type: u8][length: u32 big-endian][payload: `length` bytes]
 *
 * Frame types:
 *   0x01 EVENT  payload is UTF-8 JSON matching `AuditEvent`
 *   0x02 AUDIO  payload is [clause index: u32 big-endian][WAV file bytes]
 *
 * Clause text arrives as an EVENT before its AUDIO frame, so clients can show the
 * transcript immediately and highlight each clause as its audio plays.
 */

export const FRAME_EVENT = 0x01;
export const FRAME_AUDIO = 0x02;
export const FRAME_HEADER_BYTES = 5;

export type CheckCategory = "Speed" | "SEO" | "Accessibility" | "Conversion";

export interface Check {
  id: string;
  category: CheckCategory;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface PageSummary {
  url: string;
  title: string;
  description: string;
  image: string;
  favicon: string;
  statusCode: number;
  responseTimeMs: number;
  htmlBytes: number;
  wordCount: number;
  h1: string[];
  ctas: string[];
  likelyClientRendered: boolean;
  checks: Check[];
  scores: { overall: number; categories: Record<CheckCategory, number> };
}

export interface Recommendation {
  title: string;
  detail: string;
  impact: "high" | "medium" | "low";
}

/** Pipeline stages, in order. */
export type AuditStage = "fetch" | "write" | "voice";

export type AuditEvent =
  | { type: "status"; stage: AuditStage; message: string }
  | { type: "page"; page: PageSummary }
  | { type: "clause"; index: number; text: string }
  | { type: "summary"; verdict: string; recommendations: Recommendation[] }
  | { type: "warning"; message: string }
  | { type: "error"; message: string }
  | { type: "done"; clauses: number };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function frame(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(FRAME_HEADER_BYTES + payload.length);
  const view = new DataView(out.buffer);
  view.setUint8(0, type);
  view.setUint32(1, payload.length, false);
  out.set(payload, FRAME_HEADER_BYTES);
  return out;
}

export function encodeEvent(event: AuditEvent): Uint8Array {
  return frame(FRAME_EVENT, encoder.encode(JSON.stringify(event)));
}

export function encodeAudio(index: number, wav: Uint8Array): Uint8Array {
  const payload = new Uint8Array(4 + wav.length);
  new DataView(payload.buffer).setUint32(0, index, false);
  payload.set(wav, 4);
  return frame(FRAME_AUDIO, payload);
}

export type DecodedFrame =
  | { kind: "event"; event: AuditEvent }
  | { kind: "audio"; index: number; wav: Uint8Array };

/**
 * Incremental decoder: feed it arbitrary network chunks and it yields complete frames.
 * Network chunk boundaries never line up with frame boundaries, so we buffer.
 */
export class FrameDecoder {
  private buffer = new Uint8Array(0);

  push(chunk: Uint8Array): DecodedFrame[] {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);

    const frames: DecodedFrame[] = [];
    let offset = 0;
    while (merged.length - offset >= FRAME_HEADER_BYTES) {
      const view = new DataView(merged.buffer, merged.byteOffset + offset);
      const type = view.getUint8(0);
      const length = view.getUint32(1, false);
      if (merged.length - offset - FRAME_HEADER_BYTES < length) break;

      const payload = merged.slice(offset + FRAME_HEADER_BYTES, offset + FRAME_HEADER_BYTES + length);
      offset += FRAME_HEADER_BYTES + length;

      if (type === FRAME_EVENT) {
        frames.push({ kind: "event", event: JSON.parse(decoder.decode(payload)) as AuditEvent });
      } else if (type === FRAME_AUDIO) {
        const index = new DataView(payload.buffer).getUint32(0, false);
        frames.push({ kind: "audio", index, wav: payload.slice(4) });
      } else {
        throw new Error(`Unknown frame type 0x${type.toString(16)}`);
      }
    }

    this.buffer = merged.slice(offset);
    return frames;
  }

  /** Bytes received that do not yet form a complete frame. */
  get pendingBytes(): number {
    return this.buffer.length;
  }
}
