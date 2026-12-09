import assert from "node:assert/strict";
import { test } from "node:test";

import {
  backoffFactor,
  demandFactor,
  freshnessFactor,
  gapFactor,
  inCooldown,
  nextAttemptFor,
  priorityOf,
} from "../../lib/acquisition/planner";
import { extractHrefsFromHtml, harvestHub, isDriveLink, pageTitle } from "../../lib/acquisition/hub-harvest";
import { templatesForContext } from "../../lib/acquisition/discovery/query-templates";
import { resolveProfile } from "../../lib/acquisition/universities/registry";

test("gap falls as coverage rises and never goes negative", () => {
  assert.equal(gapFactor(1, 0), 1);
  assert.equal(gapFactor(2, 1), 0.5);
  assert.equal(gapFactor(1, 1), 0);
  assert.equal(gapFactor(1, 5), 0);
  assert.equal(gapFactor(0, 0), 0);
});

test("demand grows logarithmically with search misses", () => {
  assert.equal(demandFactor(0), 1);
  assert.ok(demandFactor(10) > demandFactor(1));
  assert.ok(demandFactor(1000) < 10);
});

test("freshness is 1 when never attempted and falls for a recent attempt", () => {
  const now = Date.parse("2026-05-08T00:00:00Z");
  assert.equal(freshnessFactor(null, now), 1);
  assert.equal(freshnessFactor("2026-05-07T00:00:00Z", now), 1 / 7);
  assert.equal(freshnessFactor("2026-04-01T00:00:00Z", now), 1);
});

test("backoff and cooldown: earlier attempts cost less than repeated ones", () => {
  assert.equal(backoffFactor(0), 1);
  assert.equal(backoffFactor(2), 1);
  assert.equal(backoffFactor(3), 1 / 7);
  assert.equal(backoffFactor(9), 1 / 30);
  assert.equal(nextAttemptFor(1), null);
  assert.ok(nextAttemptFor(3));
  assert.ok(nextAttemptFor(6));
});

test("a target in cooldown is not planned", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 60_000).toISOString();
  assert.equal(inCooldown(future), true);
  assert.equal(inCooldown(past), false);
  assert.equal(inCooldown(null), false);
});

test("priority multiplies its four factors and rounds to three decimals", () => {
  const priority = priorityOf({ demand: 2, gap: 1, freshness: 1, backoff: 1 });
  assert.equal(priority, 2);
  assert.equal(priorityOf({ demand: 1, gap: 0, freshness: 1, backoff: 1 }), 0);
});

test("templates cover the code, the site and a Hindi variant", () => {
  const templates = templatesForContext(
    { subjectName: "DBMS", subjectCode: "BCS301", branchSlug: "computer-science", semester: 3, kind: "notes" },
    resolveProfile("aktu"),
  );
  const ids = templates.map((entry) => entry.id);
  assert.ok(ids.includes("subject_kind"));
  assert.ok(ids.includes("subject_kind_site"));
  assert.ok(ids.includes("subject_kind_hindi"));
  assert.ok(ids.includes("code_pyq_year"));
  const site = templates.find((entry) => entry.id === "subject_kind_site");
  assert.ok(site?.query.includes("site:aktu.ac.in"));
  // No template repeats another.
  assert.equal(new Set(templates.map((entry) => entry.query)).size, templates.length);
});

test("a hub page yields PDF and Drive candidates through fetchHtml", async () => {
  const previous = process.env.ACQUISITION_ALLOW_LOCAL_FETCH;
  process.env.ACQUISITION_ALLOW_LOCAL_FETCH = "1";
  try {
    const html = `
      <html><head><title>Semester 3 Notes</title></head><body>
        <a href="/files/dbms-notes.pdf">Notes</a>
        <a href="https://drive.google.com/file/d/abc123/view">Drive copy</a>
        <a href="/about">About</a>
      </body></html>`;
    const fake = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;

    const result = await harvestHub("http://localhost/hub", {
      accept: (url) => /\.pdf(\?|#|$)/i.test(url),
      fetchImpl: fake,
    });
    assert.equal(result.title, "Semester 3 Notes");
    assert.deepEqual(result.pdfs, ["http://localhost/files/dbms-notes.pdf"]);
    assert.equal(result.drive.length, 1);
    assert.equal(result.drive[0].includes("drive.google.com"), true);
  } finally {
    if (previous === undefined) delete process.env.ACQUISITION_ALLOW_LOCAL_FETCH;
    else process.env.ACQUISITION_ALLOW_LOCAL_FETCH = previous;
  }
});

test("hub links are extracted, titled and classified", () => {
  const html = `
    <html><head><title> Semester 3 Notes </title></head><body>
      <a href="/files/notes.pdf">Notes</a>
      <a href="https://drive.google.com/file/d/abc123/view">Drive</a>
      <a href="mailto:x@example.edu">mail</a>
      <a href="#top">top</a>
    </body></html>`;
  const links = extractHrefsFromHtml(html, "https://example.edu/hub");
  assert.ok(links.includes("https://example.edu/files/notes.pdf"));
  assert.ok(links.includes("https://drive.google.com/file/d/abc123/view"));
  assert.equal(links.some((link) => link.startsWith("mailto:")), false);
  assert.equal(pageTitle(html), "Semester 3 Notes");
  assert.equal(isDriveLink("https://drive.google.com/file/d/abc123/view"), true);
  assert.equal(isDriveLink("https://example.edu/notes.pdf"), false);
});
