/**
 * Builds the Cloudflare Worker bundle for the Next.js site.
 *
 * Why this wrapper exists: Next's standalone tracing copies `better-sqlite3`
 * into `.next/standalone/node_modules`. That package is a native addon — it
 * cannot load in workerd and OpenNext must not upload it — and on Windows
 * OpenNext's packaging step fails outright trying to symlink it (EPERM without
 * Developer Mode). Deleting it between the two build stages fixes both.
 *
 * The Worker never uses it: `lib/db.ts` selects the D1 driver on Workers, so
 * the Node SQLite driver is never imported there.
 *
 *   node scripts/build-worker.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

function run(args) {
  console.log(`\n$ npx ${args.join(" ")}`);
  execFileSync(npx, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
}

/** Removes the directories Next traced for better-sqlite3, including the hashed copies. */
function stripNativeSqlite() {
  const standalone = path.join(root, ".next", "standalone", "node_modules");
  if (!fs.existsSync(standalone)) return;

  for (const entry of fs.readdirSync(standalone)) {
    if (!entry.startsWith("better-sqlite3")) continue;
    const target = path.join(standalone, entry);
    fs.rmSync(target, { recursive: true, force: true });
    console.log(`removed ${path.relative(root, target)} (native addon, not deployable to Workers)`);
  }
}

/** Also drops it from the trace manifests, which is what OpenNext copies from. */
function stripTraceEntries() {
  const root0 = path.join(root, ".next");
  let edited = 0;

  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!entry.name.endsWith(".nft.json")) continue;
      let manifest;
      try {
        manifest = JSON.parse(fs.readFileSync(full, "utf8"));
      } catch {
        continue;
      }
      if (!Array.isArray(manifest.files)) continue;
      const kept = manifest.files.filter((file) => !String(file).includes("better-sqlite3"));
      if (kept.length === manifest.files.length) continue;
      manifest.files = kept;
      fs.writeFileSync(full, JSON.stringify(manifest));
      edited += 1;
    }
  };
  visit(root0);
  if (edited > 0) console.log(`stripped better-sqlite3 from ${edited} trace manifest(s)`);
}

/**
 * The PDF reader renders with pdf.js in the browser, which needs its worker as
 * a same-origin static asset. It is copied from the installed package at build
 * time so the 1.3 MB vendor file is not kept in the repository.
 */
function copyPdfWorker() {
  const source = path.join(root, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs");
  if (!fs.existsSync(source)) {
    console.warn("pdf.worker.min.mjs is missing from pdfjs-dist; the reader will fail to render");
    return;
  }
  const targetDir = path.join(root, "public");
  fs.mkdirSync(targetDir, { recursive: true });
  fs.copyFileSync(source, path.join(targetDir, "pdf.worker.min.mjs"));
  console.log("copied pdf.worker.min.mjs into public/");
}

copyPdfWorker();
run(["next", "build"]);
stripNativeSqlite();
stripTraceEntries();
run(["opennextjs-cloudflare", "build", "--skipNextBuild"]);
console.log("\nWorker bundle ready in .open-next/");
