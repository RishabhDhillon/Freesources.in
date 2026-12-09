/**
 * End-to-end integration test for Crawler v2 (Phases 0-4).
 *
 * Builds a real SQLite database from `db/schema.sql` + `db/acquisition.sql`,
 * turns the flags on, and pushes real fixture PDFs through `processJob()`:
 * downloading → verifying → validating → … → awaiting_approval → approved →
 * completed. The network is a fake fetch, storage is an in-memory driver, and
 * OCR is not used (rasterising stays off so the test is fast and offline).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import Database from "better-sqlite3";

import { all, one, run } from "../../lib/db";
import { addColumnIfMissing } from "../../lib/database/shared";
import { makeTempDatabase, seedAkTU } from "./helpers";

// Local-address fetching is enabled only for this test; the fake fetch never
// opens a socket.
process.env.ACQUISITION_ALLOW_LOCAL_FETCH = "1";

const temp = makeTempDatabase();
{
  const seed = new Database(temp.file);
  // The SQLite and D1 drivers both apply these after the schema files, so the
  // test does the same; db/schema.sql alone lacks the later columns.
  for (const entry of addColumnIfMissing()) {
    try {
      seed.exec(entry.ddl);
    } catch {
      // Column already present.
    }
  }
  // db/schema.sql is older than the numbered D1 migrations (for example
  // resources.content_origin). A real deployment runs `db:migrate`; this test
  // replays the same files so the pipeline sees the production shape.
  const migrationDir = path.join(process.cwd(), "db", "d1");
  for (const file of fs.readdirSync(migrationDir).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0001")) continue;
    try {
      seed.exec(fs.readFileSync(path.join(migrationDir, file), "utf8"));
    } catch {
      // Already applied by an earlier statement or the schema files.
    }
  }
  seedAkTU(seed);
  seed.close();
}

const FIXTURE = path.join(process.cwd(), "tests", "fixtures", "pdf", "scanned-40p.pdf");
const PDF_BYTES = fs.readFileSync(FIXTURE);
const SOURCE_URL = "http://127.0.0.1:8099/notes/bcs301-notes.pdf";

/* ------------------------------------------------------------------ mocks */

const files = new Map<string, Buffer>();
const deleted: string[] = [];

