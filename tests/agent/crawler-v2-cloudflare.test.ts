/**
 * Cloudflare acquisition Worker (step 5): path-specific robots rules for our
 * user agent. The Worker keeps its own parser because it cannot import the Node
 * safety module.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearRobotsCache, parseRobots, pathAllowed, robotsAllows } from "../../workers/acquisition/src/robots";

test("path-specific Disallow rules are honoured for our group", () => {
  const rules = parseRobots(
    [
      "User-agent: *",
      "Disallow: /",
      "",
      "User-agent: FreeResourcesBot",
      "Disallow: /admin/",
      "Disallow: /private",
      "Allow: /admin/public/",
      "Crawl-delay: 2",
    ].join("\n"),
  );
  // Our own group wins over the "*" blanket disallow.
  assert.equal(pathAllowed(rules, "https://aktu.ac.in/syllabus.html"), true);
  assert.equal(pathAllowed(rules, "https://aktu.ac.in/admin/settings"), false);
  assert.equal(pathAllowed(rules, "https://aktu.ac.in/private/x.pdf"), false);
  // The longer Allow rule wins inside the disallowed folder.
  assert.equal(pathAllowed(rules, "https://aktu.ac.in/admin/public/a.pdf"), true);
  assert.equal(rules.crawlDelayMs, 2000);
});

test("a blanket Disallow stops everything except an explicit Allow", () => {
  const rules = parseRobots(["User-agent: *", "Disallow: /", "Allow: /public/"].join("\n"));
  assert.equal(pathAllowed(rules, "https://x.edu/files/a.pdf"), false);
  assert.equal(pathAllowed(rules, "https://x.edu/public/a.pdf"), true);
});

test("no rules means the path is allowed", () => {
  assert.equal(pathAllowed(parseRobots(""), "https://x.edu/a.pdf"), true);
});

test("an absent robots.txt allows and a fetched one is cached per origin", async () => {
  clearRobotsCache();
  let calls = 0;
  const stub = (async (input: unknown) => {
    calls += 1;
    const url = String(input);
    if (url.startsWith("https://open.edu/")) return new Response("", { status: 404 });
    return new Response("User-agent: FreeResourcesBot\nDisallow: /blocked", { status: 200 });
  }) as unknown as typeof fetch;

  assert.equal(await robotsAllows("https://open.edu/a.pdf", stub), true);
  assert.equal(await robotsAllows("https://closed.edu/blocked/a.pdf", stub), false);
  assert.equal(await robotsAllows("https://closed.edu/allowed.pdf", stub), true);
  // Three checks, two origins: robots.txt is fetched once per origin.
  assert.equal(calls, 2);
});
