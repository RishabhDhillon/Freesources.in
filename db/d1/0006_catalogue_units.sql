-- D1 migration 0006: unit association and provenance for the public catalogue.
--
-- The public catalogue is assembled from two tables:
--   * resources       — external/collected files, plus OKNotes PDFs saved by Parrot
--   * revision_sheets — unit-wise self-made revision material
--
-- `resources` had no unit association at all, so a file could never appear on a
-- unit page. These columns are additive; existing rows keep their data and are
-- treated as subject-level (unit_no NULL) until an association is established
-- confidently.
--
-- Additive and idempotent where SQLite allows it.

ALTER TABLE resources ADD COLUMN unit_no INTEGER;
ALTER TABLE resources ADD COLUMN content_origin TEXT NOT NULL DEFAULT 'external-collected';
ALTER TABLE resources ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE resources ADD COLUMN content_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_resources_subject_unit
  ON resources(subject_id, unit_no);

-- Idempotency: the same file bytes may not be catalogued twice. Partial so the
-- many legacy rows with no hash are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS idx_resources_content_hash
  ON resources(content_hash) WHERE content_hash IS NOT NULL;

-- Two catalogue categories the revision engine needs so a Parrot/self-made
-- formula or key-concept PDF lands in its own labelled section rather than
-- being filed as generic notes.
INSERT INTO categories (id, slug, name, group_slug, description, sort_order)
SELECT 'cat-formula-sheet', 'formula-sheet', 'Formula Sheet', 'notes',
       'OKNotes self-made formula sheets', 9
 WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug = 'formula-sheet');

INSERT INTO categories (id, slug, name, group_slug, description, sort_order)
SELECT 'cat-key-concept-sheet', 'key-concept-sheet', 'Key-Concept Sheet', 'notes',
       'OKNotes self-made key-concept sheets', 10
 WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug = 'key-concept-sheet');