async function installMocks(): Promise<void> {
  const { setStorageDriverForTests } = await import("../../lib/acquisition/storage");
  setStorageDriverForTests({
    id: "local",
    async put(key, bytes) {
      files.set(key, Buffer.from(bytes));
    },
    async get(key) {
      const value = files.get(key);
      if (!value) throw new Error(`missing object ${key}`);
      return value;
    },
    async delete(key) {
      deleted.push(key);
      files.delete(key);
    },
    async exists(key) {
      return files.has(key);
    },
    async signedUrl() {
      return null;
    },
    localPath() {
      return null;
    },
  });

  globalThis.fetch = (async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/robots.txt")) {
      return new Response("", { status: 404 });
    }
    if (url.includes(".pdf")) {
      return new Response(new Uint8Array(PDF_BYTES), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(PDF_BYTES.byteLength),
          etag: '"fixture-v1"',
          "last-modified": "Wed, 01 Jan 2025 00:00:00 GMT",
        },
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

async function enable(flags: Record<string, string>): Promise<void> {
  const { setSetting } = await import("../../lib/acquisition/store");
  for (const [key, value] of Object.entries(flags)) await setSetting(key, value);
}

/** Runs stages until the job reaches a hold or terminal stage. */
async function drive(jobId: string, maxSteps = 25): Promise<string[]> {
  const { processJob } = await import("../../lib/acquisition/pipeline");
  const seen: string[] = [];
  for (let step = 0; step < maxSteps; step += 1) {
    const before = await one<{ stage: string; state: string }>(
      "SELECT stage, state FROM ingestion_jobs WHERE id = ?",
      [jobId],
    );
    if (before) seen.push(String(before.stage));
    if (before && ["awaiting_approval", "completed", "rejected", "failed", "needs_review"].includes(before.state)) {
      if (before.state !== "needs_review" || before.stage === "awaiting_approval") break;
    }
    if (before && ["awaiting_approval", "completed", "rejected", "failed"].includes(before.stage)) break;
    await processJob(jobId);
    const after = await one<{ stage: string; state: string }>(
      "SELECT stage, state FROM ingestion_jobs WHERE id = ?",
      [jobId],
    );
    if (after && after.stage === before?.stage && after.state === before?.state) break;
  }
  return seen;
}

async function queueJob(input: { candidateId?: string | null; url?: string } = {}): Promise<string> {
  const { createJob } = await import("../../lib/acquisition/queue");
  return await createJob({
    candidateId: input.candidateId ?? null,
    payload: {
      subjectId: "s-ds",
      subjectName: "Data Structures",
      subjectCode: "BCS301",
      semester: 3,
      universitySlug: "aktu",
      programmeSlug: "btech",
      branchSlug: null,
      curriculumId: null,
      kind: "notes",
      categorySlug: "digital-notes",
      confidence: 1,
      sourceUrl: input.url ?? SOURCE_URL,
      importMode: "crawl",
    },
    stage: "selected",
    state: "queued",
  });
}

/* ------------------------------------------------------------------- tests */

test("the pipeline runs end to end with verification and dedupe enabled", async () => {
  await installMocks();
  await enable({ verification_enabled: "1", dedupe_enabled: "1", learning_enabled: "1" });

  const { createRun, addCandidate } = await import("../../lib/acquisition/queue");
  const runId = await createRun({ mode: "gap", scope: { universitySlug: "aktu" }, userId: null });
  const candidateId = await addCandidate({
    runId,
    url: SOURCE_URL,
    domain: "127.0.0.1",
    title: "BCS301 notes",
    score: 0.9,
    templateId: "subject_branch_notes",
    provenance: "live",
  });
  assert.ok(candidateId);

  await run(
    `INSERT INTO query_template_stats (id, template_id, university, kind, runs)
     VALUES ('qt-test', 'subject_branch_notes', 'aktu', 'notes', 1)`,
  );

  const jobId = await queueJob({ candidateId });
  await run("UPDATE discovered_candidates SET job_id = ? WHERE id = ?", [jobId, candidateId]);

  const stages = await drive(jobId);
  assert.ok(stages.includes("downloading"), `expected downloading, saw ${stages.join(",")}`);
  assert.ok(stages.includes("verifying"), `expected verifying, saw ${stages.join(",")}`);

  const job = await one<{ stage: string; state: string; payload: string }>(
    "SELECT stage, state, payload FROM ingestion_jobs WHERE id = ?",
    [jobId],
  );
  assert.equal(job?.stage, "awaiting_approval");
  // A scan has no text layer, so it waits for a human: review, never publish.
  assert.ok(["awaiting_approval", "needs_review"].includes(String(job?.state)), `state: ${job?.state}`);

  const payload = JSON.parse(String(job?.payload)) as Record<string, unknown>;
  const verification = payload.verification as { decision?: string; trust?: number; pdfClass?: string } | undefined;
  assert.ok(verification, "payload.verification must be written");
  assert.equal(verification?.pdfClass, "scanned");
  assert.equal(typeof verification?.trust, "number");

  const stored = await one<{ decision: string; trust: number; pdf_class: string }>(
    "SELECT decision, trust, pdf_class FROM candidate_verifications WHERE job_id = ?",
    [jobId],
  );
  assert.ok(stored, "candidate_verifications row must exist");
  assert.equal(stored?.pdf_class, "scanned");
  assert.notEqual(stored?.decision, "reject", "a scan is never rejected for having no text layer");

  // Approve, exactly the way the admin route does it, then finish publication.
  const { approveJob } = await import("../../lib/acquisition/pipeline");
  const { recordFeedback, runLearningPass } = await import("../../lib/acquisition/learning");
  // `approved_by` is a foreign key to users(id); use the bootstrap administrator.
  const admin = await one<{ id: string }>("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  assert.ok(admin?.id, "the bootstrap administrator must exist");
  await approveJob(jobId, String(admin!.id));
  await recordFeedback({ jobId, decision: "approve", reviewer: String(admin!.id) });
  await drive(jobId);

  const completed = await one<{ stage: string; state: string; published_resource_id: string | null }>(
    "SELECT stage, state, published_resource_id FROM ingestion_jobs WHERE id = ?",
    [jobId],
  );
  assert.equal(completed?.state, "completed");
  assert.ok(completed?.published_resource_id, "publishing must create a resource");

  // Nothing published itself: the job only moved after the explicit approval.
  const feedback = await all<{ decision: string; reason_code: string | null }>(
    "SELECT decision, reason_code FROM review_feedback WHERE job_id = ?",
    [jobId],
  );
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].decision, "approve");

  const learning = await runLearningPass();
  assert.ok(learning.labels >= 1);
  const template = await one<{ candidates: number; accepted: number }>(
    "SELECT candidates, accepted FROM query_template_stats WHERE template_id = 'subject_branch_notes'",
  );
  assert.equal(Number(template?.candidates), 1);
  assert.equal(Number(template?.accepted), 1);
});

test("a second copy of the same file is rejected as DUPLICATE_OF_BETTER", async () => {
  const jobId = await queueJob();
  const stages = await drive(jobId);
  assert.ok(stages.includes("verifying"));

  const job = await one<{ stage: string; state: string; payload: string }>(
    "SELECT stage, state, payload FROM ingestion_jobs WHERE id = ?",
    [jobId],
  );
  assert.equal(job?.state, "rejected");
  const payload = JSON.parse(String(job?.payload)) as Record<string, unknown>;
  const verification = payload.verification as { decision?: string; vetoes?: string[] } | undefined;
  assert.equal(verification?.decision, "reject");
  assert.ok(verification?.vetoes?.includes("DUPLICATE_OF_BETTER"), `vetoes: ${verification?.vetoes?.join(",")}`);

  const stored = await one<{ decision: string }>(
    "SELECT decision FROM candidate_verifications WHERE job_id = ?",
    [jobId],
  );
  assert.equal(stored?.decision, "reject");

  // The rejection stays auditable: the staged file still exists.
  const stagedKey = String(payload.stagedKey ?? "");
  assert.ok(stagedKey, "a rejected job keeps its staged key");
  assert.equal(files.has(stagedKey), true, "the rejected file is kept for audit");

  // A reviewer rejection also writes a label with its reason code.
  await run("UPDATE ingestion_jobs SET state = 'needs_review' WHERE id = ?", [jobId]);
  const { recordFeedback } = await import("../../lib/acquisition/learning");
  const admin = await one<{ id: string }>("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  await recordFeedback({ jobId, decision: "reject", reasonCode: "DUPLICATE", reviewer: String(admin?.id ?? null) });
  // Keep the job in its rejection state; the label was the only side effect.
  await run("UPDATE ingestion_jobs SET state = 'rejected' WHERE id = ?", [jobId]);
  const labels = await all<{ decision: string; reason_code: string | null }>(
    "SELECT decision, reason_code FROM review_feedback WHERE job_id = ?",
    [jobId],
  );
  assert.deepEqual(
    labels.map((row) => [row.decision, row.reason_code]),
    [["reject", "DUPLICATE"]],
  );
});

test("retention deletes only rejected files older than the retention window", async () => {
  const { pruneRejectedFiles } = await import("../../lib/acquisition/retention");

  const old = await one<{ id: string; payload: string }>(
    "SELECT id, payload FROM ingestion_jobs WHERE state = 'rejected' ORDER BY created_at ASC LIMIT 1",
  );
  assert.ok(old);
  const oldKey = String((JSON.parse(String(old.payload)) as Record<string, unknown>).stagedKey ?? "");
  await run("UPDATE ingestion_jobs SET updated_at = datetime('now', '-30 days') WHERE id = ?", [old.id]);

  // A fresh rejection must survive.
  const freshId = await queueJob();
  await drive(freshId);
  const fresh = await one<{ state: string; payload: string }>(
    "SELECT state, payload FROM ingestion_jobs WHERE id = ?",
    [freshId],
  );
  const freshKey = String((JSON.parse(String(fresh?.payload)) as Record<string, unknown>).stagedKey ?? "");
  assert.equal(fresh?.state, "rejected");
  assert.ok(files.has(freshKey));

  const result = await pruneRejectedFiles({ retentionDays: 14 });
  assert.ok(result.deleted >= 1, `expected at least one deletion, got ${JSON.stringify(result)}`);
  assert.equal(files.has(oldKey), false, "the expired rejected file is deleted");
  assert.equal(files.has(freshKey), true, "the recent rejected file is kept");
  assert.ok(deleted.includes(oldKey));

  // The audit trail (job, event, verification report) survives; only bytes go.
  const stillThere = await one<{ id: string }>("SELECT id FROM ingestion_jobs WHERE id = ?", [old.id]);
  assert.ok(stillThere);
  const pruned = JSON.parse(String((await one<{ payload: string }>("SELECT payload FROM ingestion_jobs WHERE id = ?", [old.id]))?.payload ?? "{}"));
  assert.ok(pruned.stagingPrunedAt, "the prune timestamp is recorded on the job");
  assert.equal(pruned.stagedKey, undefined);
});

test("the planner skips targets that are still in cooldown", async () => {
  const { planTargets } = await import("../../lib/acquisition/planner");
  await run(
    `INSERT INTO coverage_targets (id, university, subject_id, kind, target_count, have_count, attempts, last_attempt_at, next_attempt_at)
     VALUES ('ct-ds', 'aktu', 's-ds', 'syllabus', 1, 0, 3, datetime('now'), datetime('now', '+7 days'))`,
  );
  await run(
    `INSERT INTO coverage_targets (id, university, subject_id, kind, target_count, have_count, attempts, last_attempt_at, next_attempt_at)
     VALUES ('ct-coa', 'aktu', 's-coa', 'syllabus', 1, 0, 1, datetime('now', '-10 days'), NULL)`,
  );

  const plan = await planTargets("aktu", 10, "syllabus");
  const ids = plan.map((target) => target.subjectId);
  assert.equal(ids.includes("s-ds"), false, "a target inside its cooldown must not be planned");
  assert.equal(ids.includes("s-coa"), true, "a target out of cooldown must be planned");
});

test("the metrics query reports review labels and never auto-publishes", async () => {
  const { acquisitionMetrics } = await import("../../lib/acquisition/metrics");
  const metrics = await acquisitionMetrics();

  assert.equal(metrics.autoPublished, 0);
  assert.ok(metrics.review.labels >= 2, `expected at least 2 labels, got ${metrics.review.labels}`);
  assert.equal(metrics.review.precisionByTrustBand.length, 4);
  const publishedBand = metrics.review.precisionByTrustBand.find((band) => band.band === "80-100");
  assert.ok(metrics.cost.acceptedDocuments >= 1);
  assert.equal(metrics.templates.length >= 1, true);
  assert.equal(metrics.templates[0].accepted, 1);
  // A trust band that was never reviewed has no precision, not a made-up 0.
  assert.equal(typeof publishedBand?.reviewed, "number");
});
