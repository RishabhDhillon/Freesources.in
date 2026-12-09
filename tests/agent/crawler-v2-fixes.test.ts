/**
 * Wiring fixes for Crawler v2: subject inference for archive rows, ETag /
 * Last-Modified handling, and the additive migration that carries the new
 * columns. Each of these was previously documented as missing.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import Database from "better-sqlite3";

import { makeTempDatabase, seedAkTU } from "./helpers";

process.env.ACQUISITION_ALLOW_LOCAL_FETCH = "1";

const temp = makeTempDatabase();
{
  const seed = new Database(temp.file);
  seedAkTU(seed);
  seed.close();
}

test("an archive URL with a printed subject code resolves to that subject", async () => {
  const { inferSubjectFromUrl } = await import("../../lib/acquisition/discovery");
  const { resolveProfile } = await import("../../lib/acquisition/universities/registry");
  const profile = resolveProfile("aktu");

  const fromFilename = await inferSubjectFromUrl("https://aktu.ac.in/old/files/BCS301_notes.pdf", profile);
  assert.equal(fromFilename?.id, "s-ds");
  assert.equal(fromFilename?.name, "Data Structures");

  const fromPath = await inferSubjectFromUrl("https://aktu.ac.in/paper/bcs-302-2021.pdf", profile);
  assert.equal(fromPath?.id, "s-coa");

  // No code, or a code for a subject we do not have: manual attach, no guess.
  assert.equal(await inferSubjectFromUrl("https://aktu.ac.in/files/unit1.pdf", profile), null);
  assert.equal(await inferSubjectFromUrl("https://aktu.ac.in/files/ZZZ999.pdf", profile), null);
  assert.equal(await inferSubjectFromUrl("https://aktu.ac.in/files/BCS301.pdf", null), null);
});

test("fetchHtml keeps the ETag and Last-Modified validators", async () => {
  const { fetchHtml } = await import("../../lib/acquisition/safety");
  const seen: { url: string; headers: Record<string, string> }[] = [];

  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
    return new Response("<html><body>hub</body></html>", {
      status: 200,
      headers: {
        "content-type": "text/html",
        etag: '"v7"',
        "last-modified": "Tue, 02 Feb 2021 10:00:00 GMT",
      },
    });
  }) as unknown as typeof fetch;

  const page = await fetchHtml("http://127.0.0.1:8099/hub/", { fetchImpl });
  assert.equal(page.etag, '"v7"');
  assert.equal(page.lastModified, 'Tue, 02 Feb 2021 10:00:00 GMT');

  // A conditional request sends both validators back.
  const conditional = await fetchHtml("http://127.0.0.1:8099/hub/", {
    fetchImpl,
    headers: {
      ...(page.etag ? { "If-None-Match": page.etag } : {}),
      ...(page.lastModified ? { "If-Modified-Since": page.lastModified } : {}),
    },
  });
  assert.equal(conditional.html.includes("hub"), true);
  const last = seen[seen.length - 1];
  assert.equal(last.headers["If-None-Match"], '"v7"');
  assert.equal(last.headers["If-Modified-Since"], "Tue, 02 Feb 2021 10:00:00 GMT");
});

test("migration 0013 adds the template and delay columns without a rewrite", () => {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "acquisition.sql"), "utf8"));

  // A real deployment applies 0013 to a database that predates it. Recreate that
  // state by dropping the columns, then run the migration exactly as shipped.
  db.exec("DROP INDEX IF EXISTS idx_discovered_candidates_template");
  db.exec("ALTER TABLE discovered_candidates DROP COLUMN template_id");
  db.exec("ALTER TABLE discovery_sources DROP COLUMN delay_ms");

  const migrationDir = path.join(process.cwd(), "db", "d1");
  db.exec(fs.readFileSync(path.join(migrationDir, "0013_crawler_v2_integration.sql"), "utf8"));

  const columns = (table: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
  assert.ok(columns("discovered_candidates").includes("template_id"));
  assert.ok(columns("discovery_sources").includes("delay_ms"));

  // Running it twice fails loudly on a real deployment; here we only assert the
  // fresh schema is complete and the source defaults to "no override".
  db.prepare(
    "INSERT INTO discovery_sources (id, domain, label, kind) VALUES ('src-1','aktu.ac.in','AKTU','official')",
  ).run();
  const row = db.prepare("SELECT max_pages, delay_ms FROM discovery_sources WHERE id='src-1'").get() as {
    max_pages: number | null;
    delay_ms: number | null;
  };
  assert.equal(row.max_pages, null);
  assert.equal(row.delay_ms, null);
  db.close();
});
