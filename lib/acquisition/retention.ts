/**
 * Retention (Crawler v2, Phase 2).
 *
 * A rejected document keeps its staged file for audit, then the file is deleted
 * after `rejected_file_retention_days` (default 14). The job row, its events and
 * its verification report stay: only the bytes go.
 */
import { all, run } from "../db";
import { storage } from "./storage";

export type RetentionResult = { deleted: number; failed: number; skipped: number };

type RejectedJob = { id: string; payload: string | null; updated_at: string };

export async function pruneRejectedFiles(options: { retentionDays: number; now?: Date }): Promise<RetentionResult> {
  const days = Math.max(1, Math.floor(options.retentionDays));
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString();
  const jobs = await all<RejectedJob>(
    `SELECT id, payload, updated_at FROM ingestion_jobs
      WHERE state = 'rejected' AND updated_at <= ? ORDER BY updated_at ASC LIMIT 200`,
    [cutoff.replace("T", " ").slice(0, 19)],
  );

  const result: RetentionResult = { deleted: 0, failed: 0, skipped: 0 };
  for (const job of jobs) {
    let payload: Record<string, unknown> = {};
    try {
      payload = job.payload ? (JSON.parse(job.payload) as Record<string, unknown>) : {};
    } catch {
      payload = {};
    }
    const key = typeof payload.stagedKey === "string" ? payload.stagedKey : null;
    const alreadyPruned = payload.stagingPrunedAt !== undefined;
    if (!key || alreadyPruned) {
      result.skipped += 1;
      continue;
    }
    try {
      await storage().delete(key);
      delete payload.stagedKey;
      payload.stagingPrunedAt = now.toISOString();
      await run("UPDATE ingestion_jobs SET payload = ?, updated_at = datetime('now') WHERE id = ?", [
        JSON.stringify(payload),
        job.id,
      ]);
      result.deleted += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}
