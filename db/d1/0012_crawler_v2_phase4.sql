-- D1 migration 0012: Acquisition Crawler v2, Phase 4.
-- Additive only: the learning loop, OCR/vision daily usage counters.

CREATE TABLE IF NOT EXISTS review_feedback (
  id          TEXT PRIMARY KEY,
  job_id      TEXT NOT NULL REFERENCES ingestion_jobs(id) ON DELETE CASCADE,
  decision    TEXT NOT NULL CHECK (decision IN ('approve','reject')),
  reason_code TEXT,
  reviewer    TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_review_feedback_created ON review_feedback(created_at);
CREATE INDEX IF NOT EXISTS idx_review_feedback_job ON review_feedback(job_id);

/* One row per day and per metered job kind: ocr pages, vision calls. */
CREATE TABLE IF NOT EXISTS verify_usage (
  day   TEXT NOT NULL,
  kind  TEXT NOT NULL,
  units INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);
