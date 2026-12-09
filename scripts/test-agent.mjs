#!/usr/bin/env node
/**
 * Runs every agent test file one at a time and stops at the first failure.
 *
 * The tests use `node:test`, but they run under **Bun**: the PDF verifier needs
 * `pdfjs-dist` v6, which calls `Promise.withResolvers` and therefore needs
 * Node 22 or newer. Bun provides it everywhere, so Bun is the supported runner
 * (see `agent-docs/05-CRAWLER-V2-RUNBOOK.md`).
 *
 * Usage:
 *   npm run test:agent              # every file
 *   npm run test:agent -- url       # files whose name contains "url"
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const filter = process.argv[2] ?? "";
const dir = path.join(process.cwd(), "tests", "agent");

const runner = process.env.FREEBUFF_BUN || process.env.BUN_BIN || "bun";
const probe = spawnSync(runner, ["--version"], { encoding: "utf8" });
if (probe.status !== 0) {
  console.error(`This suite needs Bun (tried "${runner}"). Install Bun or set FREEBUFF_BUN.`);
  process.exit(2);
}

const files = readdirSync(dir)
  .filter((name) => /\.test\.(ts|mjs)$/.test(name) && name.includes(filter))
  .sort()
  .map((name) => path.join("tests", "agent", name));

if (!files.length) {
  console.error(`No test files matched "${filter}" in ${dir}.`);
  process.exit(2);
}

console.log(`Running ${files.length} test file(s) one at a time with Bun ${probe.stdout.trim()}.`);
let failed = 0;
for (const file of files) {
  console.log(`\n=== ${file}`);
  const result = spawnSync(runner, ["test", "--timeout", "60000", file], { stdio: "inherit" });
  if (result.status !== 0) {
    failed += 1;
    console.error(`\nFAILED: ${file} (exit ${result.status}). Stopping.`);
    break;
  }
}

if (failed) {
  console.error(`\n${failed} file failed.`);
  process.exit(1);
}
console.log(`\nAll ${files.length} test file(s) passed.`);
