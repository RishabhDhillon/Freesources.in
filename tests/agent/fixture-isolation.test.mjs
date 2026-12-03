import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * Root-cause guard: the sample catalogue must be impossible to seed into a
 * production runtime, whatever flags a start script passes.
 */
test("seed refuses --with-fixtures in a production environment", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fr-fixture-test-"));
  const result = spawnSync(process.execPath, ["scripts/seed.mjs", "--with-fixtures"], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "production", DATABASE_PATH: path.join(dir, "db.sqlite") },
    encoding: "utf8",
  });
  assert.equal(result.status, 1, `expected refusal, got exit ${result.status}: ${result.stdout} ${result.stderr}`);
  assert.match(result.stderr, /Refusing to seed the SAMPLE catalog/);
  assert.equal(fs.existsSync(path.join(dir, "db.sqlite")), false, "no database should be created by a refused run");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("seed refuses --with-fixtures for a Vercel deployment", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fr-fixture-test-"));
  const env = { ...process.env, VERCEL_ENV: "production", DATABASE_PATH: path.join(dir, "db.sqlite") };
  delete env.NODE_ENV;
  const result = spawnSync(process.execPath, ["scripts/seed.mjs", "--with-fixtures"], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
