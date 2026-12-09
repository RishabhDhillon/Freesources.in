-- D1 migration 0008: Google sign-in identity and Send-to-OKNotes audit trail.
--
-- `users` keeps its existing shape. A Google account is attached by storing the
-- provider's stable subject id (never the email alone) on the same row, so a
-- student who began as a guest keeps their bookmarks, downloads and AI history
-- when they later sign in with Google.
--
-- Additive only: no existing table is altered beyond adding a nullable column.

ALTER TABLE users ADD COLUMN google_sub TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub
  ON users(google_sub) WHERE google_sub IS NOT NULL;

-- One row per uploaded document submitted through Send to OKNotes. Kept even
-- when publication is refused, so there is an audit trail of what happened.
CREATE TABLE IF NOT EXISTS learner_ingestions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT,
  file_name    TEXT NOT NULL,
  size_bytes   INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT,
  subject_id   TEXT,
  category_slug TEXT,
  unit_no      INTEGER,
  resource_id  TEXT,
  status       TEXT NOT NULL,
  reason       TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_learner_ingestions_user
  ON learner_ingestions(user_id, created_at);
