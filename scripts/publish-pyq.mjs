#!/usr/bin/env node
/**
 * Publishes verified previous-year papers into the OKNotes catalogue.
 *
 * The web app's publication path (`lib/catalogue-publish.ts`) runs inside the
 * Worker. This script performs the same steps from the developer machine against
 * production D1 + R2, so an acquired paper lands in exactly the rows the
 * catalogue query reads:
 *
 *   validate → hash dedupe → R2 upload → resources row → resource_files row
 *   → published → verify through D1
 *
 * Refusals are deliberate and loud:
 *   - not a PDF (magic bytes)                     → skipped
 *   - page count cannot be read                   → skipped
 *   - subject code or exam session absent from the
 *     printed text                                → skipped (never "guessed")
 *   - identical content_hash already stored       → skipped as duplicate
 *
 * Usage:
 *   node scripts/publish-pyq.mjs data/pyq-manifest.json --dry-run
 *   node scripts/publish-pyq.mjs data/pyq-manifest.json
 */

import { createHash, randomUUID } from "node:crypto";
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const CONFIG = "wrangler.web.jsonc";
const DB = "freeresources-production";
const BUCKET = "freeresources-files";
const CATEGORY_SLUG = "previous-year-papers";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const manifestPath = args.find((arg) => !arg.startsWith("--"));
if (!manifestPath) {
  console.error("Usage: node scripts/publish-pyq.mjs <manifest.json> [--dry-run]");
  process.exit(2);
}

function wrangler(command) {
  // execSync (a shell) is required on Windows, where npx is npx.cmd.
  return execSync(`npx wrangler ${command}`, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 20 * 1024 * 1024,
  });
}

/** Runs a D1 query and returns parsed rows. */
function d1(sql) {
  const out = wrangler(`d1 execute ${DB} --remote --config ${CONFIG} --json --command ${JSON.stringify(sql)}`);
  const start = out.indexOf("[");
  if (start === -1) throw new Error(`Unexpected D1 output: ${out.slice(0, 300)}`);
  const parsed = JSON.parse(out.slice(start));
  return parsed[0]?.results ?? [];
}

function tool(name, argsList) {
  try {
    return execFileSync(name, argsList, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).toString();
  } catch {
    return null;
  }
}

function quote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Reads the printed text of a scanned paper.
 *
 * A scan has no text layer, so the pages are rendered and OCR'd. Only the first
 * two pages are read: the subject code, session and examination header are on
 * page 1, and page 2 confirms the paper continues normally. If OCR tooling is
 * missing this returns null, and the caller reports that honestly rather than
 * pretending the document could not be verified.
 */
