import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Creates an isolated SQLite database with the real schema so agent tests never
 * touch the developer's catalogue. Sets DATABASE_PATH before importing any
 * module that calls getDb().
 */
export function makeTempDatabase(): { dir: string; file: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fr-agent-test-"));
  const file = path.join(dir, "freeresources.db");
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "acquisition.sql"), "utf8"));
  db.close();
  process.env.DATABASE_PATH = file;
  process.env.STORAGE_DIR = path.join(dir, "storage");
  return {
    dir,
    file,
    cleanup: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Windows may hold the WAL briefly; the OS temp cleaner will finish it.
      }
    },
  };
}

export function seedAkTU(db: Database.Database): { subjectId: string; categoryNotes: string; categoryPyq: string } {
  db.prepare(
    `INSERT INTO universities (id, slug, name, short_name, state, status) VALUES ('u1','aktu','AKTU','AKTU','Uttar Pradesh','published')`,
  ).run();
  db.prepare(
    `INSERT INTO programmes (id, slug, name, short_name) VALUES ('p1','btech','B.Tech','B.Tech')`,
  ).run();
  db.prepare(
    `INSERT INTO categories (id, slug, name, group_slug, sort_order) VALUES ('c-notes','digital-notes','Class / Digital Notes','notes',1)`,
  ).run();
  db.prepare(
    `INSERT INTO categories (id, slug, name, group_slug, sort_order) VALUES ('c-pyq','previous-year-papers','Previous Year Papers','pyq',2)`,
  ).run();
  db.prepare(
    `INSERT INTO categories (id, slug, name, group_slug, sort_order) VALUES ('c-solved','solved-papers','Solved Papers','pyq',3)`,
  ).run();
  db.prepare(
    `INSERT INTO categories (id, slug, name, group_slug, sort_order) VALUES ('c-lab','lab-manual','Lab Manual','practical',4)`,
  ).run();
  db.prepare(
    `INSERT INTO categories (id, slug, name, group_slug, sort_order) VALUES ('c-syll','syllabus','Syllabus','syllabus',5)`,
  ).run();
  db.prepare(
    `INSERT INTO subjects (id, slug, name, code, university_id, programme_id, branch_id, semester, status, is_sample)
     VALUES ('s-ds','data-structures','Data Structures','BCS301','u1','p1',NULL,3,'published',0)`,
  ).run();
  db.prepare(
    `INSERT INTO subjects (id, slug, name, code, university_id, programme_id, branch_id, semester, status, is_sample)
     VALUES ('s-coa','coa','Computer Organization and Architecture','BCS302','u1','p1',NULL,3,'published',0)`,
  ).run();
  return { subjectId: "s-ds", categoryNotes: "c-notes", categoryPyq: "c-pyq" };
}
