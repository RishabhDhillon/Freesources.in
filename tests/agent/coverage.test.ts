import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Database from "better-sqlite3";

import { makeTempDatabase, seedAkTU } from "./helpers";

const temp = makeTempDatabase();

before(() => {
  const db = new Database(temp.file);
  db.pragma("journal_mode = WAL");
  seedAkTU(db);
  const insert = db.prepare(
    `INSERT INTO resources (id, slug, title, subject_id, category_id, university_id, programme_id, semester, session, status, is_sample)
     VALUES (?, ?, ?, ?, ?, 'u1', 'p1', 3, ?, 'published', ?)`,
  );
  insert.run("r1", "ds-notes", "Data Structures — Notes", "s-ds", "c-notes", "2024-25", 0);
  insert.run("r2", "ds-pyq-2022", "Data Structures — Previous Year Paper 2022", "s-ds", "c-pyq", "2021-22", 0);
  insert.run("r3", "ds-sample", "Data Structures — Sample Notes", "s-ds", "c-notes", "2024-25", 1);
  insert.run("r4", "ds-solved", "Data Structures — Solved Paper 2023", "s-ds", "c-solved", "2022-23", 0);
  db.prepare(
    `INSERT INTO resources (id, slug, title, subject_id, category_id, university_id, programme_id, semester, status, is_sample)
     VALUES ('r5','coa-draft','COA notes draft','s-coa','c-notes','u1','p1',3,'draft',0)`,
  ).run();
  db.close();
});

after(() => temp.cleanup());

test("coverage ignores sample and draft resources and reports years", async () => {
  const { subjectCoverage, coverageSummary } = await import("../../lib/acquisition/coverage");
  const ds = (await subjectCoverage("s-ds"))!;
  assert.equal(ds.verified, 3, "notes + one PYQ + one solved paper; the sample row must not count");
  assert.equal(ds.notes, 1);
  assert.equal(ds.pyq, 2, "both previous-year-papers and solved papers sit in the pyq group");
  assert.equal(ds.solved, 1);
  assert.deepEqual(ds.pyqYears, [2021, 2022], "years come from the recorded session");
  assert.ok(ds.missing.includes("lab material"));
  assert.ok(ds.missing.includes("syllabus"));

  const coa = (await subjectCoverage("s-coa"))!;
  assert.equal(coa.verified, 0, "a draft is not coverage");

  const summary = await coverageSummary();
  assert.equal(summary.subjects, 2);
  assert.equal(summary.withNotes, 1);
});

test("the recommended next job targets the subject with no resources", async () => {
  const { recommendNextJob } = await import("../../lib/acquisition/coverage");
  const next = await recommendNextJob();
  assert.equal(next.subject?.id, "s-coa");
  assert.equal(next.kind, "notes");
  assert.match(next.reason, /no verified resources/i);
});

test("pending-review jobs are counted for a subject", async () => {
  const db = new Database(temp.file);
  db.pragma("journal_mode = WAL");
  db.prepare(
    `INSERT INTO ingestion_jobs (id, payload, stage, state, next_run_at)
     VALUES ('j1', '{"subjectId":"s-ds","kind":"notes"}', 'awaiting_approval', 'awaiting_approval', datetime('now'))`,
  ).run();
  db.close();
  const { subjectCoverage } = await import("../../lib/acquisition/coverage");
  const ds = (await subjectCoverage("s-ds"))!;
  assert.equal(ds.pending, 1);
  assert.equal(ds.verified, 3, "a waiting job does not inflate verified coverage");
});
