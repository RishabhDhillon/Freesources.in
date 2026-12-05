-- Local-only fixture used to verify the student journey in workerd.
-- Not part of production: applied with `wrangler d1 execute --local`.

INSERT OR IGNORE INTO universities (id, slug, name, short_name, aliases, state, city, type, description, website, featured, status)
VALUES ('u-aktu', 'aktu', 'Dr. A.P.J. Abdul Kalam Technical University', 'AKTU', 'AKTU,UPTU', 'Uttar Pradesh', 'Lucknow', 'State', 'State technical university for Uttar Pradesh.', 'https://aktu.ac.in', 1, 'published');

INSERT OR IGNORE INTO programmes (id, slug, name, short_name, level, description)
VALUES ('p-btech', 'btech', 'B.Tech', 'B.Tech', 'Undergraduate', 'Bachelor of Technology');

INSERT OR IGNORE INTO branches (id, slug, name, code, university_id, programme_id, status)
VALUES ('b-cse', 'cse', 'Computer Science and Engineering', 'CSE', 'u-aktu', 'p-btech', 'published');

INSERT OR IGNORE INTO subjects (id, slug, name, code, university_id, programme_id, branch_id, semester, credits, status)
VALUES
  ('s-bcs301', 'data-structures', 'Data Structures', 'BCS301', 'u-aktu', 'p-btech', 'b-cse', 3, '4', 'published'),
  ('s-bcs302', 'digital-electronics', 'Digital Electronics', 'BCS302', 'u-aktu', 'p-btech', 'b-cse', 3, '4', 'published'),
  ('s-bcs303', 'computer-organization-and-architecture', 'Computer Organization and Architecture', 'BCS303', 'u-aktu', 'p-btech', 'b-cse', 3, '3', 'published');

INSERT OR IGNORE INTO categories (id, slug, name, group_slug, description, sort_order) VALUES
  ('cat-pyp', 'previous-year-papers', 'Previous Year Papers', 'pyq', 'Past university papers.', 10),
  ('cat-solved', 'solved-papers', 'Solved Papers', 'pyq', 'Past papers with solutions.', 12),
  ('cat-qb', 'question-bank', 'Question Bank', 'pyq', 'Collected questions by unit.', 20),
  ('cat-hw', 'handwritten-notes', 'Handwritten Notes', 'notes', 'Student-written notes.', 30),
  ('cat-dig', 'digital-notes', 'Class / Digital Notes', 'notes', 'Typed notes', 40),
  ('cat-one', 'one-page-notes', 'One-Page Notes', 'notes', 'Condensed sheets.', 65),
  ('cat-formula', 'formula-sheet', 'Formula Sheet', 'notes', 'OKNotes formula sheets.', 9),
  ('cat-keyc', 'key-concept-sheet', 'Key-Concept Sheet', 'notes', 'OKNotes concept sheets.', 10),
  ('cat-imp', 'important-questions', 'Important Questions', 'notes', 'Frequently asked questions.', 60),
  ('cat-syl', 'syllabus', 'Syllabus', 'syllabus', 'Official syllabus.', 100),
  ('cat-lab', 'practical-files', 'Practical Files', 'practical', 'Lab files.', 110),
  ('cat-assn', 'assignments', 'Assignments', 'other', 'Assignments.', 130);

-- One-page revision notes and a second sheet per unit, for three subjects.
INSERT OR IGNORE INTO revision_sheets
  (id, subject_id, subject_code, unit_no, unit_title, kind, title, storage_key, size_bytes,
   content_origin, source_refs, syllabus_version, units_covered, verification_status, generated_at)
