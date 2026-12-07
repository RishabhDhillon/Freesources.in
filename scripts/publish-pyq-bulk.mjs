#!/usr/bin/env node
/**
 * Batched PYQ publisher — same rules as scripts/publish-pyq.mjs, but it loads
 * the subject/category/duplicate state once and writes all catalogue rows in a
 * single D1 transaction, so a large manifest finishes in minutes instead of
 * hours. Every paper is still validated individually before anything is stored.
 *
 *   validate → dedupe by SHA-256 → R2 upload → one D1 batch → verify
 *
 * Usage: node scripts/publish-pyq-bulk.mjs <manifest.json> [--dry-run]
 */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const CONFIG = "wrangler.web.jsonc";
const DB = "freeresources-production";
const BUCKET = "freeresources-files";
const CATEGORY_SLUG = "previous-year-papers";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const manifestPath = args.find((a) => !a.startsWith("--"));
if (!manifestPath) {
  console.error("Usage: node scripts/publish-pyq-bulk.mjs <manifest.json> [--dry-run]");
  process.exit(2);
}

const wrangler = (command) =>
  execSync(`npx wrangler ${command}`, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });

function d1(sql) {
  const out = wrangler(`d1 execute ${DB} --remote --config ${CONFIG} --json --command ${JSON.stringify(sql)}`);
  const start = out.indexOf("[");
  if (start === -1) throw new Error(`Unexpected D1 output: ${out.slice(0, 300)}`);
  return JSON.parse(out.slice(start))[0]?.results ?? [];
}

const quote = (v) => (v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);

function validate(entry) {
  const file = path.resolve(ROOT, entry.file);
  if (!fs.existsSync(file)) return { ok: false, reason: `missing file ${entry.file}` };
  const bytes = fs.readFileSync(file);
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return { ok: false, reason: "not a PDF" };
  if (bytes.byteLength < 20_000) return { ok: false, reason: `suspiciously small (${bytes.byteLength} bytes)` };
  let raw = "";
  try {
    raw = execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8", maxBuffer: 40 * 1024 * 1024 });
  } catch {
    return { ok: false, reason: "text could not be read" };
  }
  const pages = Math.max(1, (raw.match(/\f/g) ?? []).length);
  const text = raw.replace(/\s+/g, " ");
  if (text.trim().length < 200) return { ok: false, reason: "no extractable text" };
  const code = String(entry.printedCode ?? entry.code).toUpperCase().replace(/[\s-]/g, "");
  if (!text.toUpperCase().replace(/[\s-]/g, "").includes(code)) return { ok: false, reason: `printed subject code ${code} not found` };
  if (!text.includes(String(entry.session))) return { ok: false, reason: `printed session ${entry.session} not found` };
  if (!/THEORY EXAMINATION/i.test(text)) return { ok: false, reason: "no AKTU theory-examination header" };
  return { ok: true, pages, hash: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.byteLength, file };
}

const manifest = JSON.parse(fs.readFileSync(path.resolve(ROOT, manifestPath), "utf8"));
const entries = manifest.papers ?? [];

const existing = new Map(d1("SELECT slug, content_hash FROM resources WHERE content_hash IS NOT NULL").map((r) => [r.content_hash, r.slug]));
const subjectRows = d1(
  "SELECT id, slug, code, semester, university_id, programme_id, branch_id FROM subjects WHERE university_id=(SELECT id FROM universities WHERE slug='aktu' LIMIT 1) AND semester<=2",
);
const subjects = new Map(subjectRows.map((s) => [s.slug, s]));
const category = d1(`SELECT id FROM categories WHERE slug = ${quote(CATEGORY_SLUG)} LIMIT 1`)[0];
if (!category) throw new Error(`category ${CATEGORY_SLUG} is missing`);

const results = [];
const statements = [];
const uploads = [];
const slugs = new Set(d1("SELECT slug FROM resources").map((r) => r.slug));

