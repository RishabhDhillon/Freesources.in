/**
 * Verification entry point.
 *
 * `runVerification()` never throws: an internal failure returns a
 * `full_review` report with reason `VERIFY_ERROR`, so a human still sees the
 * file (spec Phase 1). It is pure apart from the optional `subject_topics`
 * lookup, which degrades to an empty list when the table is absent.
 */
import { assessAuthenticity } from "./authenticity";
import { classifyPdf } from "./classify";
import {
  type DocKind,
  type PdfClass,
  REASON_CODES,
  resolveProfile,
  VERIFY_CONFIG,
  type VerifyProfile,
} from "./config";
import { evaluateKind } from "./kind-rules";
import { inspectDocument } from "./pdf-inspect";
import { runOcr, type OcrProvider } from "./ocr";
import { renderPages, thumbnailDataUrls, type RenderedPage } from "./raster";
import { assessScanQuality, metricsFromRenderedPages } from "./scan-quality";
import { isBorderline, judgeDocument } from "./vision-judge";
import { scanSecurity } from "./security";
import { loadSubjectTopics, matchSubject, type SubjectMatch, type SubjectTopic } from "./subject-match";
import { computeTrust, decide, type Decision, type TrustComponents, type TrustThresholds } from "./trust";

export type { TrustThresholds } from "./trust";

export type { DocKind, PdfClass, VerifyProfile } from "./config";
export type { SubjectTopic } from "./subject-match";

export interface VerificationSubject {
  id?: string;
  name: string;
  code?: string | null;
  universitySlug?: string | null;
}

export interface VerificationInput {
  jobId: string;
  /**
   * Deviation from the spec's `filePath`: downloaded documents live in the
   * storage driver (local disk or R2), not at a path the verifier can open.
   * The caller passes the bytes it already read.
   */
  bytes: Buffer;
  sha256: string;
  sourceUrl: string;
  /** discovery_sources.credibility for the source domain, 0..1. */
  sourceCredibility: number;
  isOfficialDomain: boolean;
  kind: DocKind;
  subject: VerificationSubject;
  importMode: "crawler" | "manual_url" | "manual_upload";
  /** Pre-loaded syllabus topics; otherwise read from `subject_topics`. */
  topics?: SubjectTopic[];
  profile?: VerifyProfile;
  /** `verify_quick_review_min` / `verify_full_review_min` from settings. */
  thresholds?: TrustThresholds;
  /**
   * Duplicate lookup (Phase 2). Injected so the verifier stays free of database
   * access and tests can supply a fixed answer.
   */
  dedupe?: (input: { sha256: string; text: string; pages: number }) => Promise<{
    duplicateOf: string | null;
    similarity: number;
    simhash?: string;
  } | null>;
  /** Phase 4: OCR for a document without a text layer, within the daily budget. */
  ocr?: { enabled: boolean; usedPages: number; budget: number; provider?: OcrProvider };
  /**
   * Page rasterising (pdfjs-dist + @napi-rs/canvas). One render feeds OCR, the
   * scan-quality measurement and the vision thumbnails. Off unless the worker
   * turns it on for a flag that needs pixels.
   */
  raster?: { enabled: boolean; maxPages?: number; dpi?: number };
  /** Phase 4: vision review for borderline documents (thumbnails only). */
  vision?: { thumbnails: string[] };
}

export interface VerificationReport {
  version: number;
  pdf: {
    pages: number;
    sizeBytes: number;
    producer?: string;
    creator?: string;
    encrypted: boolean;
    sampledPages: number[];
  };
  pdfClass: PdfClass;
  subjectMatch: SubjectMatch;
  authenticity: { score: number; flags: string[] };
  completeness: { score: number; flags: string[] };
  scanQuality?: { score: number; flags: string[] };
  uniqueness: { score: number; flags: string[] };
  security: { ok: boolean; flags: string[] };
  components: TrustComponents;
  trust: number;
  vetoes: string[];
  decision: Decision;
  reasons: string[];
  notes: string[];
  /** Present when a duplicate check ran (Phase 2). */
  fingerprint?: { simhash: string; duplicateOf?: string };
  /** Present when OCR ran on a text-less document (Phase 4). */
  ocr?: { pages: number; confidence: number };
  /** Present when a page was painted, showing the numbers the score used. */
  scanMetrics?: { blurVariance?: number; skewDegrees?: number; dpiEstimate?: number; pagesRendered: number };
  /** Present when the vision judge ran (Phase 4). */
  vision?: { documentType: string; confidence: number; trustDelta: number };
}

