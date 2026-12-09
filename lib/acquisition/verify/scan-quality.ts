/**
 * Scan quality (Crawler v2, Phase 4).
 *
 * The component prefers measured page metrics: Laplacian variance for blur, a
 * projection-profile estimate for skew, and the intrinsic image width for DPI.
 * `metricsFromRenderedPages()` turns rasteriser output into those metrics. When
 * nothing is rendered (flag off, no canvas module, or a failure) the code keeps
 * the Phase 1 page-statistics proxy and reports no measurement.
 */
import type { PageSample } from "./pdf-inspect";
import { VERIFY_CONFIG } from "./config";

export type ScanMetrics = {
  blurVariance?: number | null;
  skewDegrees?: number | null;
  dpiEstimate?: number | null;
  /** Page numbers read from the document, for gap detection. */
  pageNumbers?: number[];
  totalPages?: number;
};

export type ScanQuality = { score: number; flags: string[]; notes: string[] };

const NEUTRAL = VERIFY_CONFIG.neutralScan;

/** Variance of the Laplacian on an 8-bit greyscale image: low means blurry. */
export function laplacianVariance(gray: Uint8Array | number[], width: number, height: number): number {
  if (width < 3 || height < 3) return 0;
  const values: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const at = (dx: number, dy: number) => Number(gray[(y + dy) * width + (x + dx)]) || 0;
      const value = at(0, -1) + at(-1, 0) + at(1, 0) + at(0, 1) - 4 * at(0, 0);
      values.push(value);
    }
  }
  if (!values.length) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.round(variance * 100) / 100;
}

/** Effective DPI from an image pixel width and the page's point width. */
export function estimateDpi(pixelWidth: number | null, pageWidthPoints: number | null): number | null {
  if (!pixelWidth || pixelWidth < 1 || !pageWidthPoints) return null;
  return Math.max(1, Math.round(pixelWidth / (pageWidthPoints / 72)));
}

/**
 * Skew in degrees, from the angle whose horizontal ink projection is sharpest.
 *
 * Cheap by construction: the image is sampled down to at most 320 px wide, only
 * dark pixels vote, and the search covers -5°..5° in steps of 0.5°. A page with
 * too little ink returns null instead of a made-up angle.
 */
export function estimateSkewDegrees(
  gray: Uint8Array | number[],
  width: number,
  height: number,
  options: { maxDegrees?: number; inkThreshold?: number; maxScanWidth?: number } = {},
): number | null {
  if (width < 32 || height < 32) return null;
  const maxScanWidth = options.maxScanWidth ?? 320;
  const step = Math.max(1, Math.ceil(width / maxScanWidth));
  const ink = options.inkThreshold ?? 160;
  const points: { x: number; y: number }[] = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if ((Number(gray[y * width + x]) || 0) < ink) points.push({ x, y });
    }
  }
  // A signature or a single stamp is not enough evidence to measure skew.
  if (points.length < 40) return null;

  const maxDegrees = options.maxDegrees ?? 5;
  let bestAngle = 0;
  let bestScore = -1;
  for (let degrees = -maxDegrees; degrees <= maxDegrees; degrees += 0.5) {
    const radians = (degrees * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const rows = new Map<number, number>();
    for (const point of points) {
      const row = Math.round(point.y * cos - point.x * sin);
      rows.set(row, (rows.get(row) ?? 0) + 1);
    }
    // Sharp peaks mean rows line up with the text; the mean square rewards them.
    let score = 0;
    for (const count of rows.values()) score += count * count;
    score /= points.length;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = degrees;
    }
  }
  return Math.round(bestAngle * 10) / 10;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** A page as the rasteriser returns it; kept structural to avoid an import cycle. */
export type RenderedPageLike = {
  width: number;
  height: number;
  gray: Uint8Array;
  pageWidthPoints: number;
  imagePixelWidth: number | null;
};

