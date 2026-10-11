import { describe, expect, test } from "bun:test";
import { analyzeHtml } from "../src/scraper";

const html = `<!doctype html>
<html lang="en">
<head>
  <title> Acme  Rockets </title>
  <meta name="description" content="Rockets for everyone.">
  <meta name="viewport" content="width=device-width">
  <meta property="og:title" content="Acme">
  <link rel="canonical" href="https://acme.test/">
  <link rel="icon" href="/favicon.ico">
  <link rel="stylesheet" href="/a.css">
  <script src="/app.js"></script>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization"}</script>
</head>
<body>
  <nav><a href="/about">About</a></nav>
  <header><h1>Launch faster with Acme</h1><a class="btn btn-primary" href="/signup">Start free trial</a>
    <button aria-expanded="false">Products</button><button class="menu">Menu</button><button>×</button></header>
  <main>
    <h2>Why Acme</h2>
    <p>We build reliable rockets.</p>
    <img src="a.png" alt="Rocket"><img src="b.png">
    <a href="https://twitter.com/acme">Twitter</a>
    <form><input type="email" name="email"><input type="hidden" name="t"><button type="submit">Get demo</button></form>
  </main>
  <footer>© Acme</footer>
  <script>window.x = 1</script>
</body>
</html>`;

describe("analyzeHtml", () => {
  const page = analyzeHtml(html, "https://acme.test/");

  test("extracts metadata", () => {
    expect(page.title).toBe("Acme Rockets");
    expect(page.description).toBe("Rockets for everyone.");
    expect(page.lang).toBe("en");
    expect(page.canonical).toBe("https://acme.test/");
    expect(page.hasViewport).toBe(true);
    expect(page.hasOpenGraph).toBe(true);
    expect(page.hasFavicon).toBe(true);
    expect(page.structuredDataTypes).toEqual(["Organization"]);
  });

  test("extracts audit signals", () => {
    expect(page.headings.h1).toEqual(["Launch faster with Acme"]);
    expect(page.headings.h2).toEqual(["Why Acme"]);
    expect(page.ctas).toEqual(["Start free trial", "Get demo"]);
    expect(page.images).toEqual({ total: 2, missingAlt: 1 });
    expect(page.forms).toEqual({ count: 1, inputs: 1 });
    expect(page.links).toEqual({ internal: 2, external: 1 });
    expect(page.scripts).toEqual({ external: 1, inline: 1 });
    expect(page.stylesheets).toBe(1);
  });

  test("resolves image and favicon to absolute URLs", () => {
    expect(page.favicon).toBe("https://acme.test/favicon.ico");
    expect(page.image).toBe("");
  });

  test("visible text keeps the hero but drops nav, footer and scripts", () => {
    expect(page.content).toContain("Launch faster with Acme");
    expect(page.content).toContain("We build reliable rockets.");
    expect(page.content).not.toContain("About");
    expect(page.content).not.toContain("© Acme");
    expect(page.content).not.toContain("window.x");
  });

  test("flags client-rendered app shells", () => {
    const shell = analyzeHtml('<html><body><div id="root"></div><script src="/bundle.js"></script></body></html>', "https://x.test/");
    expect(shell.wordCount).toBe(0);
    expect(shell.likelyClientRendered).toBe(true);
  });
});

test("truncateWords cuts at a word boundary", async () => {
  const { truncateWords } = await import("../src/scraper");
  expect(truncateWords("Accept payments and implement custom revenue models", 40)).toBe("Accept payments and implement custom…");
  expect(truncateWords("short", 40)).toBe("short");
});

test("CTAs prefer button-styled links over UI widget buttons", () => {
  const page = analyzeHtml(
    `<body><a class="Button_root" href="/s">Sign upSign up</a><button>Inbox</button><button>My issues</button>
     <a class="btn" href="/x">${"Very long card title ".repeat(4)}</a></body>`,
    "https://x.test/",
  );
  expect(page.ctas).toEqual(["Sign up"]);
  expect(analyzeHtml("<body><button>Book a call</button><button>Menu</button></body>", "https://x.test/").ctas).toEqual(["Book a call"]);
});
