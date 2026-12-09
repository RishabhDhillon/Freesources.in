/**
 * Triage (Crawler v2, Phase 3).
 *
 * Before a download is spent, a HEAD request reports size, type and status. A
 * heuristic score from the URL, anchor text, parent title, size and domain yield
 * decides whether the download is worth it.
 *
 * Every candidate stores its features, so Phase 4 can train a model on real
 * decisions instead of guesses.
 */
import { probeUrl, type UrlProbe } from "./safety";
import type { UniversityProfile } from "./universities/types";

export type TriageFeatures = {
  pdfLike: boolean;
  urlTokens: number;
  anchorChars: number;
  parentTitleChars: number;
  contentLength: number | null;
  contentType: string | null;
  httpStatus: number | null;
  domainYield: number;
  reachable: boolean;
};

export type TriageResult = {
  score: number;
  action: "download" | "skip";
  features: TriageFeatures;
  reason: string | null;
};

const MAX_SANE_BYTES = 40 * 1024 * 1024;
const MIN_SANE_BYTES = 8 * 1024;

export function triageScore(features: TriageFeatures): number {
  let score = 0.1;
  if (features.pdfLike) score += 0.3;
  score += Math.min(features.urlTokens, 6) * 0.03;
  score += Math.min(features.anchorChars, 80) * 0.002;
  score += Math.min(features.parentTitleChars, 80) * 0.001;
  score += Math.min(Math.max(features.domainYield, 0), 1) * 0.2;
  if (features.contentLength) {
    if (features.contentLength < MIN_SANE_BYTES) score -= 0.35;
    else if (features.contentLength > MAX_SANE_BYTES) score -= 0.5;
    else score += 0.1;
  }
  if (!features.reachable) score -= 0.3;
  if (features.httpStatus && features.httpStatus >= 400) score -= 0.4;
  return Math.round(Math.max(0, Math.min(1, score)) * 100) / 100;
}

function urlTokens(url: string, profile?: UniversityProfile | null): number {
  const words = decodeURIComponent(url).toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const hints = new Set((profile?.filenameHints ?? []).map((hint) => hint.toLowerCase()));
  let hits = 0;
  for (const word of words) if (hints.has(word) || /pdf|note|paper|syllab|sem|unit|lab|bank|solution/.test(word)) hits += 1;
  return hits;
}

export async function triageUrl(
  url: string,
  options: { anchorText?: string | null; parentTitle?: string | null; domainYield?: number; profile?: UniversityProfile | null } = {},
): Promise<TriageResult> {
  let probe: UrlProbe | null = null;
  try {
    probe = await probeUrl(url, { robotsPolicy: "crawler" });
  } catch {
    probe = null;
  }

  const features: TriageFeatures = {
    pdfLike: /\.pdf(\?|#|$)/i.test(url),
    urlTokens: urlTokens(url, options.profile),
    anchorChars: (options.anchorText ?? "").length,
    parentTitleChars: (options.parentTitle ?? "").length,
    contentLength: probe?.sizeBytes ?? null,
    contentType: probe?.contentType ?? null,
    httpStatus: probe?.httpStatus ?? null,
    domainYield: options.domainYield ?? 0.3,
    reachable: probe?.reachable ?? false,
  };
  const score = triageScore(features);
  return {
    score,
    action: score >= 0.35 ? "download" : "skip",
    features,
    reason: probe?.reason ?? null,
  };
}
