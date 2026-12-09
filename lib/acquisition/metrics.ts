/**
 * Acquisition metrics (Crawler v2, Phase 4).
 *
 * Read-only aggregation behind `GET /api/admin/acquisition/metrics`. Kept out of
 * the route handler so it can be exercised against a test database without an
 * admin session. It never publishes, never fetches and never writes.
 */
import { all, one } from "../db";
import { precisionByBand, type PrecisionBand } from "./learning";

export type AcquisitionMetrics = {
  candidates: Record<string, number>;
  review: { labels: number; precisionByTrustBand: PrecisionBand[]; queued: number };
  cost: {
    ocrPages: number;
    visionCalls: number;
    acceptedDocuments: number;
    publishedDocuments: number;
    ocrPagesPerAccepted: number | null;
    visionCallsPerAccepted: number | null;
  };
  domains: { domain: string; accepted: number; rejected: number; discovered: number }[];
  templates: {
    template_id: string;
    university: string;
    kind: string;
    runs: number;
    candidates: number;
    accepted: number;
  }[];
  /** Always 0: nothing in this subsystem publishes without a human. */
  autoPublished: number;
};

export async function acquisitionMetrics(): Promise<AcquisitionMetrics> {
  const candidates = await all<{ status: string; count: number }>(
    "SELECT status, COUNT(*) AS count FROM discovered_candidates GROUP BY status",
  );
  const bandRows = await all<{ trust: number | null; decision: string }>(
    `SELECT cv.trust AS trust, rf.decision AS decision
       FROM review_feedback rf LEFT JOIN candidate_verifications cv ON cv.job_id = rf.job_id`,
  );
  const bands = precisionByBand(bandRows.map((row) => ({ trust: row.trust, accepted: row.decision === "approve" })));
  const usage = await all<{ kind: string; units: number }>(
    "SELECT kind, SUM(units) AS units FROM verify_usage GROUP BY kind",
  );
  const accepted = Number(
    (await one<{ count: number }>(
      "SELECT COUNT(*) AS count FROM ingestion_jobs WHERE state = 'completed' AND published_resource_id IS NOT NULL",
    ))?.count ?? 0,
  );
  const domains = await all<{ domain: string; accepted: number; rejected: number; discovered: number }>(
    "SELECT domain, accepted, rejected, discovered FROM domain_stats ORDER BY accepted DESC, discovered DESC LIMIT 50",
  );
  const templates = await all<AcquisitionMetrics["templates"][number]>(
    "SELECT template_id, university, kind, runs, candidates, accepted FROM query_template_stats ORDER BY runs DESC LIMIT 50",
  );
  const published = Number(
    (await one<{ count: number }>("SELECT COUNT(*) AS count FROM ingestion_jobs WHERE published_resource_id IS NOT NULL"))
      ?.count ?? 0,
  );

  const ocrPages = Number(usage.find((row) => row.kind === "ocr")?.units ?? 0);
  const visionCalls = Number(usage.find((row) => row.kind === "vision")?.units ?? 0);

  return {
    candidates: Object.fromEntries(candidates.map((row) => [row.status, Number(row.count)])),
    review: {
      labels: bandRows.length,
      precisionByTrustBand: bands,
      queued: candidates.reduce((sum, row) => sum + Number(row.count), 0),
    },
    cost: {
      ocrPages,
      visionCalls,
      acceptedDocuments: accepted,
      publishedDocuments: published,
      ocrPagesPerAccepted: accepted ? Math.round((ocrPages / accepted) * 100) / 100 : null,
      visionCallsPerAccepted: accepted ? Math.round((visionCalls / accepted) * 100) / 100 : null,
    },
    domains,
    templates,
    autoPublished: 0,
  };
}
