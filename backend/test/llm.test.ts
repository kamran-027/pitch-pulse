import { describe, expect, test } from "bun:test";
import { parseChatSse } from "../src/llm";

function sse(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

describe("parseChatSse", () => {
  test("yields content deltas, even when lines are split across chunks", async () => {
    const raw = delta("Hello") + ": keep-alive\n\n" + delta(" world") + "data: [DONE]\n\n" + delta("ignored");
    const chunks = raw.match(/.{1,7}/gs)!;
    const out: string[] = [];
    for await (const t of parseChatSse(sse(chunks))) out.push(t);
    expect(out.join("")).toBe("Hello world");
  });

  test("surfaces server errors", async () => {
    const stream = sse([`data: ${JSON.stringify({ error: { message: "model overloaded" } })}\n\n`]);
    const run = async () => {
      for await (const _ of parseChatSse(stream));
    };
    await expect(run()).rejects.toThrow("model overloaded");
  });
});
