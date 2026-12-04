-- D1 migration 0005: persisted revision sheets (self-made academic content).
--
-- One row per generated one-page note / formula sheet / key-concept sheet.
-- The PDF bytes live in R2; this table holds the metadata the UI needs and the
-- provenance a student is entitled to see.
--
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS revision_sheets (
  id                  TEXT PRIMARY KEY,
  subject_id          TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  subject_code        TEXT,
  syllabus_version_id TEXT REFERENCES syllabus_versions(id) ON DELETE SET NULL,
  unit_no             INTEGER NOT NULL,
  unit_title          TEXT,
  kind                TEXT NOT NULL
                      CHECK (kind IN ('one-page-notes','formula-sheet','key-concept-sheet')),
  title               TEXT NOT NULL,
  storage_key         TEXT NOT NULL,
  size_bytes          INTEGER NOT NULL DEFAULT 0,
  page_count          INTEGER,
  content_origin      TEXT NOT NULL DEFAULT 'oknotes-self-made',
  source_refs         TEXT,
  syllabus_version    TEXT,
  units_covered       INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'unverified'
                      CHECK (verification_status IN ('unverified','source-grounded','reviewed')),
  model               TEXT,
  generated_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_revision_sheets_unique
  ON revision_sheets(subject_id, unit_no, kind);
CREATE INDEX IF NOT EXISTS idx_revision_sheets_subject ON revision_sheets(subject_id, unit_no);
