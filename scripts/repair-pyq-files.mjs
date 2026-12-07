#!/usr/bin/env node
/**
 * Repairs a PYQ resource that was inserted without its file row.
 *
 * A catalogue entry with no resource_files row is invisible to students, so a
 * half-published paper is worse than none. This uploads the original PDF and
 * attaches it to the existing resource, then verifies the pair through D1.
 *
 * Usage: node scripts/repair-pyq-files.mjs <manifest.json>
 */
import { createHash, randomUUID } from "node:crypto";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const CONFIG = "wrangler.web.jsonc";
const DB = "freeresources-production";
const BUCKET = "freeresources-files";
const manifest = JSON.parse(fs.readFileSync(path.resolve(ROOT, process.argv[2]), "utf8"));

const wrangler = (command) =>
  execSync(`npx wrangler ${command}`, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });

function d1(sql) {
  const out = wrangler(`d1 execute ${DB} --remote --config ${CONFIG} --json --command ${JSON.stringify(sql)}`);
  return JSON.parse(out.slice(out.indexOf("[")))[0]?.results ?? [];
}

const quote = (v) => (v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);

for (const entry of manifest.papers) {
  const file = path.resolve(ROOT, entry.file);
  const hash = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const resource = d1(`SELECT r.id, r.slug, f.id AS fileId FROM resources r LEFT JOIN resource_files f ON f.resource_id = r.id WHERE r.content_hash = ${quote(hash)} LIMIT 1`)[0];
  if (!resource) {
    console.log(`MISSING  ${entry.printedCode} ${entry.session} — no resource row`);
    continue;
  }
  if (resource.fileId) {
    console.log(`OK       ${entry.printedCode} ${entry.session} — ${resource.slug}`);
    continue;
  }
  const storageKey = `${randomUUID()}.pdf`;
  const size = fs.statSync(file).size;
  try {
    wrangler(`r2 object put "${BUCKET}/${storageKey}" --file=${JSON.stringify(file)} --remote --config ${CONFIG} --content-type application/pdf`);
  } catch (error) {
    console.log(`FAILED   ${entry.printedCode} ${entry.session} — R2: ${String(error.message ?? error).slice(0, 120)}`);
    continue;
  }
  const sql = `INSERT INTO resource_files (id, resource_id, storage_key, original_name, mime_type, size_bytes, label, is_primary) VALUES (${quote(randomUUID())}, ${quote(resource.id)}, ${quote(storageKey)}, ${quote(path.basename(file))}, 'application/pdf', ${size}, 'Original university paper', 1);`;
  const sqlFile = path.join(ROOT, "storage", `repair-${randomUUID()}.sql`);
  fs.writeFileSync(sqlFile, sql, "utf8");
  try {
    wrangler(`d1 execute ${DB} --remote --config ${CONFIG} --file=${JSON.stringify(sqlFile)}`);
    const check = d1(`SELECT f.storage_key FROM resources r JOIN resource_files f ON f.resource_id = r.id WHERE r.id = ${quote(resource.id)}`)[0];
    console.log(`${check ? "REPAIRED" : "UNVERIFIED"} ${entry.printedCode} ${entry.session} — ${resource.slug}`);
  } finally {
    fs.unlinkSync(sqlFile);
  }
}
