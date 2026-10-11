import { describe, expect, test } from "bun:test";
import { encodeAudio, encodeEvent, FrameDecoder } from "../../shared/protocol";

describe("frame protocol", () => {
  test("round-trips events and audio across arbitrary chunk boundaries", () => {
    const wav = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
    const stream = new Uint8Array([
      ...encodeEvent({ type: "status", stage: "fetch", message: "héllo" }),
      ...encodeAudio(7, wav),
      ...encodeEvent({ type: "done", clauses: 8 }),
    ]);

    // Feed one byte at a time: the worst case for a streaming decoder.
    const decoder = new FrameDecoder();
    const frames = [...stream].flatMap((byte) => decoder.push(new Uint8Array([byte])));

    expect(frames).toEqual([
      { kind: "event", event: { type: "status", stage: "fetch", message: "héllo" } },
      { kind: "audio", index: 7, wav },
      { kind: "event", event: { type: "done", clauses: 8 } },
    ]);
    expect(decoder.pendingBytes).toBe(0);
  });

  test("keeps incomplete frames buffered", () => {
    const bytes = encodeEvent({ type: "warning", message: "x" });
    const decoder = new FrameDecoder();
    expect(decoder.push(bytes.slice(0, 6))).toEqual([]);
    expect(decoder.pendingBytes).toBe(6);
    expect(decoder.push(bytes.slice(6))).toHaveLength(1);
  });

  test("rejects unknown frame types", () => {
    expect(() => new FrameDecoder().push(new Uint8Array([9, 0, 0, 0, 0]))).toThrow("Unknown frame type");
  });
});