const VETO_TEXT: Record<string, string> = {
  [REASON_CODES.belowMinPages]: "The file is too short for its resource type.",
  [REASON_CODES.thinContent]: "The file does not contain enough content for its resource type.",
  [REASON_CODES.wrongSubject]: "The file is for a different subject.",
  [REASON_CODES.encrypted]: "The PDF is encrypted and cannot be audited.",
  [REASON_CODES.activeContent]: "The PDF contains active content (scripts or launch actions).",
  [REASON_CODES.notAcademic]: "The file is not an academic document.",
  [REASON_CODES.robotsDisallowed]: "robots.txt disallows this document.",
  [REASON_CODES.duplicateOfBetter]: "A better copy of this document already exists.",
  [REASON_CODES.missingMarkers]: "The printed exam-paper markers that a question paper must show are absent.",
  [REASON_CODES.verifyError]: "Verification failed internally; the file is sent to a human instead of being dropped.",
  [REASON_CODES.unreadable]: "The file could not be read as a PDF, so nothing about it could be checked.",
  MALWARE_DETECTED: "A malware scan reported this file.",
};

function reasonLines(vetoes: string[], notes: string[], decisionReasons: string[], needsOcr: boolean): string[] {
  const lines: string[] = [];
  for (const veto of vetoes) lines.push(VETO_TEXT[veto] ?? veto);
  if (needsOcr && !vetoes.includes(REASON_CODES.needsOcr)) lines.push("The document has no text layer; OCR is not enabled yet, so it needs a human.");
  for (const note of notes) if (!lines.includes(note)) lines.push(note);
  for (const reason of decisionReasons) if (!lines.includes(reason)) lines.push(reason);
  return lines.slice(0, 12);
}

function errorReport(input: VerificationInput, error: unknown): VerificationReport {
  const message = error instanceof Error ? error.message : "Verification failed.";
  return {
    version: VERIFY_CONFIG.version,
    pdf: { pages: 0, sizeBytes: input.bytes?.byteLength ?? 0, encrypted: false, sampledPages: [] },
    pdfClass: "unknown",
    subjectMatch: { status: "unknown", flags: [REASON_CODES.needsOcr], notes: [] },
    authenticity: { score: 0, flags: [] },
    completeness: { score: 0, flags: [] },
    uniqueness: { score: 0, flags: [] },
    security: { ok: true, flags: [] },
    components: { source: 0, subject: 0, authenticity: 0, completeness: 0, scan: 0, uniqueness: 0 },
    trust: 0,
    vetoes: [REASON_CODES.verifyError],
    decision: "full_review",
    reasons: [`${VETO_TEXT[REASON_CODES.verifyError]} ${message}`],
    notes: [message],
  };
}

