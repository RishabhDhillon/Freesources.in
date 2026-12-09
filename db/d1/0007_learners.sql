-- D1 migration 0007: name-only learner profiles, activity, bookmarks and AI budget.
--
-- Students browse the whole library anonymously. A name is asked for only when
-- they preview or download, and that name creates a real row in `users` plus a
-- `learner_profiles` row, so the existing session machinery (httpOnly cookie,
-- hashed token, 30-day expiry) is reused instead of a parallel auth system.
--
-- A guest row stores `guest:none` as its password hash. `verifyPassword` only
-- accepts the `scrypt:` scheme, so these rows can never be signed into with a
-- password. Nothing here claims the name is a verified identity.
--
-- Additive only: no existing table is altered or dropped.

CREATE TABLE IF NOT EXISTS learner_profiles (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name   TEXT NOT NULL,
  /** 1 only when the student explicitly agreed to be listed publicly. */
  public_listing INTEGER NOT NULL DEFAULT 0,
  course         TEXT,
  branch         TEXT,
  semester       INTEGER,
  language       TEXT NOT NULL DEFAULT 'en',
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_learner_profiles_public
  ON learner_profiles(public_listing, created_at);

CREATE TABLE IF NOT EXISTS learner_events (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  /** view | download | bookmark | parrot | pdf */
  kind        TEXT NOT NULL,
  resource_id TEXT,
  subject_id  TEXT,
  unit_no     INTEGER,
  meta        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_learner_events_user
  ON learner_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS learner_bookmarks (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, resource_id)
);

CREATE TABLE IF NOT EXISTS learner_ai_usage (
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  /** UTC day, YYYY-MM-DD. */
  day               TEXT NOT NULL,
  requests          INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  pdfs              INTEGER NOT NULL DEFAULT 0,
  images            INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
