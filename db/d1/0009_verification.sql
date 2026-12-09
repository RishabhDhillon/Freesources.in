-- D1 migration 0009: Acquisition Crawler v2, Phase 1 verification.
-- Additive only: two new tables, no column or type changes.
-- Mirrored in db/acquisition.sql for the SQLite (dev/Docker) driver.

/* ------------------------------------------------------- verification report */

CREATE TABLE IF NOT EXISTS candidate_verifications (
  id          TEXT PRIMARY KEY,
  job_id      TEXT NOT NULL REFERENCES ingestion_jobs(id) ON DELETE CASCADE,
  sha256      TEXT NOT NULL,
  pdf_class   TEXT NOT NULL,
  trust       INTEGER NOT NULL DEFAULT 0,
  decision    TEXT NOT NULL CHECK (decision IN ('reject','full_review','quick_review')),
  vetoes_json TEXT,
  report_json TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_candidate_verifications_job ON candidate_verifications(job_id);
CREATE INDEX IF NOT EXISTS idx_candidate_verifications_sha ON candidate_verifications(sha256);

/* ---------------------------------------------------------- syllabus topics */

CREATE TABLE IF NOT EXISTS subject_topics (
  id         TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  unit_no    INTEGER,
  topic_text TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'syllabus',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (subject_id, unit_no, topic_text)
);
CREATE INDEX IF NOT EXISTS idx_subject_topics_subject ON subject_topics(subject_id, unit_no);
