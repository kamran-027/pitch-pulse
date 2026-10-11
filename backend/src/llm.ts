import { config } from "./config";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export class LlmError extends Error {}

function headers(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (config.llmApiKey) h.Authorization = `Bearer ${config.llmApiKey}`;
  return h;
}

/**
 * Parses an OpenAI-style Server-Sent Events body into content deltas.
 * Exported for tests.
 */
export async function* parseChatSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;

      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const json = JSON.parse(data);
        if (json.error) throw new LlmError(json.error.message ?? String(json.error));
        const delta: string | undefined = json.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch (error) {
        if (error instanceof LlmError) throw error;
        // Ignore keep-alives or partial garbage.
      }
    }
  }
}

/**
 * Streams a chat completion from any OpenAI-compatible server
 * (Ollama, LM Studio, llama.cpp server, vLLM, Groq free tier, ...).
 */
export async function* streamChat(messages: ChatMessage[], signal?: AbortSignal): AsyncGenerator<string> {
  let response: Response;
  try {
    response = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: "POST",
      headers: headers(),
      signal,
      body: JSON.stringify({
        model: config.llmModel,
        messages,
        stream: true,
        temperature: config.llmTemperature,
        max_tokens: 900,
      }),
    });
  } catch (error: any) {
    if (error?.name === "AbortError") throw error;
    throw new LlmError(
      `Could not reach the language model at ${config.llmBaseUrl}. Is Ollama running? (try: ollama serve)`,
    );
  }

  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => "");
    if (response.status === 404 && /model/i.test(text)) {
      throw new LlmError(`Model "${config.llmModel}" is not installed. Run: ollama pull ${config.llmModel}`);
    }
    throw new LlmError(`Language model request failed (${response.status}): ${text.slice(0, 300)}`);
  }

  yield* parseChatSse(response.body);
}

/** Non-streaming chat that asks the server for a JSON object (OpenAI `response_format`). */
export async function chatJson(messages: ChatMessage[], signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(`${config.llmBaseUrl}/chat/completions`, {
    method: "POST",
    headers: headers(),
    signal,
    body: JSON.stringify({
      model: config.llmModel,
      messages,
      stream: false,
      temperature: 0.2,
      max_tokens: 600,
      response_format: { type: "json_object" },
    }),
  });
  if (!response.ok) throw new LlmError(`Language model request failed (${response.status})`);
  const json: any = await response.json();
  const content: string = json.choices?.[0]?.message?.content ?? "";
  // Some models wrap JSON in a code fence even in JSON mode.
  return JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
}

/** Loads the model into memory ahead of the first audit (Ollama unloads idle models). */
export async function warmUpLlm(): Promise<void> {
  try {
    const stream = streamChat([{ role: "user", content: "Reply with OK." }], AbortSignal.timeout(60_000));
    for await (const _ of stream) break;
  } catch {
    // Health checks report LLM problems; warm-up is best effort.
  }
}

export interface LlmHealth {
  ok: boolean;
  baseUrl: string;
  model: string;
  message?: string;
}

/** Checks the LLM server is reachable and the configured model is available. */
export async function checkLlm(): Promise<LlmHealth> {
  const base = { baseUrl: config.llmBaseUrl, model: config.llmModel };
  try {
    const response = await fetch(`${config.llmBaseUrl}/models`, {
      headers: headers(),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { ...base, ok: false, message: `Model list returned ${response.status}` };
    const json: any = await response.json();
    const ids: string[] = (json.data ?? []).map((m: any) => m.id);
    const wanted = config.llmModel;
    const found = ids.some((id) => id === wanted || id === `${wanted}:latest` || `${id}:latest` === wanted);
    return found
      ? { ...base, ok: true }
      : { ...base, ok: false, message: `Model "${wanted}" not found. Run: ollama pull ${wanted}` };
  } catch {
    return { ...base, ok: false, message: `Cannot reach ${config.llmBaseUrl}. Start Ollama with: ollama serve` };
  }
}
