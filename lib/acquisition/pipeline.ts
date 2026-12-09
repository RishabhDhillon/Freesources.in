import { randomUUID } from "node:crypto";

import { all, one, run } from "../db";
import { slugify } from "../format";
import { storePdfBuffer } from "../storage";
import { aiConfig, classifyDocument } from "./ai";
import { DOCUMENT_TYPE_LABELS, classifyDocument as classifyEvidence } from "./doctype";
import { buildDocumentName } from "./naming";
import { DriveError, downloadDriveFile, parseDriveUrl } from "./drive";
import {
  OUTCOME_RECOVERY,
  applyOutcome,
  isRetryableFetchFailure,
  outcomeForFetchFailure,
  type Outcome,
} from "./outcomes";
import {
  analyseText,
  compressPdf,
  hasBlockingMarkers,
  inspectPdf,
  ocrAvailability,
  repairPdf,
  sha256,
} from "./pdf";
import {
  advanceJob,
  createJob,
  failJob,
  getJobRecord,
  parsePayload,
  recordEvent,
  retryJob,
  setJobStage,
  setJobState,
  updatePayload,
  type JobRecord,
} from "./queue";
import { FetchBlocked, fetchPdf } from "./safety";
import { getSettings } from "./store";
import { storage } from "./storage";
import { STAGES, isProfile, stageIndex, type JobState, type Stage } from "./types";
import { runVerification, type DocKind } from "./verify";
import { resolveProfile } from "./verify/config";
import { saveVerification } from "./verify/store";
import { checkDuplicate, recordFingerprint } from "./dedupe";
import { addUsage, pagesUsedToday } from "./verify/ocr";

/**
 * Stage handlers for the ingestion pipeline.
 *
 * Every handler is idempotent: it reads its inputs from storage/database, writes
 * results, and advances the job. A crashed or restarted worker re-leases the same
 * job and re-enters the same stage without duplicating records.
 */

/** Google Drive failures have their own recovery paths, separate from HTTP ones. */
function outcomeForDriveError(error: DriveError): Outcome {
  switch (error.reason) {
    case "drive_not_configured":
    case "auth_required":
    case "not_authorized":
    case "html_page":
      return "needs_authorization";
    case "folder":
    case "unsupported":
      return "needs_manual_import";
    case "not_pdf":
      return "invalid_document";
    case "not_found":
      return "failed_download";
    case "too_large":
      return "invalid_document";
    default:
      return error.retryable ? "failed_download" : "needs_manual_import";
  }
}

function progressFor(stage: Stage): number {
  const index = stageIndex(stage);
  // Optional stages (verifying) are not in the linear order; they get a fixed
  // value between downloading (16%) and validating (21%).
  if (index < 0) return 19;
  return Math.min(99, Math.round((index / (STAGES.length - 1)) * 100));
}

/** `verification_enabled` is a setting; anything but an explicit on is off. */
export function verificationEnabled(settings: Record<string, string>): boolean {
  const value = (settings.verification_enabled ?? "0").trim().toLowerCase();
  return value === "1" || value === "true" || value === "on";
}

function stagingKey(jobId: string): string {
  return `staging/${jobId}.pdf`;
}

function stagingTextKey(jobId: string): string {
  return `staging/${jobId}.txt`;
}

async function cleanupStaging(jobId: string): Promise<void> {
  await storage().delete(stagingKey(jobId)).catch(() => undefined);
  await storage().delete(stagingTextKey(jobId)).catch(() => undefined);
}

/** Removes keys from the job payload (used to drop a document password). */
async function dropPayloadKeys(jobId: string, keys: string[]): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) return;
  const payload = parsePayload(job);
  for (const key of keys) delete payload[key];
  await run("UPDATE ingestion_jobs SET payload = ?, updated_at = datetime('now') WHERE id = ?", [
    JSON.stringify(payload),
    jobId,
  ]);
}

async function readStagedPdf(job: JobRecord): Promise<Buffer> {
  const payload = parsePayload(job);
  const key = typeof payload.stagedKey === "string" ? payload.stagedKey : stagingKey(job.id);
  return storage().get(key);
}

function requireContext(payload: Record<string, unknown>): {
  subjectId: string;
  subjectName: string;
  semester: number;
  universitySlug: string;
  programmeSlug: string;
  branchSlug: string | null;
  curriculumId: string | null;
  kind: string;
} {
  const subjectId = typeof payload.subjectId === "string" ? payload.subjectId : "";
  if (!subjectId) throw new Error("Job is missing its subject context.");
  return {
    subjectId,
    subjectName: typeof payload.subjectName === "string" ? payload.subjectName : "Subject",
    semester: typeof payload.semester === "number" ? payload.semester : 0,
    universitySlug: typeof payload.universitySlug === "string" ? payload.universitySlug : "aktu",
    programmeSlug: typeof payload.programmeSlug === "string" ? payload.programmeSlug : "",
    branchSlug: typeof payload.branchSlug === "string" ? payload.branchSlug : null,
    curriculumId: typeof payload.curriculumId === "string" ? payload.curriculumId : null,
    kind: typeof payload.kind === "string" ? payload.kind : "syllabus",
  };
}

/**
 * The real name the publisher gave the file. Never the discovery query's
 * subject: a 100-page CSE stream document must not be stored as
 * "Data Structures.pdf".
 */
function sourceFilenameFromUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  try {
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
    return /\.pdf$/i.test(name) && name.length <= 200 ? name : null;
  } catch {
    return null;
  }
}

/* --------------------------------------------------------------- stage work */

async function stageFetched(job: JobRecord, bytes: Buffer, finalUrl: string): Promise<void> {
  const hash = sha256(bytes);
  await storage().put(stagingKey(job.id), bytes);
  await updatePayload(job.id, {
    stagedKey: stagingKey(job.id),
    sha256: hash,
    sizeBytes: bytes.byteLength,
    finalUrl,
    fetchedAt: new Date().toISOString(),
  });
  // Phase 1: with verification on, the document is inspected before the v1
  // validation chain. With it off this branch does not exist and the stage
  // sequence is exactly v1's.
  const settings = await getSettings();
  if (verificationEnabled(settings)) {
    await setJobStage(job.id, "verifying", { state: "queued", progress: progressFor("verifying") });
    await recordEvent(job.id, "verifying", "queued", "Verifying the document before review.");
    return;
  }

  await advanceJob(job.id, {
    progress: progressFor("validating"),
    message: `Downloaded ${Math.round(bytes.byteLength / 1024)} KB (SHA-256 ${hash.slice(0, 12)}…).`,
  });
}

/**
 * Verification stage (Acquisition Crawler v2, Phase 1).
 *
 * Reads the downloaded file, runs the verification report, stores it, and then
 * either rejects the job or continues into the unchanged v1 validation chain.
 */