async function verify(input: VerificationInput): Promise<VerificationReport> {
  const profile = input.profile ?? resolveProfile(input.subject.universitySlug);
  const inspection = await inspectDocument(input.bytes);
  const pdfClass = classifyPdf(inspection.samples, inspection.pages);
  const security = await scanSecurity(input.bytes, { encrypted: inspection.encrypted });
  const kind = evaluateKind({
    kind: input.kind,
    pages: inspection.pages,
    text: inspection.text,
    pdfClass,
    isOfficialDomain: input.isOfficialDomain,
    profile,
    subjectCodeFound: null,
  });

  const authenticity = assessAuthenticity({
    text: inspection.text,
    producer: inspection.producer,
    creator: inspection.creator,
    pdfClass,
    pages: inspection.pages,
    kind: input.kind,
  });

  // Page rasterising. One bounded render supplies OCR, the scan-quality
  // measurement and the vision thumbnails; every consumer degrades on its own
  // when this returns nothing.
  let rendered: RenderedPage[] = [];
  let renderNote: string | null = null;
  if (input.raster?.enabled) {
    try {
      const result = await renderPages(input.bytes, {
        maxPages: input.raster.maxPages,
        dpi: input.raster.dpi,
      });
      rendered = result.pages;
      if (!rendered.length) renderNote = `Page rendering was not applied: ${result.reason}.`;
    } catch (error) {
      renderNote = `Page rendering failed: ${error instanceof Error ? error.message : "unknown error"}.`;
    }
  }

  // Phase 4: OCR fills the text gap for a document with no text layer, only
  // inside the daily page budget. Unavailable OCR keeps the NEEDS_OCR path.
  let matchText = inspection.text;
  let matchClass: PdfClass = pdfClass;
  let ocr: { pages: number; confidence: number } | undefined;
  let ocrNote: string | null = null;
  if (input.ocr?.enabled && inspection.text.trim().length < 200) {
    try {
      const result = await runOcr(input.bytes, {
        enabled: true,
        usedPages: input.ocr.usedPages,
        budget: input.ocr.budget,
        provider: input.ocr.provider,
        images: rendered.map((page) => ({ pageNo: page.pageNo, png: page.png })),
      });
      if (result.available && result.text.trim()) {
        matchText = `${inspection.text}\n${result.text}`;
        matchClass = "hybrid";
        ocr = { pages: result.pages, confidence: result.confidence };
      } else {
        ocrNote = `OCR was not applied: ${result.reason}.`;
      }
    } catch {
      ocrNote = "OCR failed; the document goes to a human.";
    }
  }

  const topics = input.topics ?? (await loadSubjectTopics(input.subject.id ?? ""));
  const subjectMatch = matchSubject({
    text: matchText,
    pdfClass: matchClass,
    subjectName: input.subject.name,
    subjectCode: input.subject.code,
    topics,
    profile,
  });

  const scanMetrics = metricsFromRenderedPages(rendered);
  const scanQuality = assessScanQuality(inspection.samples, pdfClass, scanMetrics);

  // Phase 2: the caller may supply a duplicate lookup. Without it (flag off, or
  // a caller with no database) the uniqueness component stays neutral.
  let uniqueness: { score: number; flags: string[] } = {
    score: VERIFY_CONFIG.neutralUniqueness,
    flags: ["duplicate_check_disabled"],
  };
  let fingerprint: { simhash: string; duplicateOf?: string } | undefined;
  let duplicateOf: string | null = null;
  if (input.dedupe) {
    try {
      const check = await input.dedupe({ sha256: input.sha256, text: inspection.text, pages: inspection.pages });
      if (check) {
        duplicateOf = check.duplicateOf;
        const similarity = Math.max(0, Math.min(1, check.similarity));
        uniqueness = {
          score: Math.round((1 - similarity) * 100) / 100,
          flags: check.duplicateOf ? [`duplicate_of:${check.duplicateOf}`] : [],
        };
        if (check.simhash) fingerprint = { simhash: check.simhash, duplicateOf: check.duplicateOf ?? undefined };
      }
    } catch {
      uniqueness = { score: VERIFY_CONFIG.neutralUniqueness, flags: ["duplicate_check_failed"] };
    }
  }

  const vetoes = [...new Set([
    ...security.vetoes,
    ...kind.vetoes,
    ...(subjectMatch.status === "mismatch" ? [REASON_CODES.wrongSubject] : []),
    ...(duplicateOf ? [REASON_CODES.duplicateOfBetter] : []),
  ])];
  if (inspection.pages === 0 && !inspection.encrypted) {
    vetoes.push(inspection.error ? REASON_CODES.unreadable : REASON_CODES.belowMinPages);
  }

  const components: TrustComponents = {
    source: input.isOfficialDomain ? 1 : Math.max(0, Math.min(1, input.sourceCredibility)),
    subject:
      subjectMatch.status === "matched"
        ? Math.max(0.6, Math.min(1, subjectMatch.coverage ?? 1))
        : subjectMatch.status === "unknown"
          ? 0.5
          : 0,
    authenticity: authenticity.score,
    completeness: kind.completeness,
    scan: scanQuality.score,
    uniqueness: uniqueness.score,
  };

  let trust = computeTrust(components);
  const scanned = pdfClass === "scanned";

  // Phase 4: the vision judge sees thumbnails only, for borderline documents,
  // and a failure leaves trust unchanged.
  let vision: { documentType: string; confidence: number; trustDelta: number } | undefined;
  let visionNote: string | null = null;
  const finalVetoes = [...vetoes];
  const thumbnails = input.vision?.thumbnails.length ? input.vision.thumbnails : thumbnailDataUrls(rendered);
  if (input.vision && isBorderline(trust) && finalVetoes.length === 0) {
    const outcome = await judgeDocument({ thumbnails });
    visionNote = outcome.reason;
    if (outcome.applied && outcome.verdict) {
      trust = Math.max(0, Math.min(100, trust + outcome.trustDelta));
      vision = {
        documentType: outcome.verdict.documentType,
        confidence: outcome.verdict.confidence,
        trustDelta: outcome.trustDelta,
      };
      if (outcome.veto) finalVetoes.push(outcome.veto);
    }
  }

  const decision = decide({ trust, vetoes: finalVetoes, scanned, thresholds: input.thresholds });
  const needsOcr = subjectMatch.flags.includes("NEEDS_OCR");

  const notes = [
    ...new Set([
      ...kind.notes,
      ...subjectMatch.notes,
      ...security.notes,
      ...authenticity.notes,
      ...scanQuality.notes,
      ...(ocrNote ? [ocrNote] : []),
      ...(renderNote ? [renderNote] : []),
      ...(visionNote ? [visionNote] : []),
    ]),
  ];
  const reasons = reasonLines(finalVetoes, notes, decision.reasons, needsOcr);

  return {
    version: VERIFY_CONFIG.version,
    pdf: {
      pages: inspection.pages,
      sizeBytes: inspection.sizeBytes,
      producer: inspection.producer,
      creator: inspection.creator,
      encrypted: inspection.encrypted || !security.ok,
      sampledPages: inspection.sampledPages,
    },
    pdfClass,
    subjectMatch,
    authenticity: { score: authenticity.score, flags: authenticity.flags },
    completeness: { score: kind.completeness, flags: kind.flags },
    scanQuality: { score: scanQuality.score, flags: scanQuality.flags },
    uniqueness,
    security: { ok: security.ok, flags: [...security.flags, ...security.vetoes] },
    components,
    trust,
    vetoes: finalVetoes,
    decision: decision.decision,
    reasons,
    notes,
    ...(fingerprint ? { fingerprint } : {}),
    ...(ocr ? { ocr } : {}),
    ...(rendered.length
      ? {
          scanMetrics: {
            ...(typeof scanMetrics.blurVariance === "number" ? { blurVariance: scanMetrics.blurVariance } : {}),
            ...(typeof scanMetrics.skewDegrees === "number" ? { skewDegrees: scanMetrics.skewDegrees } : {}),
            ...(typeof scanMetrics.dpiEstimate === "number" ? { dpiEstimate: scanMetrics.dpiEstimate } : {}),
            pagesRendered: rendered.length,
          },
        }
      : {}),
    ...(vision ? { vision } : {}),
  };
}

export async function runVerification(input: VerificationInput): Promise<VerificationReport> {
  try {
    return await verify(input);
  } catch (error) {
    return errorReport(input, error);
  }
}
