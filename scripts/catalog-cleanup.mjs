/**
 * Catalog audit and sample-data cleanup.
 *
 * Two responsibilities, kept in one module so the CLI and the tests exercise the
 * same code:
 *
 *   auditCatalog(db, options)   -> a read-only description of what is sample,
 *                                  what is genuine, and what is broken.
 *   applyCleanup(db, audit, o)  -> deletes only what the audit classified as
 *                                  sample/fixture, and reports exactly what it
 *                                  removed.
 *
 * Rules:
 * - A resource is SAMPLE when resources.is_sample = 1, or when the job that
 *   published it stored an asset fetched from localhost / 127.0.0.1 (the test
 *   fixture server). Nothing else is ever treated as sample.
 * - Assets whose source is a real host are never deleted, even if a test once
 *   downloaded them: the documentation on demo-data removal is explicit that a
 *   document used in a test is not automatically a sample.
 * - A retained resource is "verified" only if it still has a readable file on
 *   disk or a legitimate http(s) source link. Others are reported, not deleted.
 */
import fs from "node:fs";
import path from "node:path";

const FIXTURE_HOSTS = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;

function isFixtureUrl(value) {
  if (!value) return false;
  try {
    return FIXTURE_HOSTS.test(new URL(value).hostname);
  } catch {
    return /^http:\/\/(localhost|127\.0\.0\.1)/i.test(value);
  }
}

export function storageDirFor(root) {
  return process.env.STORAGE_DIR
    ? path.resolve(process.env.STORAGE_DIR)
    : path.join(root, "storage", "uploads");
}

function fileExists(dir, key) {
  if (!key) return false;
  const candidate = path.join(dir, key);
  return fs.existsSync(candidate) && fs.statSync(candidate).size > 0;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{storageDir: string}} options
 */
export function auditCatalog(db, { storageDir }) {
  const resources = db
    .prepare(
      `SELECT r.id, r.slug, r.title, r.status, r.is_sample, r.session,
              s.name AS subjectName, s.is_sample AS subjectSample,
              u.slug AS universitySlug,
              (SELECT COUNT(*) FROM resource_files f WHERE f.resource_id = r.id) AS fileCount
         FROM resources r
         JOIN subjects s ON s.id = r.subject_id
         JOIN universities u ON u.id = r.university_id
        ORDER BY r.is_sample DESC, r.title`,
    )
    .all();

  const files = db.prepare(`SELECT id, resource_id, storage_key, original_name, size_bytes FROM resource_files`).all();

  const assets = db
    .prepare(
      `SELECT a.id, a.original_filename, a.source_url, a.source_domain, a.sha256, a.size_bytes,
              (SELECT COUNT(*) FROM ingestion_jobs j WHERE j.asset_id = a.id AND j.published_resource_id IS NOT NULL) AS publishedJobs
         FROM document_assets a`,
    )
    .all();

  const fixtureAssets = assets.filter((asset) => isFixtureUrl(asset.source_url) || isFixtureUrl(`http://${asset.source_domain ?? ""}`));

  const fixtureResourceIds = new Set(
    db
      .prepare(
        `SELECT DISTINCT j.published_resource_id AS id
           FROM ingestion_jobs j JOIN document_assets a ON a.id = j.asset_id
          WHERE j.published_resource_id IS NOT NULL
            AND (a.source_url LIKE 'http://localhost%' OR a.source_url LIKE 'http://127.0.0.1%'
                 OR a.source_domain IN ('localhost','127.0.0.1'))`,
      )
      .all()
      .map((row) => row.id),
  );

  const sampleResources = [];
  const retained = [];
  const uncertain = [];

  for (const resource of resources) {
    const resourceFiles = files.filter((file) => file.resource_id === resource.id);
    const sample = Number(resource.is_sample) === 1 || fixtureResourceIds.has(resource.id);
    const onDisk = resourceFiles.filter((file) => fileExists(storageDir, file.storage_key)).length;
    const row = {
      ...resource,
      fileCount: resourceFiles.length,
      filesOnDisk: onDisk,
      reason: Number(resource.is_sample) === 1 ? "resources.is_sample = 1" : fixtureResourceIds.has(resource.id) ? "published from a localhost fixture asset" : null,
    };
    if (sample) {
      sampleResources.push(row);
      continue;
    }
    if (resourceFiles.length === 0) {
      // No file and no external link means the catalogue claims something it
      // cannot serve. Reported, never silently deleted.
      uncertain.push({ ...row, problem: "no file attached" });
    } else if (onDisk === 0) {
      uncertain.push({ ...row, problem: "none of the attached files exist on disk" });
    } else {
      retained.push({ ...row, verified: true });
    }
  }

  const orphanSampleSubjects = db
    .prepare(
      `SELECT s.id, s.name, s.code, s.semester
         FROM subjects s
        WHERE s.is_sample = 1
          AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.subject_id = s.id)`,
    )
    .all();

  const sampleSubjectsStaying = db
    .prepare(
      `SELECT s.id, s.name FROM subjects s
        WHERE s.is_sample = 1 AND EXISTS (SELECT 1 FROM resources r WHERE r.subject_id = s.id)`,
    )
    .all();

  const pendingJobs = db
    .prepare(
      `SELECT j.id, j.state, j.stage, a.source_url
         FROM ingestion_jobs j LEFT JOIN document_assets a ON a.id = j.asset_id
        WHERE (a.source_url LIKE 'http://localhost%' OR a.source_url LIKE 'http://127.0.0.1%'
               OR a.source_domain IN ('localhost','127.0.0.1'))
          AND j.state NOT IN ('completed','cancelled','failed','skipped')`,
    )
    .all();

  return {
    generatedAt: new Date().toISOString(),
    storageDir,
    before: {
      resources: resources.length,
      published: resources.filter((resource) => resource.status === "published").length,
      sampleResources: sampleResources.length,
      assets: assets.length,
      fixtureAssets: fixtureAssets.length,
    },
    sampleResources,
    fixtureAssets,
    orphanSampleSubjects,
    sampleSubjectsStaying,
    pendingFixtureJobs: pendingJobs,
    retained,
    uncertain,
    after: {
      resources: retained.length + uncertain.length,
      published: retained.filter((resource) => resource.status === "published").length + uncertain.filter((r) => r.status === "published").length,
    },
  };
}

