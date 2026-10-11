import type { AuditEvent, PageSummary } from "../../shared/protocol";
import { runAgentAudit, summarizeAudit } from "./agent";
import { runChecks, scoreChecks } from "./checks";
import { LlmError } from "./llm";
import { scrapeWebsite, type ScrapedData } from "./scraper";
import { aggregateTokensToClauses } from "./stream-aggregator";
import { synthesize } from "./tts";
import { UrlError } from "./url-guard";

export interface AuditSink {
  event(event: AuditEvent): void;
  audio(index: number, wav: Uint8Array): void;
}

export interface AuditOptions {
  voice?: string;
  speed?: number;
  signal?: AbortSignal;
}

export function summarizePage(page: ScrapedData): PageSummary {
  const checks = runChecks(page);
  return {
    url: page.metrics.finalUrl,
    title: page.title,
    description: page.description,
    image: page.image,
    favicon: page.favicon,
    statusCode: page.metrics.statusCode,
    responseTimeMs: page.metrics.responseTimeMs,
    htmlBytes: page.metrics.htmlBytes,
    wordCount: page.wordCount,
    h1: page.headings.h1,
    ctas: page.ctas,
    likelyClientRendered: page.likelyClientRendered,
    checks,
    scores: scoreChecks(checks),
  };
}

/** Errors whose message is safe and useful to show the end user. */
function userFacingMessage(error: any): string {
  if (error instanceof UrlError || error instanceof LlmError) return error.message;
  return "Something went wrong while generating the audit. Check the server logs for details.";
}

/**
 * Runs scrape -> LLM -> clause aggregation -> TTS, pushing events and audio to `sink`.
 *
 * Text flows to the client as soon as each clause is ready; audio is synthesized one
 * clause at a time in order, while the LLM keeps generating in parallel. Once the text
 * is complete, a structured summary is extracted while the voiceover finishes.
 */
export async function runAudit(input: string, sink: AuditSink, { voice, speed, signal }: AuditOptions = {}) {
  let index = 0;
  let ttsChain: Promise<void> = Promise.resolve();
  let ttsFailures = 0;
  const spoken: string[] = [];

  const speak = (text: string, partOfAudit = true) => {
    const i = index++;
    if (partOfAudit) spoken.push(text);
    sink.event({ type: "clause", index: i, text });
    ttsChain = ttsChain.then(async () => {
      if (signal?.aborted) return;
      try {
        sink.audio(i, await synthesize(text, voice, speed));
      } catch (error: any) {
        ttsFailures++;
        console.error(`[tts] Clause ${i} failed:`, error?.message ?? error);
        if (ttsFailures === 1) sink.event({ type: "warning", message: "Some audio could not be generated." });
      }
    });
  };

  try {
    sink.event({ type: "status", stage: "fetch", message: "Reading the page" });

    const page = await scrapeWebsite(input, signal);
    const host = new URL(page.metrics.finalUrl).hostname.replace(/^www\./, "");
    const summary = summarizePage(page);
    sink.event({ type: "page", page: summary });

    // Spoken while the LLM warms up, so the listener hears something within a second or two.
    speak(`Hi there! I've just pulled up ${host}, and I'm reading through it now.`, false);
    speak("Give me a moment, and then I'll walk you through what I see.", false);

    sink.event({ type: "status", stage: "write", message: "Writing the audit" });
    for await (const clause of aggregateTokensToClauses(runAgentAudit(page, signal))) {
      if (signal?.aborted) break;
      speak(clause);
    }

    sink.event({ type: "status", stage: "voice", message: "Finishing the voiceover" });
    const extracted = summarizeAudit(spoken.join(" "), summary.checks, signal)
      .then((s) => {
        if (s) sink.event({ type: "summary", ...s });
      })
      .catch((error) => {
        if (error?.name !== "AbortError") console.error("[summary] Failed:", error?.message ?? error);
      });

    await Promise.all([ttsChain, extracted]);
    sink.event({ type: "done", clauses: index });
  } catch (error: any) {
    if (signal?.aborted || error?.name === "AbortError") return;
    console.error("[audit] Failed:", error);
    await ttsChain;
    sink.event({ type: "error", message: userFacingMessage(error) });
  }
}
