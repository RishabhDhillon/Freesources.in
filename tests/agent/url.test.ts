import assert from "node:assert/strict";
import { test } from "node:test";

import { canonicalHost, canonicalizeUrl, createUrlDeduper } from "../../lib/acquisition/discovery/url";

test("the host is lowercased and the fragment is dropped", () => {
  assert.equal(
    canonicalizeUrl("HTTPS://AKTU.AC.IN/Syllabus/BCS301.pdf#page=2"),
    "https://aktu.ac.in/Syllabus/BCS301.pdf",
  );
});

test("tracking parameters are removed and the rest are sorted", () => {
  const canonical = canonicalizeUrl(
    "https://aktu.ac.in/file.pdf?b=2&utm_source=brave&a=1&utm_medium=search&fbclid=xyz",
  );
  assert.equal(canonical, "https://aktu.ac.in/file.pdf?a=1&b=2");
});

test("a trailing slash is dropped, the root path is kept", () => {
  assert.equal(canonicalizeUrl("https://aktu.ac.in/notes/"), "https://aktu.ac.in/notes");
  assert.equal(canonicalizeUrl("https://aktu.ac.in/"), "https://aktu.ac.in/");
});

test("default ports are dropped and a non-default port is kept", () => {
  assert.equal(canonicalizeUrl("https://aktu.ac.in:443/a.pdf"), "https://aktu.ac.in/a.pdf");
  assert.equal(canonicalizeUrl("http://aktu.ac.in:80/a.pdf"), "http://aktu.ac.in/a.pdf");
  assert.equal(canonicalizeUrl("https://aktu.ac.in:8443/a.pdf"), "https://aktu.ac.in:8443/a.pdf");
});

test("two decorated links to one document compare equal", () => {
  const brave = "https://www.AKTU.ac.in/notes/unit-1.pdf?utm_campaign=x&utm_source=brave#p1";
  const sitemap = "https://www.aktu.ac.in/notes/unit-1.pdf";
  assert.equal(canonicalizeUrl(brave), canonicalizeUrl(sitemap));
  assert.equal(canonicalHost(brave), "aktu.ac.in");
});

test("an unparseable URL is returned trimmed instead of throwing", () => {
  assert.equal(canonicalizeUrl("  not a url  "), "not a url");
  assert.equal(canonicalHost("not a url"), null);
});

test("the run deduper reports each canonical URL once", () => {
  const dedupe = createUrlDeduper();
  assert.equal(dedupe.add("https://aktu.ac.in/a.pdf?utm_source=brave"), true);
  assert.equal(dedupe.add("https://aktu.ac.in/a.pdf"), false);
  assert.equal(dedupe.add("https://aktu.ac.in/b.pdf"), true);
  assert.equal(dedupe.size, 2);
  assert.equal(dedupe.has("https://AKTU.ac.in/a.pdf"), true);
});
