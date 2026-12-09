/**
 * Persistence for verification reports. Kept out of `index.ts` so the verifier
 * itself stays pure and testable without a database.
 */
import { randomUUID } from "node:crypto";

import { one, run } from "../../db";
import type { VerificationReport } from "./index";

export async function saveVerification(
  jobId: string,
  sha256: string,
  report: VerificationReport,
): Promise<string> {
  const id = randomUUID();
  await run(
    `INSERT INTO candidate_verifications (id, job_id, sha256, pdf_class, trust, decision, vetoes_json, report_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      jobId,
      sha256,
      report.pdfClass,
      report.trust,
      report.decision,
      JSON.stringify(report.vetoes),
      JSON.stringify(report),
    ],
  );
  return id;
}

export type StoredVerification = {
  id: string;
  job_id: string;
  sha256: string;
  pdf_class: string;
  trust: number;
  decision: string;
  vetoes_json: string | null;
  report_json: string;
  created_at: string;
};

export async function latestVerification(jobId: string): Promise<StoredVerification | undefined> {
  return await one<StoredVerification>(
    "SELECT * FROM candidate_verifications WHERE job_id = ? ORDER BY created_at DESC LIMIT 1",
    [jobId],
  );
}