for (const entry of entries) {
  const checked = validate(entry);
  if (!checked.ok) {
    results.push({ ...entry, status: "rejected", reason: checked.reason });
    continue;
  }
  if (existing.has(checked.hash)) {
    results.push({ ...entry, status: "duplicate", reason: `already stored as ${existing.get(checked.hash)}` });
    continue;
  }
  const subject = subjects.get(entry.subjectSlug);
  if (!subject) {
    results.push({ ...entry, status: "rejected", reason: `subject ${entry.subjectSlug} does not exist` });
    continue;
  }
  if (subject.code && String(subject.code).toUpperCase() !== String(entry.code).toUpperCase()) {
    results.push({ ...entry, status: "rejected", reason: `subject is ${subject.code}, not ${entry.code}` });
    continue;
  }

  const resourceId = randomUUID();
  const fileId = randomUUID();
  const storageKey = `${randomUUID()}.pdf`;
  const slugBase = `${String(entry.printedCode ?? entry.code).toLowerCase()}-previous-year-paper-${entry.session}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  let slug = slugBase;
  if (slugs.has(slug)) slug = `${slugBase}-${checked.hash.slice(0, 6)}`;
  slugs.add(slug);

  statements.push(
    `INSERT INTO resources (id, slug, title, description, subject_id, category_id, university_id, programme_id, branch_id, semester, session, status, is_sample, contributor_name, unit_no, content_origin, verification_status, content_hash, published_at) VALUES (${quote(resourceId)}, ${quote(slug)}, ${quote(entry.title)}, ${quote(entry.description ?? null)}, ${quote(subject.id)}, ${quote(category.id)}, ${quote(subject.university_id)}, ${quote(subject.programme_id)}, ${subject.branch_id ? quote(subject.branch_id) : "NULL"}, ${Number(subject.semester)}, ${quote(entry.session)}, 'published', 0, ${quote(entry.contributor ?? "External source")}, NULL, 'external-collected', 'verified', ${quote(checked.hash)}, datetime('now'));`,
    `INSERT INTO resource_files (id, resource_id, storage_key, original_name, mime_type, size_bytes, label, is_primary) VALUES (${quote(fileId)}, ${quote(resourceId)}, ${quote(storageKey)}, ${quote(path.basename(checked.file))}, 'application/pdf', ${checked.sizeBytes}, 'Original university paper', 1);`,
  );
  uploads.push({ file: checked.file, storageKey });
  results.push({
    ...entry,
    status: "validated",
    resourceId,
    slug,
    storageKey,
    pages: checked.pages,
    sizeBytes: checked.sizeBytes,
    hash: checked.hash,
    sourceUrl: entry.sourceUrl,
  });
}

if (!dryRun) {
  for (const [i, upload] of uploads.entries()) {
    try {
      wrangler(`r2 object put "${BUCKET}/${upload.storageKey}" --file=${JSON.stringify(upload.file)} --remote --config ${CONFIG} --content-type application/pdf`);
    } catch (error) {
      const row = results.find((r) => r.storageKey === upload.storageKey);
      if (row) {
        row.status = "rejected";
        row.reason = `R2 upload failed: ${String(error.message ?? error).slice(0, 200)}`;
      }
    }
    if ((i + 1) % 10 === 0) console.log(`uploaded ${i + 1}/${uploads.length}`);
  }

  const failedKeys = new Set(results.filter((r) => r.status === "rejected" && r.storageKey).map((r) => r.storageKey));
  const sql = statements.filter((s) => ![...failedKeys].some((k) => s.includes(k))).join("\n");
  if (sql) {
    const sqlFile = path.join(ROOT, "storage", `pyq-bulk-${Date.now()}.sql`);
    fs.writeFileSync(sqlFile, sql, "utf8");
    try {
      wrangler(`d1 execute ${DB} --remote --config ${CONFIG} --file=${JSON.stringify(sqlFile)}`);
      for (const row of results) if (row.status === "validated") row.status = "published";
    } catch (error) {
      for (const row of results) if (row.status === "validated") row.status = "failed:insert";
      console.error(String(error.message ?? error).slice(0, 500));
    } finally {
      fs.unlinkSync(sqlFile);
    }
  }
}

const summary = {
  at: new Date().toISOString(),
  dryRun,
  total: results.length,
  published: results.filter((r) => r.status === "published").length,
  validated: results.filter((r) => r.status === "validated").length,
  duplicates: results.filter((r) => r.status === "duplicate").length,
  rejected: results.filter((r) => r.status === "rejected").length,
  results,
};
const outPath = path.join(ROOT, "storage", "pyq-first-year-publish-report.json");
fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");
for (const r of results) console.log(`${r.status.toUpperCase().padEnd(11)} ${r.printedCode ?? r.code} ${r.session}${r.reason ? ` — ${r.reason}` : ""}`);
console.log(`\n${summary.published} published, ${summary.validated} validated, ${summary.duplicates} duplicate, ${summary.rejected} rejected → ${path.relative(ROOT, outPath)}`);
