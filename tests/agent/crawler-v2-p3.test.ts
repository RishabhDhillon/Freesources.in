import assert from "node:assert/strict";
import { test } from "node:test";

import { commonCrawlIndexUrl, parseCdx, waybackCdxUrl } from "../../lib/acquisition/discovery/archive-cdx";
import {
  extractAnchors,
  linkScore,
  looksLikeTrap,
  TrapGuard,
} from "../../lib/acquisition/discovery/focused-crawler";
import { allocateBudget, yieldOf } from "../../lib/acquisition/domain-stats";
import { triageScore, type TriageFeatures } from "../../lib/acquisition/triage";

test("link_score follows the spec weights and rewards anchors", () => {
  const strong = linkScore({ anchorMatch: 1, urlTokens: 1, parentPageScore: 1, domainYield: 1, depth: 0 });
  const weak = linkScore({ anchorMatch: 0, urlTokens: 0, parentPageScore: 0, domainYield: 0, depth: 2 });
  assert.ok(strong > weak);
  assert.ok(strong <= 1);
  assert.equal(linkScore({ anchorMatch: 0, urlTokens: 0, parentPageScore: 0, domainYield: 0, depth: 0 }), 0.1);
});

test("trap guards reject calendars, deep pagination and repeated segments", () => {
  assert.equal(looksLikeTrap("https://aktu.ac.in/2024/05/12/notice"), true);
  assert.equal(looksLikeTrap("https://aktu.ac.in/list?page=500"), true);
  assert.equal(looksLikeTrap("https://aktu.ac.in/a/a/b"), true);
  assert.equal(looksLikeTrap("https://aktu.ac.in/calendar/2024"), true);
  assert.equal(looksLikeTrap("https://aktu.ac.in/syllabus/bcs301.pdf"), false);

  const guard = new TrapGuard(2);
  assert.equal(guard.allows("https://x.edu/files/1.pdf"), true);
  assert.equal(guard.allows("https://x.edu/files/2.pdf"), true);
  // Third URL of the same shape (digits collapsed) is refused.
  assert.equal(guard.allows("https://x.edu/files/3.pdf"), false);
  guard.prunePrefix("https://x.edu/notes");
  assert.equal(guard.allows("https://x.edu/notes/unit.pdf"), false);
  assert.deepEqual(guard.prunedPrefixes, ["https://x.edu/notes"]);
});

test("anchors are extracted with their text and resolved against the page", () => {
  const html = `<a href="/f/a.pdf">DBMS Unit 1</a><a href="mailto:x@y.z">mail</a><a href="#x">x</a>`;
  const anchors = extractAnchors(html, "https://example.edu/hub/");
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].url, "https://example.edu/f/a.pdf");
  assert.equal(anchors[0].text, "DBMS Unit 1");
});

test("CDX URLs carry the documented parameters", () => {
  const wayback = waybackCdxUrl("aktu.ac.in", 10);
  assert.match(wayback, /web\.archive\.org\/cdx\/search\/cdx\?/);
  assert.match(wayback, /matchType=domain/);
  assert.match(wayback, /filter=mimetype%3Aapplication%2Fpdf/);
  assert.match(wayback, /output=json/);
  assert.match(wayback, /limit=10/);

  const cc = commonCrawlIndexUrl("CC-MAIN-2024-10", "aktu.ac.in");
  assert.match(cc, /index\.commoncrawl\.org\/CC-MAIN-2024-10-index/);
  assert.match(cc, /url=\*\.aktu\.ac\.in/);
  assert.match(cc, /filter=mime%3Aapplication%2Fpdf/);
});

test("the Wayback header row is skipped and only PDFs are kept", () => {
  const wayback = JSON.stringify([
    ["urlkey", "timestamp", "original", "mimetype", "statuscode", "digest", "length"],
    ["in,aktu)/a.pdf", "20230101000000", "https://aktu.ac.in/a.pdf", "application/pdf", "200", "x", "10"],
    ["in,aktu)/b.html", "20230101000000", "https://aktu.ac.in/b.html", "text/html", "200", "y", "20"],
  ]);
  const parsed = parseCdx(wayback);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].url, "https://aktu.ac.in/a.pdf");
  assert.equal(parsed[0].provenance, "live");
  assert.equal(parsed[0].capturedAt, "20230101000000");
});

test("Common Crawl line-delimited JSON is parsed and archive URLs are marked", () => {
  const lines = [
    JSON.stringify({ url: "https://web.archive.org/web/2020/https://aktu.ac.in/a.pdf", timestamp: "2020" }),
    JSON.stringify({ url: "https://aktu.ac.in/c.pdf", timestamp: "2021" }),
    "not json at all",
  ].join("\n");
  const parsed = parseCdx(lines);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].provenance, "archive");
  assert.equal(parsed[1].provenance, "live");
});

test("triage prefers reachable, PDF-like, sanely sized links", () => {
  const base: TriageFeatures = {
    pdfLike: true,
    urlTokens: 4,
    anchorChars: 30,
    parentTitleChars: 20,
    contentLength: 500_000,
    contentType: "application/pdf",
    httpStatus: 200,
    domainYield: 0.8,
    reachable: true,
  };
  const good = triageScore(base);
  const unreachable = triageScore({ ...base, reachable: false, httpStatus: null, contentLength: null });
  const tiny = triageScore({ ...base, contentLength: 1000 });
  assert.ok(good > 0.6, `expected a good score, got ${good}`);
  assert.ok(unreachable < good);
  assert.ok(tiny < good);
});

test("budget allocation gives every domain one page and favours proven yield", () => {
  const budget = allocateBudget(
    [
      { domain: "a.edu", stat: { accepted: 20, rejected: 1 } },
      { domain: "b.edu", stat: { accepted: 0, rejected: 20 } },
      { domain: "c.edu" },
    ],
    30,
  );
  assert.equal(budget["a.edu"] >= 1, true);
  assert.equal(budget["b.edu"] >= 1, true);
  const total = Object.values(budget).reduce((sum, value) => sum + value, 0);
  assert.equal(total, 30);
  assert.ok(budget["a.edu"] > budget["b.edu"]);
  assert.equal(yieldOf({ accepted: 3, rejected: 1 }), 0.75);
  assert.equal(yieldOf(undefined, 0.4), 0.4);
});
