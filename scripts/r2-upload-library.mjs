/**
 * Copies the local PDF library into the `FILES` R2 bucket.
 *
 * Every `resource_files.storage_key` in the database is a bare filename that
 * must exist as an R2 object with the same key. Uploads made after the
 * deployment go to R2 directly; this backfills the files that were uploaded
 * while the site ran on a local filesystem.
 *
 *   node scripts/r2-upload-library.mjs --local     # against .wrangler state
 *   node scripts/r2-upload-library.mjs --remote    # against your account
 *
 * Options:
 *   --bucket <name>   defaults to freeresources-files
 *   --dir <path>      defaults to storage/uploads
 *   --config <path>   defaults to wrangler.web.jsonc
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const remote = args.includes("--remote");
const value = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const bucket = value("--bucket", "freeresources-files");
const dir = path.resolve(value("--dir", path.join("storage", "uploads")));
const config = value("--config", "wrangler.web.jsonc");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

if (!fs.existsSync(dir)) {
  console.error(`No library directory at ${dir}`);
  process.exit(1);
}

const files = fs
  .readdirSync(dir, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".pdf"))
  .map((entry) => entry.name);

if (files.length === 0) {
  console.log("No PDFs to upload.");
  process.exit(0);
}

console.log(`Uploading ${files.length} file(s) to ${bucket} (${remote ? "remote" : "local"})…`);

let uploaded = 0;
for (const name of files) {
  const file = path.join(dir, name);
  const target = `${bucket}/${name}`;
  const command = ["wrangler", "r2", "object", "put", target, "--file", file, "--config", config];
  // Wrangler defaults `r2 object put` to the local simulator, so the scope
  // has to be spelled out either way.
  command.push(remote ? "--remote" : "--local");
  try {
    // `npx.cmd` needs a shell on Windows, and a shell splits arguments on
    // spaces, so every argument is quoted (the project path contains one).
    const windows = process.platform === "win32";
    const quoted = windows ? command.map((part) => `"${part}"`) : command;
    execFileSync(npx, quoted, { stdio: "pipe", shell: windows });
    uploaded += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    const detail = error.stderr?.toString().trim().split("\n").slice(-2).join(" ") ?? "";
    console.error(`  ✗ ${name} ${detail}`);
  }
}

console.log(`\n${uploaded}/${files.length} uploaded.`);
if (uploaded !== files.length) process.exitCode = 1;
