-- D1 migration 0013: end-to-end wiring fixes for Crawler v2 Phases 0-4.
-- Additive only: two nullable columns, no data rewrite.

/* Which query template found this candidate, so accepted counts are real. */
ALTER TABLE discovered_candidates ADD COLUMN template_id TEXT;
CREATE INDEX IF NOT EXISTS idx_discovered_candidates_template ON discovered_candidates(template_id);

/* Per-source politeness delay in milliseconds. NULL means the crawler default. */
ALTER TABLE discovery_sources ADD COLUMN delay_ms INTEGER;
