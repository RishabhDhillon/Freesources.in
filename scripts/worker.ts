/**
 * FreeResources acquisition worker.
 *
 * Runs the durable ingestion queue and the discovery scheduler in a long-lived
 * process, outside Next.js request handlers. Safe to stop at any time: jobs are
 * leased from SQLite, so unfinished work is re-leased when the worker restarts.
 *
 *   npm run worker            # continuous
 *   npm run worker -- --once  # drain the queue, then exit (CI / acceptance tests)
 */
import os from "node:os";
import { randomUUID } from "node:crypto";

import { loadEnv } from "../lib/acquisition/env";

// Must run before any module reads process.env (storage, AI, search).
loadEnv();

import { all, one, run } from "../lib/db";
import { executeDiscoveryRun } from "../lib/acquisition/discovery";
import { leaseNextJob, parsePayload, recordEvent, setJobState, setRunStatus } from "../lib/acquisition/queue";
import { processJob } from "../lib/acquisition/pipeline";
import { getSettings, setSetting } from "../lib/acquisition/store";
import { pruneRejectedFiles } from "../lib/acquisition/retention";
import { runLearningPass } from "../lib/acquisition/learning";

const WORKER_ID = `${os.hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
const POLL_MS = Number(process.env.WORKER_POLL_MS || 2000);
const ONCE = process.argv.includes("--once");
const MAX_ITERATIONS = ONCE ? 400 : Number.POSITIVE_INFINITY;

let stopping = false;

function log(message: string, detail?: unknown): void {
  const stamp = new Date().toISOString();
  console.log(`[${stamp}] [${WORKER_ID}] ${message}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
}

