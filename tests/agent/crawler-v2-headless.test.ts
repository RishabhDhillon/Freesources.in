/**
 * Headless fallback (step 4): trigger rule, URL extraction, budget, and the
 * no-Playwright no-op. The browser itself is never started here: Playwright is
 * an optional dependency and is not installed in this repository.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { harvestHeadless, headlessAvailable, pdfUrlsInBody, shouldUseHeadless } from "../../lib/acquisition/discovery/headless";
import { crawlFocused } from "../../lib/acquisition/discovery/focused-crawler";

process.env.ACQUISITION_ALLOW_LOCAL_FETCH = "1";

test("only a JavaScript page with under three anchors is opened headless", () => {
  const spa = "<html><body><div id=\"root\"></div><script>__NEXT_DATA__</script><a href=\"/a.pdf\">a</a></body></html>";
  assert.equal(shouldUseHeadless(spa, 1), true);
  // Three anchors are enough for the normal crawler.
  assert.equal(shouldUseHeadless(spa, 3), false);
  // Static HTML is never opened in a browser.
  assert.equal(shouldUseHeadless("<html><body><a href=\"/a.pdf\">a</a></body></html>", 1), false);
});

test("PDF URLs are read from JSON bodies, including escaped slashes", () => {
  // A real JSON body: slashes in one value are escaped as \/ by the server.
  const body = [
    '{"files":[',
    '{"url":"https://aktu.ac.in/files/BCS301-notes.pdf"},',
    '{"url":"https:\\/\\/aktu.ac.in\\/files\\/BCS302_paper.pdf"},',
    '{"url":"/downloads/syllabus-2024.pdf?token=1"},',
    '{"url":"https://aktu.ac.in/page.html"}',
    "]}",
  ].join("");
  const found = pdfUrlsInBody(body, "https://aktu.ac.in/api/list");
  assert.ok(found.includes("https://aktu.ac.in/files/BCS301-notes.pdf"));
  assert.ok(found.includes("https://aktu.ac.in/files/BCS302_paper.pdf"));
  assert.ok(found.includes("https://aktu.ac.in/downloads/syllabus-2024.pdf?token=1"));
  assert.equal(found.some((url) => url.endsWith(".html")), false);
});

test("the fallback is a no-op without Playwright and never throws", async () => {
  const installed = await headlessAvailable();
  if (installed) {
    // A developer machine with Playwright installed: the browser path is not
    // exercised by this suite, so only the budget gate is checked.
    const blocked = await harvestHeadless("http://127.0.0.1:8099/hub/", { budgetLeft: 0 });
    assert.equal(blocked.reason, "budget_exhausted");
    assert.deepEqual(blocked.urls, []);
    return;
  }
  const result = await harvestHeadless("http://127.0.0.1:8099/hub/", { budgetLeft: 5 });
  assert.equal(result.reason, "playwright_not_installed");
  assert.deepEqual(result.urls, []);
  assert.equal(result.pages, 0);
});

test("the crawler calls the headless hook only for a JavaScript page", async () => {
  const spaHtml = '<html><head><title>Notes</title></head><body><div id="root"></div><a href="/one.html">one</a></body></html>';
  const calls: string[] = [];

  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
    return new Response(spaHtml, { status: 200, headers: { "content-type": "text/html" } });
  }) as typeof fetch;

  const result = await crawlFocused({
    domain: "127.0.0.1",
    startUrl: "http://127.0.0.1:8099/hub/",
    accept: (url) => /\.pdf$/i.test(url),
    anchorRelevance: () => 0,
    urlRelevance: () => 0,
    limits: { maxPages: 2, maxDepth: 0, maxPdfs: 5, baseDelayMs: 1 },
    headless: async (input) => {
      calls.push(input.url);
      assert.equal(input.anchorCount, 1);
      return ["http://127.0.0.1:8099/files/hidden.pdf"];
    },
  });

  assert.equal(calls.length, 1);
  assert.ok(result.pdfs.some((pdf) => pdf.url.endsWith("hidden.pdf")));

  // A page with three anchors never reaches the browser.
  calls.length = 0;
  const richHtml = '<html><body><a href="/a.html">a</a><a href="/b.html">b</a><a href="/c.html">c</a></body></html>';
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
    return new Response(richHtml, { status: 200, headers: { "content-type": "text/html" } });
  }) as typeof fetch;
  await crawlFocused({
    domain: "127.0.0.1",
    startUrl: "http://127.0.0.1:8099/hub/",
    accept: (url) => /\.pdf$/i.test(url),
    anchorRelevance: () => 0,
    urlRelevance: () => 0,
    limits: { maxPages: 1, maxDepth: 0, maxPdfs: 5, baseDelayMs: 1 },
    headless: async (input) => {
      calls.push(input.url);
      return [];
    },
  });
  assert.equal(calls.length, 0);
});