VALUES
  ('rev_bcs301u1one', 's-bcs301', 'BCS301', 1, 'Introduction to Data Structures', 'one-page-notes', 'Data Structures — Unit 1 Revision', 'revision/bcs301-u1-one-page.pdf', 40011, 'oknotes-self-made', '[]', 'B.Tech CSE 2023-24', 1, 'source-grounded', '2026-11-20 10:00:00'),
  ('rev_bcs301u2one', 's-bcs301', 'BCS301', 2, 'Stacks, Queues and Linked Lists', 'one-page-notes', 'Data Structures — Unit 2 Revision', 'revision/bcs301-u2-one-page.pdf', 40011, 'oknotes-self-made', '[]', 'B.Tech CSE 2023-24', 1, 'source-grounded', '2026-11-20 10:05:00'),
  ('rev_bcs301u2key', 's-bcs301', 'BCS301', 2, 'Stacks, Queues and Linked Lists', 'key-concept-sheet', 'Data Structures — Unit 2 Key Concepts', 'revision/bcs301-u2-key.pdf', 24294, 'oknotes-self-made', '[]', 'B.Tech CSE 2023-24', 1, 'source-grounded', '2026-11-20 10:06:00'),
  ('rev_bcs302u2one', 's-bcs302', 'BCS302', 2, 'Combinational Logic Design', 'one-page-notes', 'Digital Electronics — Unit 2 Revision', 'revision/bcs302-u2-one-page.pdf', 40011, 'oknotes-self-made', '[]', 'B.Tech CSE 2023-24', 1, 'source-grounded', '2026-11-21 09:00:00'),
  ('rev_bcs302u2key', 's-bcs302', 'BCS302', 2, 'Combinational Logic Design', 'key-concept-sheet', 'Digital Electronics — Unit 2 Key Concepts', 'revision/bcs302-u2-key.pdf', 24294, 'oknotes-self-made', '[]', 'B.Tech CSE 2023-24', 1, 'source-grounded', '2026-11-21 09:10:00'),
  ('rev_bcs302u2form', 's-bcs302', 'BCS302', 2, 'Combinational Logic Design', 'formula-sheet', 'Digital Electronics — Unit 2 Formula Sheet', 'revision/bcs302-u2-formula.pdf', 65444, 'oknotes-self-made', '[]', 'B.Tech CSE 2023-24', 1, 'source-grounded', '2026-11-21 09:20:00'),
  ('rev_bcs303u2one', 's-bcs303', 'BCS303', 2, 'Arithmetic and Control Unit', 'one-page-notes', 'Computer Organization — Unit 2 Revision', 'revision/bcs303-u2-one-page.pdf', 40011, 'oknotes-self-made', '[]', 'B.Tech CSE 2023-24', 1, 'source-grounded', '2026-11-22 11:00:00');

-- A collected previous-year paper, so the PYQ category has real rows too.
INSERT OR IGNORE INTO resources
  (id, slug, title, subject_id, category_id, university_id, programme_id, branch_id, semester, session,
   status, is_sample, contributor_name, unit_no, content_origin, verification_status, published_at)
VALUES
  ('res-bcs302-pyq-2023', 'bcs302-end-semester-paper-2023-24', 'BCS302 End Semester Paper 2023-24',
   's-bcs302', 'cat-pyp', 'u-aktu', 'p-btech', 'b-cse', 3, '2023-24', 'published', 0, 'AKTU', 2,
   'external-collected', 'reviewed', '2026-11-01 12:00:00'),
  ('res-bcs301-pyq-2023', 'bcs301-end-semester-paper-2023-24', 'BCS301 End Semester Paper 2023-24',
   's-bcs301', 'cat-pyp', 'u-aktu', 'p-btech', 'b-cse', 3, '2023-24', 'published', 0, 'AKTU', 1,
   'external-collected', 'reviewed', '2026-11-02 12:00:00');

INSERT OR IGNORE INTO resource_files (id, resource_id, storage_key, original_name, mime_type, size_bytes, label, is_primary)
VALUES
  ('rf-bcs302-pyq', 'res-bcs302-pyq-2023', 'test/bcs302-end-sem-2023-24.pdf', 'BCS302-2023-24.pdf', 'application/pdf', 24294, 'University paper', 1),
  ('rf-bcs301-pyq', 'res-bcs301-pyq-2023', 'test/bcs301-end-sem-2023-24.pdf', 'BCS301-2023-24.pdf', 'application/pdf', 24294, 'University paper', 1);
