import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import Database from "better-sqlite3";

import { applyCleanup, auditCatalog, storageDirFor } from "../../scripts/catalog-cleanup.mjs";

function build() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fr-clean-test-"));
  const storageDir = path.join(dir, "storage", "uploads");
  fs.mkdirSync(storageDir, { recursive: true });
  const db = new Database(path.join(dir, "db.sqlite"));
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "acquisition.sql"), "utf8"));

  db.prepare("INSERT INTO universities (id, slug, name, short_name, state, status) VALUES ('u1','aktu','AKTU','AKTU','Uttar Pradesh','published')").run();
  db.prepare("INSERT INTO programmes (id, slug, name, short_name) VALUES ('p1','btech','B.Tech','B.Tech')").run();
  db.prepare("INSERT INTO categories (id, slug, name, group_slug, sort_order) VALUES ('c1','syllabus','Syllabus','syllabus',1)").run();

  // Real subject + real PDF already on disk.
  db.prepare("INSERT INTO subjects (id, slug, name, university_id, programme_id, semester, status, is_sample) VALUES ('s-real','real','Real Subject','u1','p1',3,'published',0)").run();
  db.prepare("INSERT INTO subjects (id, slug, name, university_id, programme_id, semester, status, is_sample) VALUES ('s-sample','sample','Sample Subject','u1','p1',3,'published',1)").run();

  db.prepare(
    `INSERT INTO resources (id, slug, title, subject_id, category_id, university_id, programme_id, semester, status, is_sample)
     VALUES ('r-real','real-doc','AKTU genuine course structure','s-real','c1','u1','p1',3,'published',0)`,
  ).run();
  db.prepare(
    `INSERT INTO resources (id, slug, title, subject_id, category_id, university_id, programme_id, semester, status, is_sample)
     VALUES ('r-sample','sample-doc','Data Structures — Notes (Sample)','s-sample','c1','u1','p1',3,'published',1)`,
  ).run();
  db.prepare(
    `INSERT INTO resources (id, slug, title, subject_id, category_id, university_id, programme_id, semester, status, is_sample)
     VALUES ('r-fixture','fixture-doc','First Year CSE Stream (Common) — Syllabus','s-real','c1','u1','p1',3,'published',0)`,
  ).run();

  const files = [
    ["f-real", "r-real", "real.pdf"],
    ["f-sample", "r-sample", "sample.pdf"],
    ["f-fixture", "r-fixture", "fixture.pdf"],
  ];
  const insertFile = db.prepare(
    `INSERT INTO resource_files (id, resource_id, storage_key, original_name, mime_type, size_bytes, is_primary)
     VALUES (?, ?, ?, ?, 'application/pdf', 1000, 1)`,
  );
  for (const [id, resourceId, key] of files) {
    insertFile.run(id, resourceId, key, key);
    fs.writeFileSync(path.join(storageDir, key), "pdf-bytes");
  }

  db.prepare(
    `INSERT INTO document_assets (id, sha256, original_filename, size_bytes, source_url, source_domain, storage_key)
     VALUES ('a-real','h1','real.pdf', 2000000, 'https://fms.aktu.ac.in/x.pdf','fms.aktu.ac.in','assets/h1.pdf')`,
  ).run();
  db.prepare(
    `INSERT INTO document_assets (id, sha256, original_filename, size_bytes, source_url, source_domain, storage_key)
     VALUES ('a-fixture','h2','syllabus-ds.pdf', 1653, 'http://localhost:4111/syllabus-ds.pdf','localhost','assets/h2.pdf')`,
  ).run();
  db.prepare(
    `INSERT INTO ingestion_jobs (id, payload, stage, state, asset_id, published_resource_id, next_run_at)
     VALUES ('j-fixture','{}','completed','completed','a-fixture','r-fixture',datetime('now'))`,
  ).run();
  db.prepare(
    `INSERT INTO ingestion_jobs (id, payload, stage, state, asset_id, published_resource_id, next_run_at)
     VALUES ('j-real','{}','completed','completed','a-real','r-real',datetime('now'))`,
  ).run();

  return { dir, db, storageDir };
}

test("audit classifies sample, fixture and genuine rows without deleting anything", () => {
  const { dir, db, storageDir } = build();
  const audit = auditCatalog(db, { storageDir });

  assert.equal(audit.before.resources, 3);
  assert.equal(audit.sampleResources.length, 2, "is_sample row and localhost-fixture row");
  assert.equal(audit.retained.length, 1);
  assert.equal(audit.retained[0].id, "r-real");
  assert.equal(audit.fixtureAssets.length, 1);
  assert.equal(audit.uncertain.length, 0);

  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM resources").get().c, 3, "audit is read-only");
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("cleanup removes only sample/fixture data and keeps the genuine document", () => {
  const { dir, db, storageDir } = build();
  const audit = auditCatalog(db, { storageDir });
  const result = applyCleanup(db, audit, { storageDir, removeFiles: true });

  assert.equal(result.resources.length, 2);
  assert.equal(result.afterCounts.resources, 1);
  const remaining = db.prepare("SELECT id, is_sample FROM resources").all();
  assert.deepEqual(remaining, [{ id: "r-real", is_sample: 0 }]);

  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM document_assets").get().c, 1);
  assert.equal(db.prepare("SELECT id FROM document_assets").get().id, "a-real");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM document_assets WHERE source_domain='localhost'").get().c, 0);

  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM subjects").get().c, 1, "orphan sample subject removed");
  assert.equal(db.prepare("SELECT id FROM subjects").get().id, "s-real");

  assert.equal(fs.existsSync(path.join(storageDir, "real.pdf")), true);
  assert.equal(fs.existsSync(path.join(storageDir, "sample.pdf")), false);
  assert.equal(fs.existsSync(path.join(storageDir, "fixture.pdf")), false);

  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ingestion_jobs").get().c, 1, "fixture job removed, real job kept");
  assert.equal(result.afterCounts.samples, 0);
  assert.equal(result.afterCounts.fixtureAssets, 0);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a second cleanup run is a no-op", () => {
  const { dir, db, storageDir } = build();
  applyCleanup(db, auditCatalog(db, { storageDir }), { storageDir, removeFiles: true });
  const second = applyCleanup(db, auditCatalog(db, { storageDir }), { storageDir, removeFiles: true });
  assert.equal(second.resources.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM resources").get().c, 1);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("storageDirFor honours STORAGE_DIR", () => {
  const previous = process.env.STORAGE_DIR;
  process.env.STORAGE_DIR = path.resolve("custom/storage");
  assert.equal(storageDirFor(process.cwd()), path.resolve("custom/storage"));
  if (previous === undefined) delete process.env.STORAGE_DIR;
  else process.env.STORAGE_DIR = previous;
});
