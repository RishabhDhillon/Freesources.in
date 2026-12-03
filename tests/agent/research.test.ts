import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Database from "better-sqlite3";

import { makeTempDatabase, seedAkTU } from "./helpers";

const temp = makeTempDatabase();
let research: typeof import("../../lib/acquisition/research");
let db: Database.Database;

before(async () => {
  db = new Database(temp.file);
  db.pragma("journal_mode = WAL");
  seedAkTU(db);
  db.prepare("INSERT INTO discovery_sources (id, domain, label, kind, credibility, enabled) VALUES ('d1','aktu.ac.in','AKTU','official',0.95,1)").run();
  db.prepare(
    "INSERT INTO users (id, email, name, password_hash, role) VALUES ('admin-1','admin@example.test','Admin','scrypt:x:y','admin')",
  ).run();
  delete process.env.BRAVE_SEARCH_API_KEY;
  delete process.env.TAVILY_API_KEY;
  delete process.env.AI_API_KEY;
  research = await import("../../lib/acquisition/research");
});

after(() => {
  db.close();
  temp.cleanup();
});

// Realistic snippets: a search engine returns the university name and subject in
// the result text, which is what proves a hit is on-topic.
const MOCK_RESULTS = [
  { url: "https://aktu.ac.in/pyq/BCS301_2022.pdf", title: "BCS301 Previous Year Paper 2022", snippet: "AKTU Data Structures previous year paper", provider: "brave" as const },
  { url: "https://notes.example.com/data-structures-notes", title: "AKTU Data Structures Notes", snippet: "Unit wise notes for AKTU Data Structures", provider: "brave" as const },
  { url: "https://blocked.example.com/notes/ds.pdf", title: "AKTU DS notes PDF", snippet: "Data Structures notes for AKTU", provider: "brave" as const },
  // Off-topic but on a trusted domain: must never be recommended for this run.
  { url: "https://supreme.sstc.ac.in/pdf/D.Pharm-syllabus.pdf", title: "D.Pharm Ordinance and Syllabus", snippet: "Pharmacy curriculum", provider: "brave" as const },
];

function mockFetch(): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === "/robots.txt") {
      if (url.hostname === "blocked.example.com") return new Response("User-agent: *\nDisallow: /\n", { status: 200 });
      return new Response("", { status: 404 });
    }
    return new Response("<html><title>ok</title></html>", { status: 200, headers: { "content-type": "text/html" } });
  }) as typeof fetch;
}

test("without a search key the agent reports not_configured instead of inventing sources", async () => {
  const outcome = await research.researchSources({ command: "Find sources for Data Structures notes", subjectId: "s-ds", subjectName: "Data Structures", semester: 3 });
  assert.equal(outcome.status, "not_configured");
  assert.equal(outcome.recommendations.length, 0);
  assert.match(outcome.message, /BRAVE_SEARCH_API_KEY|TAVILY_API_KEY/);
});

test("mocked search produces structured, evidence-based recommendations", async () => {
  const outcome = await research.researchSources(
    {
      command: "Find the best sources for AKTU B.Tech CSE semester 3 Data Structures notes, PYQs and solved papers.",
      subjectId: "s-ds",
      subjectName: "Data Structures",
      semester: 3,
      kinds: ["notes", "pyq"],
      yearFrom: 2020,
      yearTo: 2025,
      limit: 5,
    },
    {
      persist: false,
      fetchImpl: mockFetch(),
      search: async () => MOCK_RESULTS,
    },
  );

  assert.equal(outcome.status, "completed");
  assert.equal(outcome.aiUsed, false, "no AI key: the deterministic path must be used, not a fake AI result");
  const domains = outcome.recommendations.map((row) => row.domain);
  assert.deepEqual(new Set(domains), new Set(["aktu.ac.in", "notes.example.com", "blocked.example.com"]));

  const official = outcome.recommendations.find((row) => row.domain === "aktu.ac.in")!;
  assert.equal(official.category, "official");
  assert.equal(official.directDownload, true);
  assert.equal(official.robotsAllowed, true);
  assert.equal(official.duplicateOf, "aktu.ac.in", "already monitored domains are flagged, not hidden");
  assert.ok(official.documentTypes.length > 0);

  const blocked = outcome.recommendations.find((row) => row.domain === "blocked.example.com")!;
  assert.equal(blocked.robotsAllowed, false);
  assert.equal(blocked.directDownload, false);
  assert.match(blocked.limitations.join(" "), /robots/i);

  for (const row of outcome.recommendations) {
    assert.ok(row.rationale.length > 10, "every recommendation explains itself");
    assert.ok(row.collectionMethod.length > 10);
    assert.ok(row.quality.length > 0);
    assert.ok(typeof row.qualityScore === "number" && row.qualityScore >= 0 && row.qualityScore <= 1);
  }

  assert.ok(outcome.queries.length >= 2);
  assert.match(outcome.queries[0], /Data Structures/);

  // Relevance gate: a trusted domain that never mentions the subject or the
  // university is dropped, and the count is reported rather than hidden.
  assert.ok(!domains.includes("supreme.sstc.ac.in"), "an unrelated pharmacy syllabus must not be recommended");
  assert.match(outcome.message, /unrelated domain/);
});

test("approved sources can be recorded and flow into discovery_sources", async () => {
  const outcome = await research.researchSources(
    { command: "Research Data Structures sources", subjectId: "s-ds", subjectName: "Data Structures", semester: 3, limit: 2 },
    { fetchImpl: mockFetch(), search: async () => MOCK_RESULTS.slice(0, 2) },
  );
  assert.equal(outcome.status, "completed");
  const pending = await research.listRecommendations("pending");
  assert.ok(pending.length >= 1);

  const target = pending[0];
  const decision = await research.decideRecommendation(target.id, "approved", "admin-1");
  assert.equal(decision.ok, true);
  await research.ensureDiscoverySource(target.domain, "admin-1");
  const source = db.prepare("SELECT enabled FROM discovery_sources WHERE domain = ?").get(target.domain) as { enabled: number };
  assert.equal(source.enabled, 1);

  const again = await research.decideRecommendation(target.id, "rejected", "admin-1");
  assert.equal(again.ok, false, "a decided recommendation cannot be decided twice");
});

test("search failures are reported as failed runs, not empty successes", async () => {
  const outcome = await research.researchSources(
    { command: "Research X", subjectId: "s-ds" },
    {
      persist: false,
      search: async () => {
        throw new Error("provider returned HTTP 429");
      },
      fetchImpl: mockFetch(),
    },
  );
  assert.equal(outcome.status, "failed");
  assert.match(outcome.message, /429/);
});

test("AI refinement is merged only for domains the search actually returned", async () => {
  const base = [
    {
      name: "AKTU",
      domain: "aktu.ac.in",
      url: "https://aktu.ac.in/",
      category: "official" as const,
      rationale: "base",
      documentTypes: ["syllabus"],
      coverage: "base",
      quality: "good",
      qualityScore: 0.8,
      collectionMethod: "crawl",
      limitations: [],
      directDownload: false,
      robotsAllowed: true,
      duplicateOf: null,
    },
  ];
  const merged = research.mergeAiRefinement(base, {
    recommendations: [
      { domain: "https://aktu.ac.in", name: "AKTU official repository", rationale: "Authoritative.", document_types: ["syllabus", "notes"] },
      { domain: "invented.example.com", name: "Invented", rationale: "Should be ignored." },
    ],
  });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, "AKTU official repository");
  assert.deepEqual(merged[0].documentTypes, ["syllabus", "notes"]);
  assert.equal(merged.some((row) => row.domain === "invented.example.com"), false);
});
