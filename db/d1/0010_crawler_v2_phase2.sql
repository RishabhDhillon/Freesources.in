-- D1 migration 0010: Acquisition Crawler v2, Phase 2.
-- Additive only: new tables and indexes. Mirrored in db/acquisition.sql.

/* ------------------------------------------------------- duplicate detection */

CREATE TABLE IF NOT EXISTS resource_fingerprints (
  id         TEXT PRIMARY KEY,
  sha256     TEXT NOT NULL UNIQUE,
  simhash    TEXT,
  phash      TEXT,
  job_id     TEXT,
  pages      INTEGER,
  quality    REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_resource_fingerprints_sim ON resource_fingerprints(simhash);

/* ---------------------------------------------------------------- planner */

CREATE TABLE IF NOT EXISTS coverage_targets (
  id             TEXT PRIMARY KEY,
  university     TEXT NOT NULL,
  subject_id     TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  target_count   INTEGER NOT NULL DEFAULT 1,
  have_count     INTEGER NOT NULL DEFAULT 0,
  attempts       INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  next_attempt_at TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (university, subject_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_coverage_targets_university ON coverage_targets(university, kind, next_attempt_at);

/* --------------------------------------------------------- query templates */

CREATE TABLE IF NOT EXISTS query_template_stats (
  id          TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  university  TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL DEFAULT '',
  runs        INTEGER NOT NULL DEFAULT 0,
  candidates  INTEGER NOT NULL DEFAULT 0,
  accepted    INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (template_id, university, kind)
);