async function verifying(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const context = requireContext(payload);
  const bytes = await readStagedPdf(job);
  const hash = typeof payload.sha256 === "string" ? payload.sha256 : sha256(bytes);

  const candidate = job.candidate_id
    ? await one<{ url: string }>("SELECT url FROM discovered_candidates WHERE id = ?", [job.candidate_id])
    : undefined;
  const sourceUrl =
    (typeof payload.finalUrl === "string" && payload.finalUrl) ||
    (typeof payload.sourceUrl === "string" && payload.sourceUrl) ||
    candidate?.url ||
    "";

  const profile = resolveProfile(context.universitySlug);
  let host = "";
  try {
    host = new URL(sourceUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    host = "";
  }
  const isOfficialDomain =
    Boolean(host) && profile.domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

  let sourceCredibility = 0.3;
  if (host) {
    const source = await one<{ credibility: number }>(
      `SELECT credibility FROM discovery_sources
        WHERE enabled = 1 AND (domain = ? OR ? LIKE '%' || domain)
        ORDER BY credibility DESC LIMIT 1`,
      [host, host],
    );
    if (source && typeof source.credibility === "number") sourceCredibility = source.credibility;
  }

  const importMode =
    payload.importMode === "manual_url" || payload.importMode === "manual_upload" ? payload.importMode : "crawler";
  const settings = await getSettings();

  // Phase 4: metered OCR and vision, both off by default.
  const ocrEnabled = (settings.ocr_enabled ?? "0") === "1";
  const visionEnabled = (settings.vision_judge_enabled ?? "0") === "1";
  // Page rasterising (scan-quality measurement) is its own flag. OCR and the
  // vision judge need pixels too, so either of them turns it on as well.
  const rasterEnabled = (settings.raster_enabled ?? "0") === "1";
  const ocrInput = ocrEnabled
    ? {
        enabled: true,
        usedPages: await pagesUsedToday("ocr"),
        budget: Math.max(0, Number(settings.ocr_daily_page_budget) || 200),
      }
    : undefined;

  const report = await runVerification({
    jobId: job.id,
    bytes,
    sha256: hash,
    sourceUrl,
    sourceCredibility,
    isOfficialDomain,
    kind: context.kind as DocKind,
    subject: {
      id: context.subjectId,
      name: context.subjectName,
      code: typeof payload.subjectCode === "string" ? payload.subjectCode : null,
      universitySlug: context.universitySlug,
    },
    importMode,
    profile,
    thresholds: {
      quickReviewMin: Number(settings.verify_quick_review_min) || 80,
      fullReviewMin: Number(settings.verify_full_review_min) || 55,
    },
    // Phase 2: duplicate detection only when enabled.
    dedupe:
      (settings.dedupe_enabled ?? "0") === "1"
        ? async (fingerprint) => await checkDuplicate({ ...fingerprint, jobId: job.id })
        : undefined,
    ocr: ocrInput,
    // One bounded render feeds OCR, the scan-quality numbers and the vision
    // thumbnails. When it is off or fails, each consumer degrades on its own.
    raster: rasterEnabled || ocrEnabled || visionEnabled ? { enabled: true } : undefined,
    // An empty list means "use the rendered thumbnails"; the judge degrades to
    // "no_thumbnails" and leaves trust unchanged when nothing was rendered.
    vision: visionEnabled ? { thumbnails: [] } : undefined,
  });

  if (ocrInput && report.ocr?.pages) {
    await addUsage("ocr", report.ocr.pages);
  }

  if ((settings.dedupe_enabled ?? "0") === "1" && report.fingerprint?.simhash) {
    await recordFingerprint({
      sha256: hash,
      jobId: job.id,
      simhash: report.fingerprint.simhash,
      pages: report.pdf.pages,
      quality: report.trust / 100,
    });
  }

  await saveVerification(job.id, hash, report);
  await updatePayload(job.id, {
    verification: {
      version: report.version,
      pdfClass: report.pdfClass,
      trust: report.trust,
      decision: report.decision,
      vetoes: report.vetoes,
      reasons: report.reasons,
      ...(report.ocr ? { ocr: report.ocr } : {}),
      ...(report.vision ? { vision: report.vision } : {}),
    },
  });

  await recordEvent(
    job.id,
    "verifying",
    "running",
    `Verification ${report.decision.replace(/_/g, " ")} · trust ${report.trust}/100 · ${report.pdfClass} · ${report.pdf.pages} page(s)`,
    report.decision === "reject" ? "warn" : "info",
    { vetoes: report.vetoes, reasons: report.reasons.slice(0, 5), components: report.components },
  );

  if (report.decision === "reject") {
    await applyOutcome(job.id, "rejected", `Verification rejected the document: ${report.reasons.slice(0, 3).join(" ")}`, {
      reason: report.vetoes[0] ?? "verification_reject",
      retryable: false,
      level: "warn",
      detail: { trust: report.trust, vetoes: report.vetoes },
    });
    // The staged file is kept: a rejection must stay auditable.
    return;
  }

  await setJobStage(job.id, "validating", { state: "queued", progress: progressFor("validating") });
  await recordEvent(job.id, "validating", "queued", "Verification finished; validating the file structure.");
}

async function downloading(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const candidate = job.candidate_id
    ? await one<{ url: string }>("SELECT url FROM discovered_candidates WHERE id = ?", [job.candidate_id])
    : undefined;
  const url = typeof payload.sourceUrl === "string" ? payload.sourceUrl : candidate?.url;
  if (!url) throw new Error("Job has no source URL.");

  const settings = await getSettings();
  const maxBytes = Math.max(1, Number(settings.max_download_mb)) * 1024 * 1024;
  // Only the autonomous crawler is bound by robots.txt as a hard stop. A URL an
  // administrator submitted explicitly is fetched under the admin policy, with
  // the robots warning recorded rather than turned into a rejection.
  const importMode = typeof payload.importMode === "string" ? payload.importMode : "crawl";
  const robotsPolicy = importMode === "crawl" ? "crawler" : "admin";
  await recordEvent(job.id, "downloading", "running", `Fetching ${url}`, "info", { importMode });

  const drive = parseDriveUrl(url);
  if (drive) {
    try {
      const file = await downloadDriveFile(drive, { maxBytes });
      await updatePayload(job.id, {
        importMethod: "google_drive_api",
        originalFilename: file.filename,
        driveFileId: file.fileId,
        driveMetadata: { mimeType: file.mimeType, sizeBytes: file.sizeBytes },
      });
      await recordEvent(job.id, "downloading", "running", `Fetched ${file.filename} through the Google Drive API.`);
      await stageFetched(job, file.bytes, file.finalUrl);
      return;
    } catch (error) {
      if (error instanceof DriveError) {
        await applyOutcome(job.id, outcomeForDriveError(error), error.message, {
          reason: error.reason,
          retryable: error.retryable,
          level: "warn",
          detail: { httpStatus: error.httpStatus ?? null, driveFileId: drive.fileId },
        });
        return;
      }
      throw error;
    }
  }

  const fetched = await fetchPdf(url, { maxBytes, robotsPolicy });
  if (fetched.robotsWarning) {
    await recordEvent(job.id, "downloading", "running", fetched.robotsWarning, "warn", { robotsPolicy });
  }
  await updatePayload(job.id, { importMethod: importMode === "manual_upload" ? "manual_upload" : "http" });
  await stageFetched(job, fetched.bytes, fetched.finalUrl);
}

async function validating(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const bytes = await readStagedPdf(job);
  const password = typeof payload.pdfPassword === "string" && payload.pdfPassword ? payload.pdfPassword : undefined;
  const inspection = await inspectPdf(bytes);

  // Encrypted is its own state, never "invalid". The document is intact; it is
  // simply locked. With a password supplied we continue; without one the job
  // waits with a dedicated outcome so an administrator can supply it.
  if (inspection.encrypted) {
    await updatePayload(job.id, {
      pageCount: inspection.pageCount,
      encrypted: true,
      riskyMarkers: inspection.riskyMarkers,
    });
    if (!password) {
      await applyOutcome(
        job.id,
        "needs_authorization",
        "The PDF is encrypted. It is not corrupt: supply the document password to continue, or upload an unlocked copy.",
        {
          reason: "pdf_encrypted",
          level: "warn",
          detail: { encrypted: true, needsPassword: inspection.needsPassword, pageCount: inspection.pageCount },
        },
      );
      return;
    }
    await advanceJob(job.id, {
      progress: progressFor("safety_check"),
      message: `Encrypted PDF unlocked with the administrator-supplied password${inspection.pageCount ? ` · ${inspection.pageCount} pages` : ""}.`,
      detail: { encrypted: true, pageCount: inspection.pageCount },
    });
    return;
  }

  if (inspection.valid) {
    await updatePayload(job.id, {
      pageCount: inspection.pageCount,
      encrypted: false,
      riskyMarkers: inspection.riskyMarkers,
      truncated: inspection.truncated,
    });
    await advanceJob(job.id, {
      progress: progressFor("safety_check"),
      message: `Valid PDF · ${inspection.pageCount} page${inspection.pageCount === 1 ? "" : "s"}.`,
    });
    return;
  }

  // A damaged but structurally present PDF is repaired into a derivative. The
  // original bytes are copied aside first and are never overwritten.
  const originalHash = sha256(bytes);
  const repair = await repairPdf(bytes, { originalPageCount: inspection.pageCount });
  if (repair.status === "repaired") {
    const repairedHash = sha256(repair.bytes);
    const repairedKey = `derivatives/${repairedHash.slice(0, 2)}/${repairedHash}-repaired.pdf`;
    const originalKey = `derivatives/${originalHash.slice(0, 2)}/${originalHash}-original.pdf`;
    await storage().put(originalKey, bytes);
    await storage().put(repairedKey, repair.bytes);
    await run(
      `INSERT INTO document_repairs (id, job_id, method, status, original_storage_key, original_sha256,
         derivative_storage_key, derivative_sha256, size_bytes, page_count, original_page_count, notes)
       VALUES (?, ?, 'ghostscript', 'applied', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        job.id,
        originalKey,
        originalHash,
        repairedKey,
        repairedHash,
        repair.sizeBytes,
        repair.pageCount,
        repair.originalPageCount,
        repair.notes,
      ],
    );
    await updatePayload(job.id, {
      stagedKey: repairedKey,
      sha256: repairedHash,
      sizeBytes: repair.sizeBytes,
      pageCount: repair.pageCount,
      repaired: true,
      repairKey: repairedKey,
      originalKey,
      repairNotes: repair.notes,
      riskyMarkers: inspection.riskyMarkers,
    });
    await recordEvent(job.id, "validating", "running", repair.notes, "warn", {
      originalKey,
      repairedKey,
      pageCount: repair.pageCount,
    });
    await advanceJob(job.id, {
      progress: progressFor("safety_check"),
      message: `The PDF was damaged and has been rebuilt (${repair.pageCount} pages). The original is preserved unchanged.`,
    });
    return;
  }

  await applyOutcome(
    job.id,
    "invalid_document",
    `The file could not be opened as a PDF: ${inspection.reason ?? "unreadable file"}. ${
      repair.status === "unavailable" ? "Automatic repair is unavailable on this machine." : repair.reason
    }`,
    {
      reason: inspection.htmlDetected ? "html_page" : inspection.truncated ? "truncated_pdf" : "unreadable_pdf",
      retryable: false,
      level: "error",
      detail: {
        container: inspection.container,
        truncated: inspection.truncated,
        recoverable: inspection.recoverable,
        repair: repair.status,
      },
    },
  );
}

/**
 * Markers that are ordinary document features rather than executable content.
 * Official AKTU syllabi are published as "hyperlinked" PDFs, so a /URI entry is
 * expected; blocking those would reject the authoritative source. Scripts,
 * launch actions, embedded files and rich media still require manual review.
 */
const BENIGN_PDF_MARKERS = new Set(["/URI"]);

async function safetyCheck(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const risky = Array.isArray(payload.riskyMarkers) ? (payload.riskyMarkers as string[]) : [];
  const blocking = hasBlockingMarkers(risky);
  const benign = risky.filter((marker) => BENIGN_PDF_MARKERS.has(marker));

  if (blocking.length > 0) {
    await applyOutcome(
      job.id,
      "quarantined",
      `The PDF contains active content (${blocking.join(", ")}). It is quarantined until an administrator reviews it; nothing is served.`,
      { reason: "active_content", level: "warn", detail: { markers: blocking } },
    );
    return;
  }
  await advanceJob(job.id, {
    progress: progressFor("text_extraction"),
    message: benign.length
      ? `No scripts, launch actions or embedded files detected (hyperlinks present: ${benign.join(", ")}).`
      : "No scripts, launch actions or embedded files detected.",
  });
}

async function textExtraction(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const bytes = await readStagedPdf(job);
  const password = typeof payload.pdfPassword === "string" && payload.pdfPassword ? payload.pdfPassword : undefined;
  const analysis = await analyseText(bytes, { password });
  const ocr = ocrAvailability();
  let error = analysis.error ?? null;

  // A wrong password is an access problem, not a broken document.
  if (error && /password/i.test(error)) {
    await applyOutcome(job.id, "needs_authorization", error, {
      reason: "pdf_password_rejected",
      level: "warn",
      detail: { encrypted: true, ocr: ocr.engines },
    });
    return;
  }

  const pageCount =
    analysis.pageCount || (typeof payload.pageCount === "number" ? payload.pageCount : null);
  // Deterministic, evidence-only classification. Runs even when no AI provider
  // is configured, so a stream-level document can never be filed as the
  // subject the discovery query happened to mention.
  const evidence = classifyEvidence(analysis.text, pageCount);
  const scannedLikely = analysis.scannedLikely || (!analysis.text.trim() && (pageCount ?? 0) > 0);
  if (!error && scannedLikely) {
    error = ocr.available
      ? "No text layer was found; the document is an image scan. OCR engines are installed but OCR has not been run automatically."
      : "No text layer was found; the document is an image scan and no OCR engine is installed. It is accepted as a scan and sent to human review.";
  }

  await storage().put(stagingTextKey(job.id), Buffer.from(analysis.text, "utf8"));
  await updatePayload(job.id, {
    textKey: stagingTextKey(job.id),
    textChars: analysis.text.length,
    textError: error,
    textPages: analysis.textPages,
    emptyPages: analysis.emptyPages,
    scannedLikely,
    ocrAvailable: ocr.available,
    ocrEngines: ocr.engines,
    pageCount,
    evidence,
    documentType: evidence.documentType,
    coversSemesters: evidence.coversSemesters,
  });
  await advanceJob(job.id, {
    progress: progressFor("ai_classification"),
    message: scannedLikely
      ? `Accepted as a scanned document (${analysis.textPages}/${pageCount ?? "?"} pages with a text layer). ${error ?? ""}`.trim()
      : error
        ? `Text extraction problem: ${error.slice(0, 160)}. The document continues; it is not rejected for this.`
        : `Extracted ${analysis.text.length.toLocaleString("en-IN")} characters. Detected: ${DOCUMENT_TYPE_LABELS[evidence.documentType]} (${evidence.subjectCodes.length} course codes, semester(s) ${evidence.coversSemesters.join(", ") || "unknown"}).`,
    detail: {
      documentType: evidence.documentType,
      coversSemesters: evidence.coversSemesters,
      scannedLikely,
      textPages: analysis.textPages,
      emptyPages: analysis.emptyPages,
      ocr: ocr.engines,
    },
  });
}

async function aiClassification(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  if (!aiConfig().configured) {
    await updatePayload(job.id, { aiSkipped: true });
    await advanceJob(job.id, {
      progress: progressFor("duplicate_check"),
      message: "AI classification skipped: no provider is configured (set AI_API_KEY to enable it).",
    });
    return;
  }

  let text = "";
  try {
    const key = typeof payload.textKey === "string" ? payload.textKey : stagingTextKey(job.id);
    text = (await storage().get(key)).toString("utf8");
  } catch {
    text = "";
  }

  try {
    let sourceDomain: string | null = null;
    if (typeof payload.finalUrl === "string") {
      try {
        sourceDomain = new URL(payload.finalUrl).hostname.replace(/^www\./, "");
      } catch {
        sourceDomain = null;
      }
    }
    const classification = await classifyDocument({
      filename:
        (typeof payload.originalFilename === "string" && payload.originalFilename) ||
        (typeof payload.suggestedName === "string" ? payload.suggestedName : `${payload.subjectName as string}.pdf`),
      url: typeof payload.finalUrl === "string" ? payload.finalUrl : null,
      text,
      pageCount: typeof payload.pageCount === "number" ? payload.pageCount : null,
      sourceDomain,
      subjectName: typeof payload.subjectName === "string" ? payload.subjectName : null,
    });
    await updatePayload(job.id, { ai: classification });
    await advanceJob(job.id, {
      progress: progressFor("duplicate_check"),
      message: `AI classified the document with ${Math.round(classification.confidence * 100)}% confidence.`,
      detail: classification,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI classification failed.";
    await advanceJob(job.id, {
      progress: progressFor("duplicate_check"),
      message: `AI classification unavailable: ${message.slice(0, 200)}`,
    });
  }
}

async function duplicateCheck(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const hash = String(payload.sha256 ?? "");
  if (!hash) throw new Error("Job is missing its content hash.");

  const existing = await one<{ id: string; original_filename: string }>(
    "SELECT id, original_filename FROM document_assets WHERE sha256 = ?",
    [hash],
  );

  if (existing) {
    if (job.candidate_id) await run("UPDATE discovered_candidates SET status='duplicate' WHERE id = ?", [job.candidate_id]);
    await cleanupStaging(job.id);
    await run("UPDATE ingestion_jobs SET asset_id = ? WHERE id = ?", [existing.id, job.id]);
    await applyOutcome(
      job.id,
      "duplicate",
      `Duplicate document prevented: identical file already stored as "${existing.original_filename}".`,
      { reason: "sha256_match", level: "warn", detail: { assetId: existing.id, sha256: hash } },
    );
    await setJobStage(job.id, "duplicate_check", { progress: progressFor("duplicate_check") });
    return;
  }

  const bytes = await readStagedPdf(job);
  const key = `assets/${hash.slice(0, 2)}/${hash}.pdf`;
  await storage().put(key, bytes);

  let extractedText = "";
  try {
    const textKey = typeof payload.textKey === "string" ? payload.textKey : stagingTextKey(job.id);
    extractedText = (await storage().get(textKey)).toString("utf8");
  } catch {
    extractedText = "";
  }

  const assetId = randomUUID();
  const evidence = (payload.evidence ?? {}) as { documentType?: string; coversSemesters?: number[] };
  await run(
    `INSERT INTO document_assets (id, sha256, original_filename, mime_type, size_bytes, page_count, storage_key,
       source_url, source_domain, rights, text_content, document_type, covers_semesters, fetched_at,
       import_method, text_pages, is_scanned)
     VALUES (?, ?, ?, 'application/pdf', ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?)`,
    [
      assetId,
      hash,
      sourceFilenameFromUrl(payload.finalUrl) ??
        (typeof payload.originalFilename === "string" ? payload.originalFilename : null) ??
        `${String(payload.subjectName ?? "document")}.pdf`,
      Number(payload.sizeBytes ?? bytes.byteLength),
      typeof payload.pageCount === "number" ? payload.pageCount : null,
      key,
      typeof payload.finalUrl === "string" ? payload.finalUrl : null,
      typeof payload.finalUrl === "string" ? new URL(payload.finalUrl).hostname.replace(/^www\./, "") : null,
      typeof payload.rights === "string" ? payload.rights : "Unknown — verify before publishing",
      extractedText.slice(0, 400_000),
      evidence.documentType ?? null,
      Array.isArray(evidence.coversSemesters) && evidence.coversSemesters.length
        ? evidence.coversSemesters.join(",")
        : null,
      typeof payload.importMethod === "string" ? payload.importMethod : null,
      typeof payload.textPages === "number" ? payload.textPages : null,
      payload.scannedLikely === true ? 1 : 0,
    ],
  );

  await run(
    `INSERT INTO document_versions (id, asset_id, kind, storage_key, size_bytes, sha256, page_count, valid)
     VALUES (?, ?, 'original', ?, ?, ?, ?, 1)`,
    [randomUUID(), assetId, key, bytes.byteLength, hash, typeof payload.pageCount === "number" ? payload.pageCount : null],
  );

  await run("UPDATE ingestion_jobs SET asset_id = ? WHERE id = ?", [assetId, job.id]);
  // Link any repair performed before the asset existed to the stored asset.
  await run("UPDATE document_repairs SET asset_id = ? WHERE job_id = ?", [assetId, job.id]);
  await cleanupStaging(job.id);
  await advanceJob(job.id, {
    progress: progressFor("optimization"),
    message: "New document stored; no duplicate found.",
    detail: { assetId, sha256: hash },
  });
}

async function optimization(job: JobRecord): Promise<void> {
  const settings = await getSettings();
  const profile = isProfile(settings.compression_profile) ? settings.compression_profile : "balanced";
  const payload = parsePayload(job);
  if (!job.asset_id) throw new Error("Job has no asset to optimise.");

  const original = await one<{ size_bytes: number; page_count: number | null }>(
    "SELECT size_bytes, page_count FROM document_assets WHERE id = ?",
    [job.asset_id],
  );
  if (!original) throw new Error("Asset record is missing.");

  const bytes = await storage().get(`assets/${String(payload.sha256).slice(0, 2)}/${String(payload.sha256)}.pdf`);
  const result = await compressPdf(bytes, profile, original.page_count);

  if (result.status === "optimized") {
    const key = `derivatives/${String(payload.sha256).slice(0, 2)}/${String(payload.sha256)}-optimized.pdf`;
    await storage().put(key, result.bytes);
    await run(
      `INSERT INTO document_versions (id, asset_id, kind, storage_key, size_bytes, sha256, profile, page_count, valid, notes)
       VALUES (?, ?, 'optimized', ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(asset_id, kind) DO UPDATE SET
         storage_key=excluded.storage_key, size_bytes=excluded.size_bytes, sha256=excluded.sha256,
         profile=excluded.profile, page_count=excluded.page_count, valid=1, notes=excluded.notes, created_at=datetime('now')`,
      [
        randomUUID(),
        job.asset_id,
        key,
        result.sizeBytes,
        sha256(result.bytes),
        profile,
        result.pageCount,
        result.note,
      ],
    );
    await advanceJob(job.id, {
      progress: progressFor("naming"),
      message: `Optimised derivative created: ${original.size_bytes} → ${result.sizeBytes} bytes (${result.savingPercent}% smaller).`,
      detail: { profile, savingPercent: result.savingPercent },
    });
    return;
  }

  await recordEvent(job.id, "optimization", "running", result.reason, result.status === "failed" ? "warn" : "info", { profile, status: result.status });
  await advanceJob(job.id, {
    progress: progressFor("naming"),
    message: "No optimised derivative was accepted; the original remains the serving version.",
    detail: { profile, status: result.status, reason: result.reason },
  });
}

const NAMING_KINDS: Record<string, string> = {
  notes: "notes",
  pyq: "pyq",
  "solved-papers": "solved-papers",
  "question-bank": "question-bank",
  "lab-manual": "lab-manual",
  syllabus: "syllabus",
};

function namingKind(kind: string | undefined): string {
  return (kind && NAMING_KINDS[kind]) || "document";
}

/**
 * The document type the pipeline actually read from the file, if it is one of
 * the kinds we can name and file. A manual upload starts as "syllabus" until the
 * text is read, so this is what stops a question paper being named "SYLLABUS".
 */
function classifiedKind(payload: Record<string, unknown>): string | undefined {
  const ai = (payload.ai ?? {}) as Record<string, unknown>;
  return [ai.resourceKind, ai.kind].find(
    (value): value is string => typeof value === "string" && Boolean(NAMING_KINDS[value]),
  );
}

async function naming(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const context = requireContext(payload);
  const ai = (payload.ai ?? {}) as Record<string, unknown>;
  const evidence = (payload.evidence ?? {}) as { documentType?: string };
  // A scheme table covering many subjects is named for its scope, not for the
  // subject the discovery query mentioned.
  const streamLevel = ["course_structure", "complete_curriculum", "branch_syllabus"].includes(
    String(evidence.documentType),
  );
  const yearSource =
    (typeof ai.academicYear === "string" && ai.academicYear) ||
    (typeof payload.academicYear === "string" && payload.academicYear) ||
    String(new Date().getFullYear());

  const suggestedName = buildDocumentName({
    university: context.universitySlug,
    programme: context.programmeSlug,
    branch: context.branchSlug,
    semester: streamLevel ? null : context.semester,
    subject: streamLevel ? "COURSE STRUCTURE" : context.subjectName,
    kind: streamLevel ? "scheme" : namingKind(classifiedKind(payload) ?? context.kind),
    year: yearSource,
  });

  await updatePayload(job.id, { suggestedName });
  await advanceJob(job.id, { progress: progressFor("metadata"), message: `Proposed filename: ${suggestedName}` });
}

async function metadata(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const context = requireContext(payload);
  const ai = (payload.ai ?? {}) as Record<string, unknown>;

  const approved = (payload.adminMetadata ?? {}) as Record<string, unknown>;
  const evidence = (payload.evidence ?? {}) as {
    documentType?: string;
    coversSemesters?: number[];
    subjectCodes?: string[];
  };
  const streamLevel = ["course_structure", "complete_curriculum", "branch_syllabus"].includes(
    String(evidence.documentType),
  );
  const detectedSemesters = Array.isArray(evidence.coversSemesters) ? evidence.coversSemesters : [];
  // Evidence wins over the discovery context: we do not claim a subject or
  // semester the document itself contradicts.
  const fallbackSemester = streamLevel && detectedSemesters.length ? detectedSemesters[0] : context.semester;
  const kindLabel =
    context.kind === "notes"
      ? "Notes"
      : context.kind === "pyq"
        ? "Previous Year Papers"
        : context.kind === "solved-papers"
          ? "Solved Papers"
          : context.kind === "question-bank"
            ? "Question Bank"
            : context.kind === "lab-manual"
              ? "Lab Manual"
              : "Syllabus";
  // Never label a document with the subject the discovery query happened to
  // mention: an AKTU VLSI syllabus collected during a "Data Structures" run was
  // published as "Data Structures — Syllabus". When the document does not state
  // its own title, use the publisher's filename, which is real evidence.
  const evidenceName =
    (typeof payload.suggestedName === "string" && payload.suggestedName.trim()) ||
    sourceFilenameFromUrl(payload.finalUrl) ||
    (typeof payload.originalFilename === "string" ? payload.originalFilename : null);
  const evidenceTitle = evidenceName ? evidenceName.replace(/\.pdf$/i, "").replace(/_/g, " ").trim() : null;
  const fallbackTitle = streamLevel
    ? evidenceTitle ||
      `${context.branchSlug ?? context.programmeSlug ?? "Programme"} — course structure (${typeof ai.academicYear === "string" ? ai.academicYear : "scheme"})`
    : evidenceTitle || `${context.subjectName} — ${kindLabel}`;
  const metadata = {
    title: (approved.title as string) || (typeof ai.title === "string" && ai.title) || fallbackTitle,
    // True when the title is the publisher's filename rather than a subject
    // claim; the review queue shows it so an administrator can correct it.
    titleFromFilename: !((approved.title as string) || (typeof ai.title === "string" && ai.title)),
    subjectName: (approved.subjectName as string) || (typeof ai.subject === "string" && ai.subject) || context.subjectName,
    subjectCode:
      streamLevel
        ? null
        : (approved.subjectCode as string) ||
          (typeof ai.subjectCode === "string" && ai.subjectCode) ||
          (typeof payload.subjectCode === "string" && payload.subjectCode) ||
          null,
    semester: (approved.semester as number) || (typeof ai.semester === "number" && ai.semester) || fallbackSemester,
    programme: (approved.programme as string) || (typeof ai.programme === "string" && ai.programme) || context.programmeSlug,
    branch: (approved.branch as string) || (typeof ai.branch === "string" && ai.branch) || context.branchSlug,
    kind:
      (approved.kind as string) ||
      (typeof ai.resourceKind === "string" && ai.resourceKind) ||
      (streamLevel ? "course_structure" : (typeof ai.kind === "string" && ai.kind) || context.kind),
    academicYear:
      (approved.academicYear as string) ||
      (typeof ai.academicYear === "string" && ai.academicYear) ||
      (payload.academicYear !== undefined && payload.academicYear !== null ? String(payload.academicYear) : null),
    filename: (approved.filename as string) || (payload.suggestedName as string) || "syllabus.pdf",
    confidence:
      typeof approved.confidence === "number"
        ? approved.confidence
        : typeof ai.confidence === "number"
          ? ai.confidence
          : typeof payload.confidence === "number"
            ? payload.confidence
            : 0.5,
    aiNotes: typeof ai.notes === "string" ? ai.notes : "",
    aiSkipped: payload.aiSkipped === true,
    documentType: evidence.documentType ?? null,
    coversSemesters: detectedSemesters,
  };

  // The filename, the published category and the metadata must agree. A document
  // whose text says "question paper" is filed under Previous Year Papers even if
  // the job was queued as a syllabus; an unclassified document keeps its request.
  const resolvedKind = typeof metadata.kind === "string" ? metadata.kind : context.kind;
  const alignment = KIND_CATEGORY[resolvedKind]
    ? { kind: resolvedKind, categorySlug: await categoryForKind(resolvedKind) }
    : {};

  await updatePayload(job.id, { metadata, ...alignment });
  await setJobStage(job.id, "awaiting_approval", { state: "awaiting_approval", progress: 92 });

  // A document only reaches `verified` when nothing about it contradicts the
  // metadata. Low confidence, a scan with no text layer, a semester mismatch or
  // an unclassified document all mean "a human decides" — never "reject".
  const settings = await getSettings();
  const threshold = Math.max(0, Math.min(1, Number(settings.ai_review_threshold ?? 0.45)));
  const confidence = Number(metadata.confidence ?? 0);
  const filedSemester = Number(metadata.semester);
  const reasons: string[] = [];
  if (confidence < threshold) {
    reasons.push(
      `Classification confidence ${Math.round(confidence * 100)}% is below the ${Math.round(threshold * 100)}% review threshold.`,
    );
  }
  if (payload.scannedLikely === true) {
    reasons.push("The document has no usable text layer (likely a scan), so its classification could not be checked automatically.");
  }
  if (detectedSemesters.length > 0 && !detectedSemesters.includes(filedSemester)) {
    reasons.push(`The PDF covers semester(s) ${detectedSemesters.join(", ")} but the job is filed against semester ${filedSemester}.`);
  }
  if (!evidence.documentType || evidence.documentType === "unknown") {
    reasons.push("The document type could not be determined from its contents.");
  }

  // Verification (Phase 1) speaks through the same review reasons, so a human
  // sees the trust band and the veto-free concerns in one place.
  const verification = payload.verification as
    | { decision?: string; trust?: number; reasons?: string[] }
    | undefined;
  if (verification?.decision === "full_review" && Array.isArray(verification.reasons)) {
    reasons.push(
      `Document verification scored ${verification.trust ?? 0}/100: ${verification.reasons.slice(0, 3).join(" ")}`,
    );
  }

  if (reasons.length) {
    await applyOutcome(job.id, "awaiting_review", `Needs a human decision: ${reasons.join(" ")}`, {
      level: "warn",
      detail: { confidence, threshold, scanned: payload.scannedLikely === true },
    });
  } else {
    await applyOutcome(job.id, "verified", "Processed and verified against the document; waiting for administrator approval.", {
      detail: { confidence, threshold },
    });
  }

  // A document password is only needed while reading the file. Do not keep it
  // in the job payload after processing.
  await dropPayloadKeys(job.id, ["pdfPassword"]);
}

async function uploading(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  if (!job.asset_id) throw new Error("Job has no asset to upload.");
  const version = await one<{ storage_key: string; size_bytes: number }>(
    `SELECT storage_key, size_bytes FROM document_versions WHERE asset_id = ? ORDER BY kind='optimized' DESC LIMIT 1`,
    [job.asset_id],
  );
  if (!version) throw new Error("No stored version found for this asset.");

  const bytes = await storage().get(version.storage_key);
  const name = String((payload.metadata as Record<string, unknown> | undefined)?.filename ?? "document.pdf");
  const served = await storePdfBuffer(bytes, name);
  await updatePayload(job.id, { servedKey: served.storageKey, servedSize: served.sizeBytes });
  await advanceJob(job.id, { progress: progressFor("indexing"), message: "Serving copy written to the site file store." });
}

async function uniqueSlug(base: string): Promise<string> {
  const clean = slugify(base) || "document";
  let candidate = clean;
  let suffix = 1;
  while (await one("SELECT id FROM resources WHERE slug = ?", [candidate])) {
    suffix += 1;
    candidate = `${clean}-${suffix}`;
  }
  return candidate;
}

async function indexing(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const context = requireContext(payload);
  const metadata = (payload.metadata ?? {}) as Record<string, unknown>;

  const subject = await one<{
    id: string;
    university_id: string;
    programme_id: string;
    branch_id: string | null;
    semester: number;
    name: string;
    code: string | null;
  }>("SELECT id, university_id, programme_id, branch_id, semester, name, code FROM subjects WHERE id = ?", [
    context.subjectId,
  ]);
  if (!subject) throw new Error("The linked subject no longer exists.");

  // The category follows the resource type the job was created for, so a PYQ
  // collection publishes under Previous Year Papers instead of Syllabus.
  const requestedCategory = typeof payload.categorySlug === "string" ? payload.categorySlug : "syllabus";
  const category =
    await one<{ id: string }>("SELECT id FROM categories WHERE slug = ?", [requestedCategory]) ??
    await one<{ id: string }>("SELECT id FROM categories WHERE slug = 'syllabus'");
  if (!category) throw new Error("The syllabus category is missing.");

  const existing = await one<{ id: string }>("SELECT id FROM resources WHERE id = ?", [job.published_resource_id ?? ""]);
  let resourceId = existing?.id;

  if (!resourceId) {
    resourceId = randomUUID();
    const title = String(metadata.title ?? `${subject.name} — Syllabus`);
    await run(
      `INSERT INTO resources (id, slug, title, description, subject_id, category_id, university_id, programme_id,
         branch_id, semester, session, status, contributor_name, uploaded_by, is_sample)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, NULL, 0)`,
      [
        resourceId,
        await uniqueSlug(title),
        title,
        `Acquired from ${String(payload.finalUrl ?? "an external source")} and reviewed by an administrator.`,
        subject.id,
        category.id,
        subject.university_id,
        subject.programme_id,
        subject.branch_id,
        subject.semester,
        String(metadata.academicYear ?? payload.academicYear ?? "") || null,
        "FreeResources acquisition",
      ],
    );
    await run("UPDATE ingestion_jobs SET published_resource_id = ? WHERE id = ?", [resourceId, job.id]);
  }

  const servedKey = typeof payload.servedKey === "string" ? payload.servedKey : null;
  if (servedKey) {
    const already = await one<{ id: string }>("SELECT id FROM resource_files WHERE resource_id = ? AND storage_key = ?", [
      resourceId,
      servedKey,
    ]);
    if (!already) {
      await run(
        `INSERT INTO resource_files (id, resource_id, storage_key, original_name, mime_type, size_bytes, label, is_primary)
         VALUES (?, ?, ?, ?, 'application/pdf', ?, 'Acquisition copy', 1)`,
        [
          randomUUID(),
          resourceId,
          servedKey,
          String(metadata.filename ?? "document.pdf"),
          Number(payload.servedSize ?? 0),
        ],
      );
    }
  }

  await advanceJob(job.id, { progress: progressFor("publishing"), message: "Indexed against the canonical subject." });
}

export function parseUnits(text: string): { unitNo: number; title: string | null; topics: string }[] {
  if (!text) return [];
  const units: { unitNo: number; title: string | null; topics: string }[] = [];
  const regex = /UNIT\s*[-–:]?\s*(I{1,3}V?|IV|V|VI{0,3}|\d{1,2})\b([\s\S]{0,1600}?)(?=UNIT\s*[-–:]?\s*(?:I{1,3}V?|IV|V|VI{0,3}|\d{1,2})\b|$)/gi;
  const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };

  for (const match of text.matchAll(regex)) {
    const raw = match[1].toUpperCase();
    const unitNo = /^\d+$/.test(raw) ? Number(raw) : roman[raw] ?? 0;
    if (!unitNo || units.some((unit) => unit.unitNo === unitNo)) continue;
    const body = match[2].replace(/\s+/g, " ").trim();
    if (body.length < 20) continue;
    const [firstLine] = body.split(/[:.-]\s/);
    units.push({
      unitNo,
      title: firstLine && firstLine.length <= 90 ? firstLine : null,
      topics: body.slice(0, 1200),
    });
  }
  return units.sort((a, b) => a.unitNo - b.unitNo);
}

async function publishing(job: JobRecord): Promise<void> {
  const payload = parsePayload(job);
  const context = requireContext(payload);
  const metadata = (payload.metadata ?? {}) as Record<string, unknown>;
  if (!job.published_resource_id) throw new Error("The draft resource record is missing.");

  const requestedUnit = Number((payload as Record<string, unknown>).unitNo);
  const unitNo = Number.isInteger(requestedUnit) && requestedUnit >= 1 && requestedUnit <= 12 ? requestedUnit : null;

  await run(
    `UPDATE resources
        SET status = 'published', published_at = datetime('now'), updated_at = datetime('now'),
            content_origin = COALESCE(content_origin, 'external-collected'),
            verification_status = 'verified',
            unit_no = COALESCE(unit_no, ?)
      WHERE id = ?`,
    [unitNo, job.published_resource_id],
  );

  // End-to-end verification: a published acquisition has to be discoverable in
  // the catalogue the subject pages render, otherwise a student never sees it.
  try {
    const { getSubjectCatalogue } = await import("../catalogue");
    const subjectRow = await one<{ slug: string }>("SELECT slug FROM subjects WHERE id = ?", [context.subjectId]);
    if (subjectRow) {
      const catalogue = await getSubjectCatalogue(subjectRow.slug);
      const visible = catalogue?.items.some((item) => item.id === job.published_resource_id);
      if (!visible) {
        await recordEvent(
          job.id,
          "publishing",
          "running",
          "Published record is not visible in the public catalogue.",
          "warn",
        );
      }
    }
  } catch (error) {
    await recordEvent(
      job.id,
      "publishing",
      "running",
      `Catalogue verification failed: ${error instanceof Error ? error.message : "unknown error"}`,
      "warn",
    );
  }

  if (context.curriculumId) {
    const stored = job.asset_id
      ? await one<{ text_content: string | null; page_count: number | null }>(
          "SELECT text_content, page_count FROM document_assets WHERE id = ?",
          [job.asset_id],
        )
      : undefined;
    const pageCount = stored?.page_count ?? 0;
    // Unit headings only belong to one subject when the document is a
    // single-subject syllabus. A 100-page stream course-structure PDF would
    // otherwise scatter unrelated headings across one subject record, so its
    // units wait for an administrator instead of being invented.
    const autoUnits = pageCount > 0 && pageCount <= 12 ? parseUnits(stored?.text_content ?? "") : [];
    const versionStatus = autoUnits.length > 0 || pageCount <= 12 ? "verified" : "in_review";
    // One verified version per source document. A replacement document creates a
    // new version and leaves the previous one intact as history.
    const existing = await one<{ id: string }>(
      "SELECT id FROM syllabus_versions WHERE source_asset_id = ? LIMIT 1",
      [job.asset_id],
    );
    let versionId = existing?.id;
    if (!versionId) {
      versionId = randomUUID();
      await run(
        `INSERT INTO syllabus_versions (id, curriculum_id, subject_id, version_label, academic_year, regulation,
           status, source_asset_id, confidence, verified_by, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        [
          versionId,
          context.curriculumId,
          context.subjectId,
          String(metadata.academicYear ?? payload.academicYear ?? "Unlabelled version"),
          typeof metadata.academicYear === "string" ? metadata.academicYear : null,
          context.programmeSlug.toUpperCase(),
          versionStatus,
          job.asset_id,
          typeof metadata.confidence === "number" ? metadata.confidence : null,
          job.approved_by,
        ],
      );

      if (versionStatus === "in_review") {
        await recordEvent(
          job.id,
          "publishing",
          "running",
          `Multi-subject document (${pageCount} pages): units were not auto-attached. Review the subject mapping and enter units before these are shown as verified.`,
          "warn",
        );
      }
      for (const unit of autoUnits) {
        await run(
          `INSERT INTO syllabus_units (id, syllabus_version_id, subject_id, unit_no, title, topics, page_ref)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [randomUUID(), versionId, context.subjectId, unit.unitNo, unit.title, unit.topics, null],
        );
      }
    }
  }

  await run(
    `UPDATE ingestion_jobs SET state='completed', stage='completed', progress=100, completed_at=datetime('now'),
        lease_owner=NULL, lease_expires_at=NULL, updated_at=datetime('now') WHERE id = ?`,
    [job.id],
  );
  await recordEvent(job.id, "completed", "completed", "Document published to the public library.", "info", {
    resourceId: job.published_resource_id,
  });
}

/* --------------------------------------------------------------- dispatcher */

export async function processJob(jobId: string): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) return;

  const runStage = async (): Promise<void> => {
    switch (job.stage as Stage) {
      case "selected":
        await advanceJob(job.id, { progress: progressFor("downloading"), message: "Candidate accepted by an administrator." });
        return;
      case "downloading":
        return await downloading(job);
      case "verifying":
        return await verifying(job);
      case "validating":
        return await validating(job);
      case "safety_check":
        return await safetyCheck(job);
      case "text_extraction":
        return await textExtraction(job);
      case "ai_classification":
        return await aiClassification(job);
      case "duplicate_check":
        return await duplicateCheck(job);
      case "optimization":
        return await optimization(job);
      case "naming":
        return await naming(job);
      case "metadata":
        return await metadata(job);
      case "uploading":
        return await uploading(job);
      case "indexing":
        return await indexing(job);
      case "publishing":
        return await publishing(job);
      case "awaiting_approval":
        await setJobState(job.id, "awaiting_approval", "Waiting for administrator approval.");
        return;
      case "awaiting_selection":
        await setJobState(job.id, "needs_review", "Waiting for an administrator to select this candidate.");
        return;
      default: {
        const next = Math.min(stageIndex(job.stage as Stage) + 1, STAGES.length - 1);
        await advanceJob(job.id, { progress: progressFor(STAGES[next]), message: "Stage recorded." });
      }
    }
  };

  try {
    await runStage();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Stage failed.";
    if (error instanceof FetchBlocked) {
      const outcome = outcomeForFetchFailure(error.reason);
      const retryable = isRetryableFetchFailure(error.reason);
      if (retryable && job.attempt < job.max_attempts) {
        // Record what happened without ending the job: the durable queue still
        // schedules the next attempt with backoff.
        await run(
          `UPDATE ingestion_jobs SET outcome=?, outcome_detail=?, retryable=1, updated_at=datetime('now') WHERE id=?`,
          [outcome, JSON.stringify({ reason: error.reason, recovery: OUTCOME_RECOVERY[outcome] }), job.id],
        );
        await failJob(job.id, message, true);
        return;
      }
      await applyOutcome(job.id, outcome, message, { reason: error.reason, retryable: false, level: "error" });
      return;
    }
    await failJob(job.id, message, true);
  }
}

/** Administrator approval: jump to uploading and let the worker finish. */
export async function approveJob(jobId: string, userId: string, overrides: Record<string, unknown> = {}): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) throw new Error("Job not found.");
  if (!["awaiting_approval", "needs_review"].includes(job.state)) {
    throw new Error("Only documents awaiting approval or review can be approved.");
  }
  if (job.stage !== "awaiting_approval") {
    throw new Error("This document has not finished processing and cannot be approved yet.");
  }

  const payload = parsePayload(job);
  if (Object.keys(overrides).length) {
    const clean = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined && value !== ""),
    );
    // The metadata stage already ran, so an approval-time edit must also update
    // the effective metadata that publishing reads — not just the admin layer.
    await updatePayload(jobId, {
      adminMetadata: { ...((payload.adminMetadata as object) ?? {}), ...clean },
      metadata: { ...((payload.metadata as Record<string, unknown>) ?? {}), ...clean },
    });
  }
  await run(
    `UPDATE ingestion_jobs SET stage='uploading', state='queued', progress=94, approved_by=?,
        outcome=NULL, outcome_detail=NULL, retryable=NULL,
        next_run_at=datetime('now'), lease_owner=NULL, lease_expires_at=NULL, updated_at=datetime('now')
      WHERE id=?`,
    [userId, jobId],
  );
  await recordEvent(jobId, "uploading", "queued", "Approved by an administrator; completing storage and publication.");
}

export async function rejectJob(jobId: string, userId: string, reason: string): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) throw new Error("Job not found.");
  await run(
    `UPDATE ingestion_jobs SET last_error=?, approved_by=?, lease_owner=NULL,
        lease_expires_at=NULL, updated_at=datetime('now') WHERE id=?`,
    [reason.slice(0, 500), userId, jobId],
  );
  // Rejection is an outcome, not a silent state change: the pipeline list has to
  // show why the document stopped, next to the other distinct outcomes.
  await applyOutcome(jobId, "rejected", `Rejected by an administrator: ${reason}`, {
    reason,
    level: "warn",
    detail: { rejectedBy: userId },
  });
}

export async function unpublishResource(jobId: string, userId: string): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) throw new Error("Job not found.");
  if (!job.published_resource_id) throw new Error("This job has no published resource.");
  await run("UPDATE resources SET status='draft', published_at=NULL, updated_at=datetime('now') WHERE id = ?", [
    job.published_resource_id,
  ]);
  await recordEvent(jobId, job.stage, "paused", `Unpublished by administrator ${userId}.`);
}

export async function documentListForCurriculum(curriculumId: string) {
  return await all<{ id: string; filename: string; size_bytes: number }>(
    `SELECT a.id, a.original_filename AS filename, a.size_bytes
       FROM syllabus_versions sv JOIN document_assets a ON a.id=sv.source_asset_id
      WHERE sv.curriculum_id = ?`,
    [curriculumId],
  );
}

/* -------------------------------------------------- manual import & recovery */

const KIND_CATEGORY: Record<string, string[]> = {
  syllabus: ["syllabus"],
  notes: ["digital-notes", "unit-wise-notes", "handwritten-notes"],
  pyq: ["previous-year-papers"],
  "solved-papers": ["previous-year-papers"],
  "question-bank": ["question-bank"],
  "lab-manual": ["lab-manual", "practical-files"],
};

async function categoryForKind(kind: string): Promise<string> {
  const candidates = KIND_CATEGORY[kind] ?? ["syllabus"];
  for (const slug of candidates) {
    if (await one<{ id: string }>("SELECT id FROM categories WHERE slug = ?", [slug])) return slug;
  }
  return "syllabus";
}

async function subjectContext(subjectId: string) {
  const subject = await one<{
    id: string;
    name: string;
    code: string | null;
    semester: number;
    programme_slug: string;
    branch_slug: string | null;
    university_slug: string;
    curriculum_id: string | null;
  }>(
    `SELECT s.id, s.name, s.code, s.semester, p.slug AS programme_slug, b.slug AS branch_slug,
            u.slug AS university_slug,
            (SELECT cu.id FROM curricula cu WHERE cu.university_id=s.university_id
               AND cu.programme_id=s.programme_id AND IFNULL(cu.branch_id,'')=IFNULL(s.branch_id,'') LIMIT 1) AS curriculum_id
       FROM subjects s JOIN universities u ON u.id=s.university_id
       JOIN programmes p ON p.id=s.programme_id LEFT JOIN branches b ON b.id=s.branch_id
      WHERE s.id = ?`,
    [subjectId],
  );
  if (!subject) throw new Error("That subject no longer exists.");
  return subject;
}

export type ManualUploadInput = {
  bytes: Buffer;
  filename: string;
  subjectId: string;
  kind?: string;
  /** Original page the file came from, for attribution. */
  sourceUrl?: string | null;
  note?: string | null;
  userId: string;
};

/**
 * Imports a file an administrator already has on disk.
 *
 * A manual upload never touches the network, so robots.txt — which constrains
 * automated crawling — cannot block it. Attribution and the original source URL
 * are kept with the asset.
 */
export async function startManualUpload(input: ManualUploadInput): Promise<{ jobId: string }> {
  if (!input.bytes.byteLength) throw new Error("The uploaded file is empty.");
  const settings = await getSettings();
  const maxBytes = Math.max(1, Number(settings.max_download_mb)) * 1024 * 1024;
  if (input.bytes.byteLength > maxBytes) {
    throw new Error(`The upload is larger than the ${Math.round(maxBytes / 1024 / 1024)} MB limit.`);
  }
  const subject = await subjectContext(input.subjectId);
  const kind = input.kind && KIND_CATEGORY[input.kind] ? input.kind : "syllabus";
  const filename = input.filename.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 200) || "document.pdf";
  const stagedKey = `staging/manual-${randomUUID()}.pdf`;
  await storage().put(stagedKey, input.bytes);

  const jobId = await createJob({
    stage: "validating",
    payload: {
      subjectId: subject.id,
      subjectName: subject.name,
      subjectCode: subject.code,
      semester: subject.semester,
      universitySlug: subject.university_slug,
      programmeSlug: subject.programme_slug,
      branchSlug: subject.branch_slug,
      curriculumId: subject.curriculum_id,
      kind,
      categorySlug: await categoryForKind(kind),
      confidence: 1,
      importMode: "manual_upload",
      importMethod: "manual_upload",
      stagedKey,
      sha256: sha256(input.bytes),
      sizeBytes: input.bytes.byteLength,
      originalFilename: filename,
      sourceUrl: input.sourceUrl?.trim() || null,
      finalUrl: input.sourceUrl?.trim() || null,
      rights: "Uploaded by an administrator; original source attributed where provided",
      manualNote: input.note?.slice(0, 1000) ?? null,
      importedBy: input.userId,
    },
  });
  await recordEvent(
    jobId,
    "validating",
    "queued",
    input.sourceUrl
      ? `Manual upload "${filename}" queued. Original source: ${input.sourceUrl}`
      : `Manual upload "${filename}" queued by an administrator.`,
    "info",
    { importMethod: "manual_upload", filename, sourceUrl: input.sourceUrl ?? null },
  );
  return { jobId };
}

/** Supplies an authorized password for an encrypted PDF and re-runs validation. */
export async function supplyPdfPassword(jobId: string, password: string): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) throw new Error("Job not found.");
  if (!password) throw new Error("Enter the document password.");
  if (!["needs_review", "failed", "awaiting_approval"].includes(job.state)) {
    throw new Error("Only a document waiting for review can be unlocked.");
  }
  await updatePayload(jobId, { pdfPassword: password });
  await run(
    `UPDATE ingestion_jobs SET stage='validating', state='queued', attempt=0, outcome=NULL,
        outcome_detail=NULL, retryable=NULL, last_error=NULL, next_run_at=datetime('now'),
        lease_owner=NULL, lease_expires_at=NULL, updated_at=datetime('now') WHERE id=?`,
    [jobId],
  );
  await recordEvent(jobId, "validating", "queued", "Document password supplied by an administrator; re-checking the encrypted PDF.");
}

/**
 * Quarantines a document so it is held for review and can never be published by
 * accident. Quarantine is deliberately not approval, retry or rejection.
 */
export async function quarantineJob(jobId: string, userId: string, reason: string): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) throw new Error("Job not found.");
  await run(
    `UPDATE ingestion_jobs SET stage='awaiting_approval', state='needs_review', lease_owner=NULL,
        lease_expires_at=NULL, updated_at=datetime('now') WHERE id=?`,
    [jobId],
  );
  await applyOutcome(jobId, "quarantined", `Quarantined by an administrator: ${reason}`, {
    reason,
    level: "warn",
    detail: { quarantinedBy: userId },
  });
}

/** Moves a job into the human review queue at the approval stage. */
export async function moveToReview(jobId: string, userId: string, reason: string): Promise<void> {
  const job = await getJobRecord(jobId);
  if (!job) throw new Error("Job not found.");
  if (job.state === "completed") throw new Error("Published documents cannot be moved back to review; unpublish first.");
  await run(
    `UPDATE ingestion_jobs SET stage='awaiting_approval', state='needs_review', lease_owner=NULL,
        lease_expires_at=NULL, updated_at=datetime('now') WHERE id=?`,
    [jobId],
  );
  await applyOutcome(jobId, "awaiting_review", `Moved to review by an administrator: ${reason}`, {
    level: "warn",
    detail: { movedBy: userId },
  });
}

/** Bulk retry. Skips completed jobs instead of failing the whole batch. */
export async function retryJobs(jobIds: string[]): Promise<{ retried: number; skipped: number }> {
  let retried = 0;
  let skipped = 0;
  for (const jobId of [...new Set(jobIds.filter(Boolean))]) {
    try {
      await retryJob(jobId, "Bulk retry requested by an administrator.");
      retried += 1;
    } catch {
      skipped += 1;
    }
  }
  return { retried, skipped };
}

export type { JobState };