function ocrText(file) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pyq-ocr-"));
  try {
    const rendered = execFileSync(
      "python",
      [path.join(ROOT, "scripts", "pdf-pages.py"), file, outDir, "2"],
      { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const parsed = JSON.parse(rendered.trim().split("\n").pop());
    const ocr = execFileSync("node", [path.join(ROOT, "scripts", "ocr-pages.mjs"), ...parsed.rendered], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 20 * 1024 * 1024,
    });
    return (JSON.parse(ocr).pages ?? []).join("\n");
  } catch (error) {
    console.warn(`  OCR unavailable for ${path.basename(file)}: ${String(error.message ?? error).slice(0, 160)}`);
    return null;
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

function validate(entry) {
  const file = path.resolve(ROOT, entry.file);
  if (!fs.existsSync(file)) return { ok: false, reason: `missing file ${entry.file}` };
  const bytes = fs.readFileSync(file);
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return { ok: false, reason: "not a PDF" };
  if (bytes.byteLength < 20_000) return { ok: false, reason: `suspiciously small (${bytes.byteLength} bytes)` };

  let raw = tool("pdftotext", [file, "-"]) ?? "";
  let ocrVerified = false;
  if (raw.replace(/\s+/g, " ").trim().length < 200) {
    const recognised = ocrText(file);
    if (recognised && recognised.replace(/\s+/g, " ").trim().length >= 200) {
      raw = recognised;
      ocrVerified = true;
    }
  }
  // pdfinfo is not installed everywhere; the text layer's form feeds give the
  // same page count for these papers, and 0 means the file could not be read.
  const info = tool("pdfinfo", [file]);
  const pages = info
    ? Number((info.match(/^Pages:\s+(\d+)/m) ?? [])[1] ?? 0)
    : Math.max(1, (raw.match(/\f/g) ?? []).length);
  if (!pages) return { ok: false, reason: "page count could not be read" };

  const text = raw.replace(/\s+/g, " ");
  if (text.trim().length < 200) {
    return { ok: false, reason: "no extractable text (scanned image), cannot verify subject code or session" };
  }

  // A subject keeps its identity across scheme revisions while its printed code
  // changes (BCS301 was KCS301 before 2023-24). The code printed on the paper is
  // what must appear in the text; `printedCode` records that honestly.
  const code = String(entry.printedCode ?? entry.code).toUpperCase().replace(/[\s-]/g, "");
  const flat = text.toUpperCase().replace(/[\s-]/g, "");
  if (!flat.includes(code)) return { ok: false, reason: `printed subject code ${code} not found in the paper` };
  const session = String(entry.session);
  if (!text.includes(session)) return { ok: false, reason: `printed exam session ${session} not found in the paper` };
  if (!/THEORY EXAMINATION/i.test(text)) return { ok: false, reason: "no AKTU theory-examination header in the paper" };

  return {
    ok: true,
    pages,
    ocrVerified,
    hash: createHash("sha256").update(bytes).digest("hex"),
    sizeBytes: bytes.byteLength,
    file,
  };
}

const manifest = JSON.parse(fs.readFileSync(path.resolve(ROOT, manifestPath), "utf8"));
const results = [];

for (const entry of manifest.papers ?? []) {
  const checked = validate(entry);
  if (!checked.ok) {
    results.push({ ...entry, status: "rejected", reason: checked.reason });
    continue;
  }

  const duplicate = d1(`SELECT id, slug FROM resources WHERE content_hash = ${quote(checked.hash)} LIMIT 1`)[0];
  if (duplicate) {
    results.push({ ...entry, status: "duplicate", reason: `already stored as ${duplicate.slug}`, hash: checked.hash });
    continue;
  }

  const subject = d1(`SELECT id, code, name, semester, university_id, programme_id, branch_id FROM subjects WHERE slug = ${quote(entry.subjectSlug)} LIMIT 1`)[0];
  if (!subject) {
    results.push({ ...entry, status: "rejected", reason: `subject ${entry.subjectSlug} does not exist` });
    continue;
  }
  if (subject.code && String(subject.code).toUpperCase() !== String(entry.code).toUpperCase()) {
    results.push({ ...entry, status: "rejected", reason: `subject ${entry.subjectSlug} is ${subject.code}, not ${entry.code}` });
    continue;
  }

  const category = d1(`SELECT id FROM categories WHERE slug = ${quote(CATEGORY_SLUG)} LIMIT 1`)[0];
  if (!category) {
    results.push({ ...entry, status: "rejected", reason: `category ${CATEGORY_SLUG} is missing` });
    continue;
  }

  const resourceId = randomUUID();
  const fileId = randomUUID();
  const storageKey = `${randomUUID()}.pdf`;
  const slugBase = `${String(entry.code).toLowerCase()}-previous-year-paper-${entry.session}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  // Two papers for the same subject and session (a re-exam, or a scan published
  // alongside a digital copy) must not collide on the slug.
  const slug = d1(`SELECT slug FROM resources WHERE slug = ${quote(slugBase)} LIMIT 1`)[0]
    ? `${slugBase}-${checked.hash.slice(0, 6)}`
    : slugBase;
  const title = entry.title;

  const sql = [
    `INSERT INTO resources
       (id, slug, title, description, subject_id, category_id, university_id, programme_id, branch_id,
        semester, session, status, is_sample, contributor_name, unit_no, content_origin,
        verification_status, content_hash, published_at)
     VALUES (${quote(resourceId)}, ${quote(slug)}, ${quote(title)}, ${quote(entry.description ?? null)},
        ${quote(subject.id)}, ${quote(category.id)}, ${quote(subject.university_id)}, ${quote(subject.programme_id)},
        ${subject.branch_id ? quote(subject.branch_id) : "NULL"}, ${Number(subject.semester)}, ${quote(entry.session)},
        'published', 0, ${quote(entry.contributor ?? "External source")}, NULL, 'external-collected',
        'verified', ${quote(checked.hash)}, datetime('now'));`,
    `INSERT INTO resource_files (id, resource_id, storage_key, original_name, mime_type, size_bytes, label, is_primary)
     VALUES (${quote(fileId)}, ${quote(resourceId)}, ${quote(storageKey)}, ${quote(path.basename(checked.file))},
        'application/pdf', ${checked.sizeBytes}, 'Original university paper', 1);`,
  ].join("\n");

  if (dryRun) {
    results.push({ ...entry, status: "ready", slug, pages: checked.pages, hash: checked.hash, sql });
    continue;
  }

  try {
    wrangler(`r2 object put "${BUCKET}/${storageKey}" --file=${JSON.stringify(checked.file)} --remote --config ${CONFIG} --content-type application/pdf`);
  } catch (error) {
    results.push({ ...entry, status: "rejected", reason: `R2 upload failed: ${String(error).slice(0, 200)}` });
    continue;
  }

  const sqlFile = path.join(ROOT, "storage", `pyq-${resourceId}.sql`);
  fs.writeFileSync(sqlFile, sql, "utf8");
  try {
    wrangler(`d1 execute ${DB} --remote --config ${CONFIG} --file=${JSON.stringify(sqlFile)}`);
  } catch (error) {
    results.push({ ...entry, status: "rejected", reason: `D1 insert failed: ${String(error).slice(0, 300)}` });
    continue;
  } finally {
    fs.unlinkSync(sqlFile);
  }

  const stored = d1(`SELECT r.id, r.slug, r.status, f.storage_key FROM resources r JOIN resource_files f ON f.resource_id = r.id WHERE r.id = ${quote(resourceId)}`)[0];
  results.push({
    ...entry,
    status: stored?.status === "published" ? "published" : "failed",
    resourceId,
    slug: stored?.slug ?? slug,
    storageKey,
    pages: checked.pages,
    sizeBytes: checked.sizeBytes,
    hash: checked.hash,
    ocrVerified: checked.ocrVerified === true,
    verifiedRows: Boolean(stored),
  });
}

const summary = {
  at: new Date().toISOString(),
  dryRun,
  total: results.length,
  published: results.filter((row) => row.status === "published").length,
  ready: results.filter((row) => row.status === "ready").length,
  duplicates: results.filter((row) => row.status === "duplicate").length,
  rejected: results.filter((row) => row.status === "rejected").length,
  results,
};

const outPath = path.join(ROOT, "storage", "pyq-publish-report.json");
fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");

for (const row of results) {
  console.log(`${row.status.toUpperCase().padEnd(9)} ${row.code} ${row.session} ${row.status === "rejected" ? `— ${row.reason}` : ""}`);
}
console.log(`\n${summary.published} published, ${summary.duplicates} duplicate, ${summary.rejected} rejected → ${path.relative(ROOT, outPath)}`);
if (summary.rejected > 0) process.exitCode = 1;
