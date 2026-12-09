/**
 * The trust score and the three-way decision.
 *
 * `trust` is a weighted average of six components, each 0..1, scaled to 0..100.
 * Hard vetoes reject regardless of the score.
 */
import { VERIFY_CONFIG } from "./config";

export type TrustComponents = {
  source: number;
  subject: number;
  authenticity: number;
  completeness: number;
  scan: number;
  uniqueness: number;
};

export type Decision = "reject" | "full_review" | "quick_review";

export function computeTrust(components: TrustComponents): number {
  const weights = VERIFY_CONFIG.trust.weights;
  const total =
    components.source * weights.source +
    components.subject * weights.subject +
    components.authenticity * weights.authenticity +
    components.completeness * weights.completeness +
    components.scan * weights.scan +
    components.uniqueness * weights.uniqueness;
  return Math.max(0, Math.min(100, Math.round(total * 100)));
}

export type TrustThresholds = { quickReviewMin: number; fullReviewMin: number };

export function decide(input: {
  trust: number;
  vetoes: string[];
  scanned: boolean;
  thresholds?: TrustThresholds;
}): { decision: Decision; reasons: string[] } {
  const thresholds = input.thresholds ?? {
    quickReviewMin: VERIFY_CONFIG.trust.quickReviewMin,
    fullReviewMin: VERIFY_CONFIG.trust.fullReviewMin,
  };
  const reasons: string[] = [];
  if (input.vetoes.length) {
    return { decision: "reject", reasons: [...input.vetoes] };
  }

  // A scan is never "quick": nobody has read its text yet.
  const trust = input.scanned
    ? Math.min(input.trust, VERIFY_CONFIG.subjectMatch.scannedTrustCap)
    : input.trust;

  if (trust >= thresholds.quickReviewMin && !input.scanned) {
    reasons.push(`Trust ${trust}/100 clears the quick-review floor of ${thresholds.quickReviewMin}.`);
    return { decision: "quick_review", reasons };
  }
  if (trust >= thresholds.fullReviewMin) {
    reasons.push(
      input.scanned
        ? `Trust ${trust}/100 (capped for a scan without a text layer); a human must review it.`
        : `Trust ${trust}/100 is in the full-review band (${thresholds.fullReviewMin}-${thresholds.quickReviewMin - 1}).`,
    );
    return { decision: "full_review", reasons };
  }
  reasons.push(`Trust ${trust}/100 is below the review floor of ${thresholds.fullReviewMin}.`);
  return { decision: "reject", reasons };
}
