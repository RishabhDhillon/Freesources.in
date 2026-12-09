/**
 * Audits the local catalogue and, with --apply, removes sample/fixture data.
 *
 *   node scripts/cleanup-sample-data.mjs                 # dry run, writes no data
 *   node scripts/cleanup-sample-data.mjs --apply         # deletes sample rows
 *   node scripts/cleanup-sample-data.mjs --apply --remove-files
 *   node scripts/cleanup-sample-data.mjs --report docs/CATALOG-CLEANUP.md
 *
 * Never touches anything not classified as sample by scripts/catalog-cleanup.mjs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { applyCleanup, auditCatalog, renderReport, storageDirFor } from "./catalog-cleanup.mjs";

// fileURLToPath decodes %20 etc.; reading `url.pathname` writes reports into a
// directory literally named "RD%20DOCS" on Windows.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = process.env.DATABASE_PATH ? path.resolve(process.env.DATABASE_PATH) : path.join(root, "db", "freeresources.db");
const storageDir = storageDirFor(root);
const apply = process.argv.includes("--apply");
const removeFiles = process.argv.includes("--remove-files");
const reportIndex = process.argv.indexOf("--report");
const reportPath = reportIndex >= 0 ? path.resolve(root, process.argv[reportIndex + 1]) : null;

if (!fs.existsSync(dbPath)) {
  console.error(`No database at ${dbPath}`);
  process.exit(1);
}

const db = new Database(dbPath);
db.pragma("foreign_keys = ON");

const audit = auditCatalog(db, { storageDir });

console.log(`Catalogue: ${dbPath}`);
console.log(`Storage:   ${storageDir}`);
console.log(`Resources before: ${audit.before.resources} (${audit.before.published} published)`);
console.log(`Sample resources: ${audit.sampleResources.length}`);
for (const row of audit.sampleResources) console.log(`  - [${row.status}] ${row.title}  (${row.reason})`);
console.log(`Localhost fixture assets: ${audit.fixtureAssets.length}`);
console.log(`Orphan sample subjects: ${audit.orphanSampleSubjects.length}`);
console.log(`Retained genuine resources: ${audit.retained.length}`);
for (const row of audit.retained) console.log(`  + [${row.status}] ${row.title}  (files on disk: ${row.filesOnDisk})`);
console.log(`Unconfirmed / broken: ${audit.uncertain.length}`);
for (const row of audit.uncertain) console.log(`  ? ${row.title} — ${row.problem}`);

if (audit.sampleSubjectsStaying.length > 0) {
  console.log(`Sample subjects still referenced by resources: ${audit.sampleSubjectsStaying.map((s) => s.name).join(", ")}`);
}

let result = null;
if (apply) {
  result = applyCleanup(db, audit, { storageDir, removeFiles });
  console.log("\nApplied cleanup:");
  console.log(`  resources deleted: ${result.resources.length}`);
  console.log(`  resources now:     ${result.afterCounts.resources} (${result.afterCounts.published} published)`);
  console.log(`  sample rows left:  ${result.afterCounts.samples}`);
  console.log(`  fixture assets:    ${result.afterCounts.fixtureAssets}`);
  console.log(`  subjects now:      ${result.afterCounts.subjects}`);
} else {
  console.log("\nDry run. Re-run with --apply to delete the rows listed above.");
}

if (reportPath) {
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, renderReport(audit, result), "utf8");
  console.log(`Report written to ${reportPath}`);
}

db.close();
