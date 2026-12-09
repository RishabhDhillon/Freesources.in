-- D1 migration 0004: source research tables.
--
-- Why this exists: 0002_acquisition.sql was applied to production before the
-- source-research tables were appended to it, so `source_recommendations` and
-- `research_runs` were never created. Every read of /admin/acquisition/research
-- then failed with "no such table" and the whole page crashed.
--
-- Additive and idempotent: CREATE TABLE IF NOT EXISTS, no data touched.

CREATE TABLE IF NOT EXISTS source_recommendations (
  id                 TEXT PRIMARY KEY,
  research_query     TEXT NOT NULL,
  subject_id         TEXT REFERENCES subjects(id) ON DELETE SET NULL,
  semester           INTEGER,
  name               TEXT NOT NULL,
  domain             TEXT NOT NULL,
  url                TEXT NOT NULL,
  category           TEXT NOT NULL DEFAULT 'other',
  rationale          TEXT,
  document_types     TEXT,
  coverage           TEXT,
  quality            TEXT,
  collection_method  TEXT,
  limitations        TEXT,
  direct_download    INTEGER NOT NULL DEFAULT 0,
  robots_allowed     INTEGER,
  duplicate_of       TEXT,
  status             TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','approved','rejected','collected')),
  created_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  decided_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
  decided_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_recommendations_status ON source_recommendations(status, created_at);
CREATE INDEX IF NOT EXISTS idx_source_recommendations_domain ON source_recommendations(domain);

CREATE TABLE IF NOT EXISTS research_runs (
  id           TEXT PRIMARY KEY,
  command      TEXT NOT NULL,
  subject_id   TEXT REFERENCES subjects(id) ON DELETE SET NULL,
  kinds        TEXT,
  year_from    INTEGER,
  year_to      INTEGER,
  status       TEXT NOT NULL DEFAULT 'completed'
               CHECK (status IN ('running','completed','failed','not_configured')),
  provider     TEXT,
  search_provider TEXT,
  error        TEXT,
  found        INTEGER NOT NULL DEFAULT 0,
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_research_runs_created ON research_runs(created_at);
