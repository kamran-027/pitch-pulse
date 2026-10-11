/**
 * Turns a stream of LLM tokens into speakable clauses for TTS.
 *
 * - Flushes on sentence punctuation (. ! ?) followed by whitespace, or on a newline.
 * - Ignores common abbreviations ("e.g.", "Dr.") and decimals ("1.5").
 * - Merges very short fragments into the next clause so the voice has natural prosody.
 * - Force-splits runaway sentences at a comma/semicolon so audio never stalls for long.
 */

export interface AggregatorOptions {
  minChars?: number;
  maxChars?: number;
}

const ABBREVIATIONS = new Set(["e.g", "i.e", "mr", "mrs", "ms", "dr", "vs", "st", "approx", "etc", "inc", "ltd", "co"]);
const CLOSERS = new Set(['"', "'", ")", "”", "’"]);

/** Strips markdown and other artefacts that sound robotic when spoken. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [label](link) -> label
    .replace(/https?:\/\/(www\.)?([^\s/]+)[^\s]*/gi, "$2") // URLs -> bare domain
    .replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/gm, "") // headings and list markers
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Returns the index just past a sentence boundary in `text`, or -1. */
function findBoundary(text: string): number {
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;

    if (ch === "\n") return i + 1;
    if (ch === '"' || ch === "“" || ch === "”") inQuote = ch === "“" ? true : ch === "”" ? false : !inQuote;
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    if (inQuote) continue; // don't split a quoted button label like "Have an account? Sign in"

    let end = i + 1;
    while (end < text.length && (CLOSERS.has(text[end]!) || text[end] === "." || text[end] === "!" || text[end] === "?")) {
      end++;
    }
    // Need to see what follows before deciding; wait for more tokens.
    if (end >= text.length) return -1;
    if (!/\s/.test(text[end]!)) continue; // e.g. "1.5", "example.com"

    if (ch === ".") {
      const word = text.slice(0, i).match(/([A-Za-z.]+)$/)?.[1]?.toLowerCase() ?? "";
      if (ABBREVIATIONS.has(word) || /^[a-z]$/i.test(word)) continue; // "Dr.", "e.g.", initials
    }
    return end;
  }
  return -1;
}

function forceSplitIndex(text: string, maxChars: number): number {
  const window = text.slice(0, maxChars);
  const idx = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "), window.lastIndexOf(" — "));
  if (idx > maxChars / 3) return idx + 1;
  const space = window.lastIndexOf(" ");
  return space > 0 ? space : maxChars;
}

export async function* aggregateTokensToClauses(
  tokenStream: AsyncIterable<string>,
  { minChars = 30, maxChars = 280 }: AggregatorOptions = {},
): AsyncGenerator<string> {
  let buffer = "";
  let pending = ""; // short clause waiting to be merged with the next one

  function* emit(raw: string, final = false): Generator<string> {
    const clause = cleanForSpeech(raw);
    if (!clause) return;
    const combined = pending ? `${pending} ${clause}` : clause;
    if (!final && combined.length < minChars) {
      pending = combined;
      return;
    }
    pending = "";
    yield combined;
  }

  for await (const token of tokenStream) {
    buffer += token;

    let boundary: number;
    while ((boundary = findBoundary(buffer)) !== -1) {
      const clause = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary);
      yield* emit(clause);
    }

    while (buffer.length > maxChars) {
      const split = forceSplitIndex(buffer, maxChars);
      const clause = buffer.slice(0, split);
      buffer = buffer.slice(split);
      yield* emit(clause);
    }
  }

  yield* emit(buffer, true);
  if (pending) {
    yield pending;
    pending = "";
  }
}
