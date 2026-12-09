/**
 * Acquisition Crawler v2 — verification configuration.
 *
 * Every threshold, weight and marker list the verifier uses lives here so it can
 * be tuned without touching logic (spec section 0.8). University-specific data
 * lives in `lib/acquisition/universities/`; this file only re-exports the seam so
 * existing imports keep working.
 */
import type { UniversityProfile } from "../universities/types";

export type { UniversityProfile } from "../universities/types";
export type { DocKind } from "../universities/types";

/** Backwards-compatible name used by the Phase 1 verifier modules. */
export type VerifyProfile = UniversityProfile;

export { resolveProfile, profileForDomain, listProfiles } from "../universities/registry";

export type PdfClass = "born_digital" | "scanned" | "hybrid" | "slides" | "unknown";

export const VERIFY_CONFIG = {
  /** Report format version. Bump when a field changes meaning. */
  version: 2,
  /** Time budget for one document. The worker stops sampling when it is spent. */
  timeBudgetMs: 10_000,
  /** Maximum pages whose text/layout is sampled. */
  samplePages: 8,
  /** A page "has text" at this many characters. */
  textPageMinChars: 50,
  /** Image area ratio at or above this counts as an image page. */
  imagePageMinRatio: 0.5,

  classify: {
    /** Share of sampled image-only pages for a scan. */
    scannedShare: 0.7,
    /** Share of sampled image pages, with some text, for an OCR'd scan. */
    hybridShare: 0.5,
    /** Landscape share for slides. */
    slidesAspectAbove: 1.15,
    slidesShare: 0.6,
    slidesMaxAvgChars: 400,
  },

  /** Hard minimums and markers per resource kind. */
  kinds: {
    syllabus: { minPages: 2, maxPages: 60, requireOfficialDomain: true },
    notes: { minPages: 15, minWords: 3000, minUnits: 2 },
    pyq: { minPages: 1, maxPages: 8, minMarkers: 2 },
    "solved-papers": { minPages: 4, minMarkers: 2, requireAnswerText: true },
    "question-bank": { minPages: 5, minQuestionMarks: 10 },
    "lab-manual": { minPages: 10 },
  } as Record<string, { minPages: number; maxPages?: number; minMarkers?: number; minWords?: number; minUnits?: number; minQuestionMarks?: number; requireOfficialDomain?: boolean; requireAnswerText?: boolean }>,

  authenticity: {
    /** Producers typical of phone scans and handwriting apps (a plus). */
    goodProducers: [
      "camscanner",
      "adobe scan",
      "microsoft lens",
      "office lens",
      "goodnotes",
      "notability",
      "samsung notes",
      "noteshelf",
      "genius scan",
      "scannable",
    ],
    /** Producers typical of generated or print-to-PDF documents (a minus). */
    badProducers: ["canva", "wkhtmltopdf", "skia/pdf", "chromium", "headless chrome", "playwright", "puppeteer"],
    /** Unique-token ratio below this is thin or generated text. */
    thinUniqueRatio: 0.25,
    /** Phrases typical of SEO articles, never of academic notes. */
    boilerplate: [
      "in this article we will",
      "in this blog",
      "in conclusion",
      "let us discuss",
      "stay tuned",
      "click here to",
      "table of contents",
      "related posts",
      "share this post",
    ],
    /** A repeated header/footer on this share of pages suggests a rehost. */
    watermarkShare: 0.6,
  },

  subjectMatch: {
    /** Share of a topic's content tokens that must appear. */
    topicHitRatio: 0.6,
    /** Share of a unit's topics that must match for the unit to count. */
    unitCoveredRatio: 0.3,
    /** Topic coverage that counts as a subject match. */
    coverageMatch: 0.3,
    /** Trust cap when the text layer is missing, so OCR can still help later. */
    scannedTrustCap: 79,
  },

  security: {
    /** Byte markers of active content. /URI is benign and excluded. */
    activeMarkers: ["/JavaScript", "/JS", "/Launch", "/EmbeddedFile", "/OpenAction", "/RichMedia", "/AA"],
    maxScanBytes: 4_000_000,
  },

  trust: {
    weights: { source: 0.2, subject: 0.25, authenticity: 0.2, completeness: 0.15, scan: 0.1, uniqueness: 0.1 },
    quickReviewMin: 80,
    fullReviewMin: 55,
  },

  /** Nothing measured, so both components stay neutral by default. */
  neutralUniqueness: 0.7,
  neutralScan: 0.7,

  /** PDF rasteriser (pdfjs-dist + @napi-rs/canvas). Node only, bounded. */
  raster: {
    /** Per-file wall-clock limit for painting pages. */
    timeoutMs: 12_000,
    /** Hard page cap; more is never rendered. */
    maxPages: 6,
    dpi: 150,
    maxWidth: 1024,
  },

  dedupe: {
    /** SimHash Hamming distance at or below this is a near duplicate. */
    nearDistance: 4,
    shingleSize: 3,
  },

  scanQuality: {
    /** Blur threshold on the Laplacian variance of a rendered page (Phase 4). */
    blurVarianceMin: 40,
    /** Skew above this many degrees is flagged (Phase 4). */
    skewDegreesMax: 2,
    /** Effective DPI below this is flagged. */
    dpiMin: 150,
    /** Page-number gaps over this share of the document are flagged. */
    pageGapShareMax: 0.2,
  },

  ocr: {
    /** Sampled pages only, never the whole document. */
    maxPages: 6,
    dpi: 150,
    languages: ["eng", "hin"],
  },

  vision: {
    /** Send only borderline documents. */
    trustMin: 50,
    trustMax: 85,
    maxThumbnails: 6,
    maxThumbnailPx: 1024,
  },
} as const;

/** Reason codes the verifier can raise. Stored verbatim in the report. */
export const REASON_CODES = {
  belowMinPages: "BELOW_MIN_PAGES",
  thinContent: "THIN_CONTENT",
  wrongSubject: "WRONG_SUBJECT",
  encrypted: "ENCRYPTED",
  activeContent: "MALWARE_OR_ACTIVE_CONTENT",
  notAcademic: "NOT_ACADEMIC",
  robotsDisallowed: "ROBOTS_DISALLOWED",
  duplicateOfBetter: "DUPLICATE_OF_BETTER",
  needsOcr: "NEEDS_OCR",
  watermarkRehost: "WATERMARK_REHOST",
  officialDomainRequired: "NON_OFFICIAL_SYLLABUS",
  missingMarkers: "MISSING_PAPER_MARKERS",
  verifyError: "VERIFY_ERROR",
  unreadable: "UNREADABLE_DOCUMENT",
  lowScanQuality: "LOW_SCAN_QUALITY",
  generatedSeo: "GENERATED_SEO",
} as const;

/** Reason codes an administrator can attach to a rejection (learning loop). */
export const REVIEW_REASON_CODES = [
  "WRONG_SUBJECT",
  "THIN_CONTENT",
  "GENERATED_SEO",
  "DUPLICATE",
  "LOW_SCAN_QUALITY",
  "ILLEGIBLE",
  "WRONG_KIND",
  "NOT_ACADEMIC",
  "COPYRIGHT_CONCERN",
  "OTHER",
] as const;

export type ReviewReasonCode = (typeof REVIEW_REASON_CODES)[number];
