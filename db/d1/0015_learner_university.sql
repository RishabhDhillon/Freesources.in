-- D1 migration 0015: optional university on a learner profile.
--
-- Additive and backward-compatible: one nullable column and one index. No table
-- is rebuilt, no user id changes, and every existing row keeps university_slug
-- NULL until that student picks a university themselves.
--
-- The value is the university's slug (for example `aktu`), not a free-text
-- label, so the profile points at the existing `universities` table and a
-- display name can never drift from the real university name.

ALTER TABLE learner_profiles ADD COLUMN university_slug TEXT;

CREATE INDEX IF NOT EXISTS idx_learner_profiles_university
  ON learner_profiles(university_slug);