async function runDiscoveryQueue(): Promise<boolean> {
  const pending = await one<{ id: string; triggered_by: string | null; mode: string; scope: string | null }>(
    "SELECT id, triggered_by, mode, scope FROM discovery_runs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1",
  );
  if (!pending) return false;

  // Scheduled discovery is opt-in. Park already-queued scheduled runs while
  // leaving administrator-created one-off runs available for deliberate use.
  let scheduledReason = "";
  try { scheduledReason = String((JSON.parse(pending.scope ?? "{}") as { reason?: string }).reason ?? ""); } catch { /* malformed scope */ }
  const isScheduled = pending.mode === "scheduled" || scheduledReason === "daily" || scheduledReason === "weekly-source-recheck";
  if (isScheduled && (await getSettings()).automatic_discovery_enabled !== "1") {
    await setRunStatus(pending.id, "paused");
    log("scheduled discovery parked; automatic_discovery_enabled is off", { runId: pending.id });
    return true;
  }

  await setRunStatus(pending.id, "running");
  log("discovery run started", { runId: pending.id });
  try {
    await executeDiscoveryRun(pending.id, pending.triggered_by);
    log("discovery run finished", { runId: pending.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Discovery failed.";
    await setRunStatus(pending.id, "failed", { error: message });
    log("discovery run failed", { runId: pending.id, error: message });
  }
  return true;
}

async function processOneJob(): Promise<boolean> {
  const job = await leaseNextJob(WORKER_ID, 300);
  if (!job) return false;

  // When automatic source discovery is paused, do not continue ingesting
  // previously discovered candidates. Explicit admin-supplied URLs/uploads
  // remain eligible for manual processing.
  if (job.candidate_id) {
    const settings = await getSettings();
    const payload = parsePayload(job);
    const origin = String(payload.sourceProvider ?? "");
    const importMode = String(payload.importMode ?? "");
    const manual = origin === "manual" || origin === "manual-selection" ||
      importMode === "manual_url" || importMode === "manual_upload";
    if (settings.automatic_discovery_enabled !== "1" && !manual) {
      await setJobState(job.id, "paused", "Paused because unattended source discovery is disabled. Resume explicitly when ready.");
      log("candidate ingestion parked; automatic discovery is disabled", { jobId: job.id });
      return true;
    }
  }

  log("job leased", { jobId: job.id, stage: job.stage, attempt: job.attempt });
  const started = Date.now();
  await processJob(job.id);
  const after = await one<{ stage: string; state: string }>("SELECT stage, state FROM ingestion_jobs WHERE id = ?", [job.id]);
  log("job processed", { jobId: job.id, stage: after?.stage, state: after?.state, ms: Date.now() - started });
  return true;
}

/* ---------------------------------------------------------------- scheduler */

async function dueForDaily(): Promise<boolean> {
  const settings = await getSettings();
  const last = settings.last_daily_run_at;
  if (!last) return true;
  const intervalMinutes = Math.max(5, Number(settings.discovery_interval_minutes) || 1440);
  return Date.now() - new Date(last).getTime() >= intervalMinutes * 60_000;
}

async function dueForWeekly(): Promise<boolean> {
  const settings = await getSettings();
  if (!settings.last_weekly_run_at) return true;
  const hours = Math.max(1, Number(settings.source_recheck_hours) || 168);
  return Date.now() - new Date(settings.last_weekly_run_at).getTime() >= hours * 3_600_000;
}

async function retentionTick(settings: Record<string, string>): Promise<void> {
  const last = settings.last_retention_run_at;
  if (last && Date.now() - new Date(last).getTime() < 24 * 3_600_000) return;
  const days = Math.max(1, Number(settings.rejected_file_retention_days) || 14);
  const result = await pruneRejectedFiles({ retentionDays: days });
  await setSetting("last_retention_run_at", new Date().toISOString());
  if (result.deleted || result.failed) log("rejected files pruned", result);

  // Phase 4 learning pass: aggregation only, never model training.
  if ((settings.learning_enabled ?? "0") === "1") {
    const learning = await runLearningPass();
    log("learning pass finished", { domains: learning.domains, templates: learning.templates, labels: learning.labels });
  }
}

/**
 * Retention runs on its own flag, so a deployment that keeps discovery off can
 * still delete expired rejected files. Never touches accepted documents.
 */
async function retentionTickIfDue(): Promise<void> {
  const settings = await getSettings();
  if ((settings.retention_enabled ?? "0") !== "1") return;
  await retentionTick(settings).catch((error) =>
    log("retention failed", { error: error instanceof Error ? error.message : String(error) }),
  );
}

async function schedulerTick(): Promise<void> {
  const settings = await getSettings();
  if (settings.automatic_discovery_enabled !== "1" || settings.scheduler_enabled !== "1") return;

  if (await dueForDaily()) {
    const runId = randomUUID();
    await run(
      `INSERT INTO discovery_runs (id, mode, scope, status, created_at) VALUES (?, 'scheduled', ?, 'queued', datetime('now'))`,
      [runId, JSON.stringify({ universitySlug: settings.default_university || "aktu", limit: 10, reason: "daily" })],
    );
    await setSetting("last_daily_run_at", new Date().toISOString());
    await recordEvent(runId, "discovering", "queued", "Daily coverage-gap discovery queued by the scheduler.");
    log("scheduled daily discovery", { runId });
  }

  if (await dueForWeekly()) {
    await run(
      `UPDATE discovery_sources SET last_checked_at=datetime('now'),
          next_check_at=datetime('now', '+' || CAST(? AS TEXT) || ' hours')
        WHERE enabled=1`,
      [settings.source_recheck_hours],
    );
    const runId = randomUUID();
    await run(
      `INSERT INTO discovery_runs (id, mode, scope, status, created_at) VALUES (?, 'source', ?, 'queued', datetime('now'))`,
      [runId, JSON.stringify({ universitySlug: settings.default_university || "aktu", limit: 15, reason: "weekly-source-recheck" })],
    );
    await setSetting("last_weekly_run_at", new Date().toISOString());
    log("scheduled weekly source recheck", { runId });
  }
}

/* --------------------------------------------------------------------- loop */

async function main(): Promise<void> {
  log("worker started", {
    once: ONCE,
    pollMs: POLL_MS,
    pendingJobs: (await all("SELECT id FROM ingestion_jobs WHERE state IN ('queued','retry_scheduled')")).length,
  });

  let iterations = 0;
  while (!stopping && iterations < MAX_ITERATIONS) {
    iterations += 1;
    let didWork = false;

    try {
      didWork = (await processOneJob()) || didWork;
      if (!didWork) didWork = await runDiscoveryQueue();
      await retentionTickIfDue();
      await schedulerTick();
    } catch (error) {
      log("worker loop error", { error: error instanceof Error ? error.message : String(error) });
    }

    if (ONCE && !didWork) break;
    if (!didWork) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  log("worker stopped");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) process.exit(0);
    stopping = true;
    log(`${signal} received; finishing the current job before exit`);
  });
}

main().catch((error) => {
  console.error("Worker crashed:", error);
  process.exit(1);
});
