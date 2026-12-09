-- D1 migration 0011: Acquisition Crawler v2, Phase 3.
-- Additive only: one table, nullable columns, no data rewrite.

CREATE TABLE IF NOT EXISTS domain_stats (
  domain          TEXT PRIMARY KEY,
  accepted        INTEGER NOT NULL DEFAULT 0,
  rejected        INTEGER NOT NULL DEFAULT 0,
  discovered      INTEGER NOT NULL DEFAULT 0,
  last_crawled_at TEXT
);

/* Per-source crawl limits. NULL means "use the crawler default". */
ALTER TABLE discovery_sources ADD COLUMN max_pages INTEGER;
ALTER TABLE discovery_sources ADD COLUMN max_depth INTEGER;
ALTER TABLE discovery_sources ADD COLUMN max_pdfs INTEGER;

/* Where a candidate came from, and the triage features it was scored on. */
ALTER TABLE discovered_candidates ADD COLUMN provenance TEXT;
ALTER TABLE discovered_candidates ADD COLUMN triage_json TEXT;