/** Measured metrics from rendered pages. Empty pages contribute nothing. */
export function metricsFromRenderedPages(pages: RenderedPageLike[]): ScanMetrics {
  const usable = pages.filter((page) => page.gray.length === page.width * page.height && page.width >= 3);
  if (!usable.length) return {};
  const blurs = usable.map((page) => laplacianVariance(page.gray, page.width, page.height));
  const skews = usable
    .map((page) => estimateSkewDegrees(page.gray, page.width, page.height))
    .filter((value): value is number => value !== null);
  const dpis = usable
    .map((page) => estimateDpi(page.imagePixelWidth, page.pageWidthPoints))
    .filter((value): value is number => value !== null);
  const blur = median(blurs);
  const skew = median(skews);
  const dpi = median(dpis);
  return {
    ...(blur === null ? {} : { blurVariance: blur }),
    ...(skew === null ? {} : { skewDegrees: skew }),
    ...(dpi === null ? {} : { dpiEstimate: dpi }),
  };
}

/** Share of missing page numbers, 0 when the numbers are contiguous. */
export function pageNumberGapShare(pageNumbers: number[], totalPages: number): number {
  if (!pageNumbers.length || totalPages <= 0) return 0;
  const unique = new Set(pageNumbers.filter((page) => page > 0 && page <= totalPages));
  const expected = Math.max(totalPages, Math.max(...unique));
  return Math.max(0, (expected - unique.size) / expected);
}

export function assessScanQuality(samples: PageSample[], pdfClass: string, metrics: ScanMetrics = {}): ScanQuality {
  const flags: string[] = [];
  const notes: string[] = [];
  if (!samples.length) return { score: NEUTRAL, flags: ["NO_PAGES_SAMPLED"], notes: ["No page could be sampled."] };

  const cfg = VERIFY_CONFIG.scanQuality;
  const imageShare = samples.filter((sample) => sample.imageRatio >= VERIFY_CONFIG.imagePageMinRatio).length / samples.length;
  const textShare = samples.filter((sample) => sample.textChars >= VERIFY_CONFIG.textPageMinChars).length / samples.length;

  let score = 0.5;
  if (textShare >= 0.8) score = Math.min(1, 0.85 + textShare * 0.15);
  else {
    if (textShare > 0) score += 0.2 * textShare;
    if (imageShare > 0) score += 0.15;
  }

  if (typeof metrics.blurVariance === "number" && metrics.blurVariance < cfg.blurVarianceMin) {
    flags.push("BLURRY");
    notes.push(`Laplacian variance ${metrics.blurVariance} is below ${cfg.blurVarianceMin}.`);
    score -= 0.2;
  }
  if (typeof metrics.skewDegrees === "number" && Math.abs(metrics.skewDegrees) > cfg.skewDegreesMax) {
    flags.push("SKEWED");
    notes.push(`Estimated skew ${metrics.skewDegrees}° exceeds ${cfg.skewDegreesMax}°.`);
    score -= 0.1;
  }
  if (typeof metrics.dpiEstimate === "number" && metrics.dpiEstimate < cfg.dpiMin) {
    flags.push("LOW_DPI");
    notes.push(`Estimated ${metrics.dpiEstimate} DPI is below ${cfg.dpiMin}.`);
    score -= 0.1;
  }
  if (metrics.pageNumbers?.length && metrics.totalPages) {
    const gapShare = pageNumberGapShare(metrics.pageNumbers, metrics.totalPages);
    if (gapShare > cfg.pageGapShareMax) {
      flags.push("PAGE_GAPS");
      notes.push(`About ${Math.round(gapShare * 100)}% of page numbers are missing.`);
      score -= 0.15;
    }
  }

  if (pdfClass === "scanned" && textShare === 0) {
    flags.push("SCAN_WITHOUT_TEXT");
    if (!flags.includes("BLURRY") && !flags.includes("LOW_DPI")) {
      notes.push("No text layer: quality can only be judged by a human until OCR runs.");
    }
    score = Math.max(0.55, score);
  }

  return { score: Math.round(Math.max(0, Math.min(1, score)) * 100) / 100, flags, notes };
}
