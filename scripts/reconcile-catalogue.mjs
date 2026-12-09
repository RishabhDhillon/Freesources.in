#!/usr/bin/env node
/**
 * Catalogue reconciliation, run against the deployed Worker.
 *
 * The R2 bucket is only bound inside the Worker, so the checks that need both
 * D1 and R2 live in /api/admin/catalogue/health. This script authenticates as an
 * administrator, prints the exact counts and, with --apply, runs the safe repair.
 *
 *   node scripts/reconcile-catalogue.mjs                 # report only
 *   node scripts/reconcile-catalogue.mjs --apply         # report + repair
 *   node scripts/reconcile-catalogue.mjs --base=http://localhost:3000
 *
 * Credentials default to the documented bootstrap admin; override with
 * ADMIN_EMAIL / ADMIN_PASSWORD.
 */

const base = (process.argv.find((arg) => arg.startsWith("--base="))?.slice(7) || "https://oknotes.in").replace(/\/$/, "");
const apply = process.argv.includes("--apply");
const email = process.env.ADMIN_EMAIL || "admin@freeresources.in";
const password = process.env.ADMIN_PASSWORD || "FreeResources@2026";

function printHealth(health) {
  const rows = [
    ["PDFs stored (distinct objects)", health.totals.storedPdfs],
    ["Resource records", health.totals.resources],
    ["Revision sheet records", health.totals.revisionSheets],
    ["Valid PDFs", health.files.validPdf],
    ["Missing from R2", health.files.missingFromStorage],
    ["Invalid PDF header", health.files.notPdf],
    ["Resources with no file record", health.files.noFileRecord],
    ["Visible through public API", health.visibility.visibleThroughApi],
    ["Visible on subject pages", health.visibility.visibleOnSubjectPage],
    ["Visible on unit pages", health.visibility.visibleOnUnitPage],
    ["Valid but unreachable", health.visibility.unreachable],
    ["Hidden by status", health.filters.hiddenByStatus],
    ["Hidden by sample flag", health.filters.hiddenBySampleFlag],
    ["Missing subject association", health.associations.missingSubject],
    ["Missing unit association", health.associations.missingUnit],
    ["Duplicate content", health.integrity.duplicateContent],
    ["Orphaned objects", health.integrity.orphanedObjects],
  ];
  console.log(`\nCatalogue health — ${health.generatedAt}\n`);
  for (const [label, value] of rows) console.log(`  ${String(label).padEnd(34)} ${value}`);

  if (health.issues.unreachable.length) {
    console.log("\n  Valid files not reachable:");
    for (const row of health.issues.unreachable.slice(0, 40)) {
      console.log(`   - [${row.kind}] ${row.title} — ${row.reason} (${row.id})`);
    }
  }
  if (health.issues.missingObjects.length) {
    console.log("\n  Records whose object is missing:");
    for (const row of health.issues.missingObjects.slice(0, 40)) {
      console.log(`   - [${row.kind}] ${row.title} — ${row.storageKey}`);
    }
  }
  console.log("");
}

async function login() {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Login failed (${response.status}). Set ADMIN_EMAIL / ADMIN_PASSWORD.`);
  const cookie = response.headers.getSetCookie?.().map((entry) => entry.split(";")[0]).join("; ");
  if (!cookie) throw new Error("Login succeeded but returned no session cookie.");
  return cookie;
}

const cookie = await login();

const report = await fetch(`${base}/api/admin/catalogue/health`, { headers: { cookie } });
if (!report.ok) throw new Error(`Health request failed (${report.status}).`);
const { health } = await report.json();
console.log(`Reconciling ${base}`);
printHealth(health);

if (!apply) {
  console.log("Report only. Re-run with --apply to repair safe records.\n");
  process.exit(0);
}

const repair = await fetch(`${base}/api/admin/catalogue/health`, {
  method: "POST",
  headers: { cookie, Origin: base },
});
if (!repair.ok) throw new Error(`Repair request failed (${repair.status}).`);
const result = await repair.json();
console.log("Repair result:");
console.log(`  resources published : ${result.repair.resourcesPublished}`);
console.log(`  sheets completed    : ${result.repair.sheetsCompleted}`);
console.log(`  hashes backfilled   : ${result.repair.hashesBackfilled}`);
console.log(`  duplicates hidden   : ${result.repair.duplicatesHidden}`);
console.log(`  skipped             : ${result.repair.skipped}`);
for (const note of result.repair.notes ?? []) console.log(`  note                : ${note}`);
console.log("");
printHealth(result.health);