/** Deletes exactly the rows the audit classified as sample/fixture. */
export function applyCleanup(db, audit, { storageDir, removeFiles = false } = {}) {
  const removed = {
    resources: [],
    files: [],
    subjects: [],
    assets: [],
    jobs: [],
    candidates: [],
    diskFiles: [],
  };

  const transaction = db.transaction(() => {
    for (const resource of audit.sampleResources) {
      const files = db.prepare("SELECT id, storage_key FROM resource_files WHERE resource_id = ?").all(resource.id);
      for (const file of files) {
        db.prepare("DELETE FROM resource_files WHERE id = ?").run(file.id);
        removed.files.push(file);
        if (removeFiles && file.storage_key && fileExists(storageDir, file.storage_key)) {
          try {
            fs.unlinkSync(path.join(storageDir, file.storage_key));
            removed.diskFiles.push(file.storage_key);
          } catch {
            // A locked file is reported by omission; the database row is gone.
          }
        }
      }
      db.prepare("DELETE FROM resource_slug_aliases WHERE resource_id = ?").run(resource.id);
      db.prepare("DELETE FROM downloads WHERE resource_id = ?").run(resource.id);
      db.prepare("DELETE FROM resources WHERE id = ?").run(resource.id);
      removed.resources.push(resource);
    }

    for (const asset of audit.fixtureAssets) {
      const jobs = db.prepare("SELECT id FROM ingestion_jobs WHERE asset_id = ?").all(asset.id);
      for (const job of jobs) {
        db.prepare("UPDATE discovered_candidates SET job_id = NULL WHERE job_id = ?").run(job.id);
        db.prepare("DELETE FROM ingestion_job_events WHERE job_id = ?").run(job.id);
        db.prepare("DELETE FROM ingestion_jobs WHERE id = ?").run(job.id);
        removed.jobs.push(job.id);
      }
      db.prepare("DELETE FROM document_versions WHERE asset_id = ?").run(asset.id);
      db.prepare("DELETE FROM document_assets WHERE id = ?").run(asset.id);
      removed.assets.push(asset);
    }

    const candidates = db
      .prepare("SELECT id FROM discovered_candidates WHERE url LIKE 'http://localhost%' OR url LIKE 'http://127.0.0.1%'")
      .all();
    for (const candidate of candidates) {
      db.prepare("DELETE FROM discovered_candidates WHERE id = ?").run(candidate.id);
      removed.candidates.push(candidate.id);
    }

    // Recomputed after the deletions above: sample subjects become orphaned
    // only once their sample resources are gone.
    const orphanedNow = db
      .prepare(
        `SELECT s.id, s.name FROM subjects s
          WHERE s.is_sample = 1
            AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.subject_id = s.id)`,
      )
      .all();
    for (const subject of orphanedNow) {
      if (db.prepare("SELECT 1 FROM resources WHERE subject_id = ? LIMIT 1").get(subject.id)) continue;
      db.prepare("DELETE FROM syllabus_units WHERE syllabus_version_id IN (SELECT id FROM syllabus_versions WHERE subject_id = ?)").run(subject.id);
      db.prepare("DELETE FROM syllabus_versions WHERE subject_id = ?").run(subject.id);
      db.prepare("DELETE FROM curriculum_subjects WHERE subject_id = ?").run(subject.id);
      db.prepare("DELETE FROM subjects WHERE id = ? AND is_sample = 1").run(subject.id);
      removed.subjects.push(subject);
    }
  });

  transaction();

  return {
    ...removed,
    afterCounts: {
      resources: Number(db.prepare("SELECT COUNT(*) AS c FROM resources").get().c),
      published: Number(db.prepare("SELECT COUNT(*) AS c FROM resources WHERE status='published'").get().c),
      samples: Number(db.prepare("SELECT COUNT(*) AS c FROM resources WHERE is_sample = 1").get().c),
      subjects: Number(db.prepare("SELECT COUNT(*) AS c FROM subjects").get().c),
      sampleSubjects: Number(db.prepare("SELECT COUNT(*) AS c FROM subjects WHERE is_sample = 1").get().c),
      assets: Number(db.prepare("SELECT COUNT(*) AS c FROM document_assets").get().c),
      fixtureAssets: Number(
        db.prepare("SELECT COUNT(*) AS c FROM document_assets WHERE source_url LIKE 'http://localhost%' OR source_url LIKE 'http://127.0.0.1%'").get().c,
      ),
    },
  };
}

