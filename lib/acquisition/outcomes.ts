import { run } from "../db";
import { getJobRecord, recordEvent } from "./queue";
import type { JobState } from "./types";

/**
 * Acquisition outcomes.
 *
 * `ingestion_jobs.state` is a coarse queue state constrained by a CHECK in the
 * original schema. It cannot express *why* a document stopped, so a second,
 * additive vocabulary records the real result of an acquisition attempt. The
 * two are deliberately distinct: "needs_authorization" and "invalid_document"
 * both park a job in a reviewable state, but they are not the same problem and
 * must never be treated interchangeably.
 */

export const OUTCOMES = [
  "verified",
  "awaiting_review",
  "quarantined",
  "needs_authorization",
  "needs_manual_import",
  "duplicate",
  "failed_download",
  "invalid_document",
  "rejected",
] as const;

export type Outcome = (typeof OUTCOMES)[number];

export const OUTCOME_LABELS: Record<Outcome, string> = {
  verified: "Verified — awaiting approval",
  awaiting_review: "Awaiting human review",
  quarantined: "Quarantined",
  needs_authorization: "Needs authorization",
  needs_manual_import: "Needs manual import",
  duplicate: "Duplicate",
  failed_download: "Download failed",
  invalid_document: "Invalid document",
  rejected: "Rejected",
};

export const OUTCOME_STATES: Record<Outcome, JobState> = {
  verified: "awaiting_approval",
  awaiting_review: "needs_review",
  quarantined: "needs_review",
  needs_authorization: "needs_review",
  needs_manual_import: "needs_review",
  duplicate: "skipped",
  failed_download: "failed",
  invalid_document: "failed",
  rejected: "rejected",
};

/** Outcomes that a human can still rescue, and how. */
export const OUTCOME_RECOVERY: Record<Outcome, string[]> = {
  verified: ["Review the metadata, then approve and publish."],
  awaiting_review: [
    "Confirm the subject, semester and document type.",
    "Upload a corrected file or replace the source URL.",
    "Approve only when the metadata matches the document.",
  ],
  quarantined: [
    "Inspect the flagged content before it can be served.",
    "Replace the file with a clean copy if the content is not acceptable.",
    "Reject the document if it cannot be made safe.",
  ],
  needs_authorization: [
    "Configure GOOGLE_DRIVE_API_KEY (or an OAuth refresh token) for Drive links.",
    "Open the source while signed in and use its official download button, then upload the file manually.",
    "The pipeline never bypasses logins, paywalls, quotas or permissions.",
  ],
  needs_manual_import: [
    "Download the document in your browser and upload the file directly.",
    "Attribution and the original source URL are kept with the upload.",
    "Manual uploads are not blocked by robots.txt, which only constrains automated crawling.",
  ],
  duplicate: ["An identical file is already stored; reuse the existing asset or replace it deliberately."],
  failed_download: [
    "Retry — transient network and server failures are retried automatically.",
    "Check the source URL in a browser.",
    "Upload the file manually if the source is no longer reachable.",
  ],
  invalid_document: [
    "Check whether the URL returns a web page rather than a PDF.",
    "Upload a genuine PDF manually.",
    "Try a different copy from the same publisher.",
  ],
  rejected: ["Re-queue the job if the rejection was a mistake, or import a different document."],
};

export function isOutcome(value: string): value is Outcome {
  return (OUTCOMES as readonly string[]).includes(value);
}

export type OutcomeDetail = {
  reason?: string;
  error?: string;
  encrypted?: boolean;
  repaired?: boolean;
  scanned?: boolean;
  confidence?: number;
  source?: string;
  recovery: string[];
  [key: string]: unknown;
};

/**
 * Applies an outcome together with its queue state, detail record and timeline
 * entry. Every terminal or hold decision goes through here so the four cannot
 * drift apart.
 */
export async function applyOutcome(
  jobId: string,
  outcome: Outcome,
  message: string,
  options: {
    reason?: string;
    detail?: Record<string, unknown>;
    retryable?: boolean;
    level?: "info" | "warn" | "error";
  } = {},
): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) return;
  const detail: OutcomeDetail = {
    ...(options.detail ?? {}),
    ...(options.reason ? { reason: options.reason } : {}),
    recovery: OUTCOME_RECOVERY[outcome],
  };
  const retryable = options.retryable ?? outcome === "failed_download";
  const state = OUTCOME_STATES[outcome];
  await run(
    `UPDATE ingestion_jobs
        SET outcome = ?, outcome_detail = ?, retryable = ?, state = ?,
            lease_owner = NULL, lease_expires_at = NULL, updated_at = datetime('now')
      WHERE id = ?`,
    [outcome, JSON.stringify(detail).slice(0, 4000), retryable ? 1 : 0, state, jobId],
  );
  await recordEvent(jobId, job.stage, state, message.slice(0, 2000), options.level ?? "info", detail);
}

/** Maps a fetch failure reason onto an outcome without conflating the causes. */
export function outcomeForFetchFailure(reason: string): Outcome {
  switch (reason) {
    case "robots_disallowed":
      return "needs_manual_import";
    case "auth_required":
    case "not_authorized":
    case "drive_not_configured":
      return "needs_authorization";
    case "not_pdf":
    case "html_page":
    case "invalid_document":
      return "invalid_document";
    case "too_large":
    case "bad_scheme":
    case "private_address":
    case "credentials_in_url":
    case "invalid_url":
    case "dns_failure":
      return "invalid_document";
    default:
      // http_5xx, http_429, timeouts, redirect churn: worth another attempt.
      return "failed_download";
  }
}

export function isRetryableFetchFailure(reason: string): boolean {
  const outcome = outcomeForFetchFailure(reason);
  if (outcome === "failed_download") return true;
  // A missing Drive file or an expired session can become available again once
  // an administrator fixes access; a malformed PDF cannot.
  return false;
}

/** Human-readable summary for lists and the job detail page. */
export function describeRecovery(outcome: string): string[] {
  return isOutcome(outcome) ? OUTCOME_RECOVERY[outcome] : [];
}
