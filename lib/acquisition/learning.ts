/**
 * Learning loop (Crawler v2, Phase 4).
 *
 * Reviewer decisions land in `review_feedback`. A nightly pass folds them into
 * `domain_stats` and `query_template_stats` and produces a precision-by-trust-band
 * report. It never trains a model inside the worker; after 200 labels the rows
 * are exported for offline training.
 */
import { all, run } from "../db";

export type PrecisionBand = { band: string; reviewed: number; accepted: number; precision: number };

export const TRUST_BANDS: { label: string; min: number; max: number }[] = [
  { label: "0-54", min: 0, max: 54 },
  { label: "55-69", min: 55, max: 69 },
  { label: "70-79", min: 70, max: 79 },
  { label: "80-100", min: 80, max: 100 },
];

/** Pure aggregation, so it can be tested without a database. */
export function precisionByBand(rows: { trust: number | null; accepted: boolean }[]): PrecisionBand[] {
  return TRUST_BANDS.map((band) => {
    const inBand = rows.filter((row) => row.trust !== null && row.trust >= band.min && row.trust <= band.max);
    const accepted = inBand.filter((row) => row.accepted).length;
    return {
      band: band.label,
      reviewed: inBand.length,
      accepted,
      precision: inBand.length ? Math.round((accepted / inBand.length) * 1000) / 1000 : 0,
    };
  });
}

export async function recordFeedback(input: {
  jobId: string;
  decision: "approve" | "reject";
  reasonCode?: string | null;
  reviewer: string | null;
}): Promise<void> {
  await run(
    `INSERT INTO review_feedback (id, job_id, decision, reason_code, reviewer)
     VALUES (?, ?, ?, ?, ?)`,
    [`rf-${input.jobId}-${Date.now()}`, input.jobId, input.decision, input.reasonCode ?? null, input.reviewer],
  ).catch(() => undefined);
}

/** Nightly aggregation. Safe to call repeatedly. */
export async function runLearningPass(): Promise<{
  domains: number;
  templates: number;
  bands: PrecisionBand[];
  labels: number;
}> {
  const decisions = await all<{ job_id: string; decision: string }>(
    "SELECT job_id, decision FROM review_feedback ORDER BY created_at DESC LIMIT 5000",
  );

  // Domain outcomes: join the decision to the candidate's domain.
  const domainRows = await all<{ domain: string | null; decision: string }>(
    `SELECT dc.domain AS domain, rf.decision AS decision
       FROM review_feedback rf
       LEFT JOIN ingestion_jobs j ON j.id = rf.job_id
       LEFT JOIN discovered_candidates dc ON dc.id = j.candidate_id`,
  );
  const byDomain = new Map<string, { accepted: number; rejected: number }>();
  for (const row of domainRows) {
    if (!row.domain) continue;
    const bucket = byDomain.get(row.domain) ?? { accepted: 0, rejected: 0 };
    if (row.decision === "approve") bucket.accepted += 1;
    else bucket.rejected += 1;
    byDomain.set(row.domain, bucket);
  }
  for (const [domain, bucket] of byDomain) {
    await run(
      `INSERT INTO domain_stats (domain, accepted, rejected, discovered)
       VALUES (?, ?, ?, 0)
       ON CONFLICT(domain) DO UPDATE SET accepted = ?, rejected = ?`,
      [domain, bucket.accepted, bucket.rejected, bucket.accepted, bucket.rejected],
    ).catch(() => undefined);
  }

  // Template outcomes: every candidate carries the template that found it, and
  // every approval is a review_feedback row, so both counts are measured.
  const templates = await all<{ template_id: string; candidates: number; accepted: number }>(
    `SELECT qt.template_id,
            (SELECT COUNT(*) FROM discovered_candidates dc
              WHERE dc.template_id = qt.template_id) AS candidates,
            (SELECT COUNT(DISTINCT dc.id) FROM discovered_candidates dc
               JOIN review_feedback rf ON rf.job_id = dc.job_id
              WHERE dc.template_id = qt.template_id AND rf.decision = 'approve') AS accepted
       FROM query_template_stats qt`,
  ).catch(() => []);
  for (const template of templates) {
    await run(
      `UPDATE query_template_stats SET candidates = ?, accepted = ?, updated_at = datetime('now')
        WHERE template_id = ?`,
      [Number(template.candidates ?? 0), Number(template.accepted ?? 0), template.template_id],
    ).catch(() => undefined);
  }

  const bandRows = await all<{ trust: number | null; decision: string }>(
    `SELECT cv.trust AS trust, rf.decision AS decision
       FROM review_feedback rf
       LEFT JOIN candidate_verifications cv ON cv.job_id = rf.job_id`,
  ).catch(() => []);
  const bands = precisionByBand(bandRows.map((row) => ({ trust: row.trust, accepted: row.decision === "approve" })));

  return { domains: byDomain.size, templates: templates.length, bands, labels: decisions.length };
}

/** Rows for offline training; never called from a request handler. */
export async function exportTrainingRows(limit = 5000) {
  return await all<{ job_id: string; decision: string; reason_code: string | null; trust: number | null; report_json: string | null }>(
    `SELECT rf.job_id, rf.decision, rf.reason_code, cv.trust, cv.report_json
       FROM review_feedback rf LEFT JOIN candidate_verifications cv ON cv.job_id = rf.job_id
      ORDER BY rf.created_at DESC LIMIT ?`,
    [limit],
  );
}
