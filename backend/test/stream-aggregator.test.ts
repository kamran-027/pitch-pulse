import { describe, expect, test } from "bun:test";
import { aggregateTokensToClauses, cleanForSpeech } from "../src/stream-aggregator";

async function collect(tokens: string[], opts?: Parameters<typeof aggregateTokensToClauses>[1]) {
  async function* gen() {
    for (const t of tokens) yield t;
  }
  const out: string[] = [];
  for await (const c of aggregateTokensToClauses(gen(), opts)) out.push(c);
  return out;
}

// Tokenize roughly like an LLM: a few characters at a time.
const tokenize = (s: string) => s.match(/.{1,3}/gs) ?? [];

describe("aggregateTokensToClauses", () => {
  test("splits on sentence punctuation", async () => {
    const text = "Your homepage loads quickly, which is great. But is the headline clear enough? I am not sure!";
    expect(await collect(tokenize(text), { minChars: 0 })).toEqual([
      "Your homepage loads quickly, which is great.",
      "But is the headline clear enough?",
      "I am not sure!",
    ]);
  });

  test("does not split decimals, domains or abbreviations", async () => {
    const text = "It took 1.5 seconds on example.com, e.g. a slow server. Dr. Smith agrees with that point.";
    expect(await collect(tokenize(text), { minChars: 0 })).toEqual([
      "It took 1.5 seconds on example.com, e.g. a slow server.",
      "Dr. Smith agrees with that point.",
    ]);
  });

  test("merges short fragments into the next clause", async () => {
    const text = "Okay. Right. Now let's talk about your calls to action in detail.";
    expect(await collect(tokenize(text))).toEqual(["Okay. Right. Now let's talk about your calls to action in detail."]);
  });

  test("flushes a short trailing fragment at the end", async () => {
    expect(await collect(["This is a perfectly long first sentence. ", "Bye."])).toEqual([
      "This is a perfectly long first sentence.",
      "Bye.",
    ]);
  });

  test("force-splits very long sentences at a comma", async () => {
    const long = `${"word ".repeat(30)}, ${"more ".repeat(40)}end.`;
    const clauses = await collect(tokenize(long), { maxChars: 200 });
    expect(clauses.length).toBeGreaterThan(1);
    expect(clauses.every((c) => c.length <= 200)).toBe(true);
  });

  test("splits on newlines and strips markdown", async () => {
    const text = "## Summary\n**First**, fix the hero headline\n- Add a clear call to action button";
    expect(await collect(tokenize(text), { minChars: 0 })).toEqual([
      "Summary",
      "First, fix the hero headline",
      "Add a clear call to action button",
    ]);
  });
});

describe("cleanForSpeech", () => {
  test("reduces links and URLs to readable text", () => {
    expect(cleanForSpeech("See [the docs](https://x.io/a) or https://www.example.com/pricing?x=1 now")).toBe(
      "See the docs or example.com now",
    );
  });
});

test("does not split inside quoted text", async () => {
  async function* gen() {
    yield 'There is a "Have an account? Sign in" link at the top. ';
    yield "It is easy to miss on mobile.";
  }
  const out: string[] = [];
  for await (const c of aggregateTokensToClauses(gen(), { minChars: 0 })) out.push(c);
  expect(out).toEqual(['There is a "Have an account? Sign in" link at the top.', "It is easy to miss on mobile."]);
});