export function renderReport(audit, result = null) {
  const lines = [];
  lines.push("# Catalog cleanup report");
  lines.push("");
  lines.push(`Generated ${audit.generatedAt}`);
  lines.push("");
  lines.push("## Before cleanup");
  lines.push("");
  lines.push("| Metric | Count |");
  lines.push("| --- | --- |");
  lines.push(`| Resources | ${audit.before.resources} |`);
  lines.push(`| Published resources | ${audit.before.published} |`);
  lines.push(`| Sample resources | ${audit.before.sampleResources} |`);
  lines.push(`| Document assets | ${audit.before.assets} |`);
  lines.push(`| Localhost fixture assets | ${audit.before.fixtureAssets} |`);
  lines.push("");
  lines.push("## Sample resources " + (result ? "removed" : "identified"));
  lines.push("");
  if (audit.sampleResources.length === 0) lines.push("None.");
  else {
    lines.push("| Title | Status | Reason |");
    lines.push("| --- | --- | --- |");
    for (const row of audit.sampleResources) lines.push(`| ${row.title} | ${row.status} | ${row.reason} |`);
  }
  lines.push("");
  lines.push("## Genuine resources retained");
  lines.push("");
  if (audit.retained.length === 0) lines.push("None.");
  else {
    lines.push("| Title | Status | Subject | Files | Verified |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const row of audit.retained) lines.push(`| ${row.title} | ${row.status} | ${row.subjectName ?? "—"} | ${row.filesOnDisk} | yes |`);
  }
  lines.push("");
  lines.push("## Authenticity still unconfirmed");
  lines.push("");
  if (audit.uncertain.length === 0) lines.push("None: every retained resource has a readable file on disk.");
  else {
    lines.push("| Title | Problem |");
    lines.push("| --- | --- |");
    for (const row of audit.uncertain) lines.push(`| ${row.title} | ${row.problem} |`);
  }
  lines.push("");
  if (result) {
    lines.push("## Removed");
    lines.push("");
    lines.push(`- Resources: ${result.resources.length}`);
    lines.push(`- Resource file rows: ${result.files.length}`);
    lines.push(`- Document assets: ${result.assets.length}`);
    lines.push(`- Ingestion jobs: ${result.jobs.length}`);
    lines.push(`- Sample subjects: ${result.subjects.length}`);
    lines.push(`- Local disk files: ${result.diskFiles.length}`);
    lines.push("");
    lines.push("## After cleanup");
    lines.push("");
    lines.push("| Metric | Count |");
    lines.push("| --- | --- |");
    for (const [key, value] of Object.entries(result.afterCounts)) lines.push(`| ${key} | ${value} |`);
  }
  lines.push("");
  lines.push("## What was preserved");
  lines.push("");
  lines.push("- Every resource whose `is_sample` is 0 and whose file did not come from localhost.");
  lines.push("- Every AKTU document fetched from `fms.aktu.ac.in` (course structures and syllabi), whether published or awaiting approval.");
  lines.push("- Users, admins, sessions, settings, contributions, requests, tickets and audit history.");
  lines.push("- Original files under `storage/` other than the sample PDFs removed above.");
  lines.push("");
  return lines.join("\n");
}
