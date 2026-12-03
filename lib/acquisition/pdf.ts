import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { PDFDocument } from "pdf-lib";

import { COMPRESSION_PROFILES, type CompressionProfile } from "./types";

/**
 * PDF inspection, text analysis, OCR detection and repair.
 *
 * Validation is evidence-based: the container signature, the structural parse,
 * the encryption dictionary, the trailing %%EOF marker and the per-page text
 * layer are inspected separately. A missing text layer means "scan", never
 * "invalid"; an encrypted file means "locked", never "corrupt".
 *
 * Repair always produces a derivative. The original bytes are never modified or
 * replaced by this module.
 */

export type PdfContainer = "pdf" | "html" | "unknown";

export type ContainerSniff = {
  container: PdfContainer;
  /** Offset of the %PDF- signature within the first 1 KB. */
  signatureOffset: number | null;
  /** True when the file ends with %%EOF (truncated transfers usually do not). */
  hasEof: boolean;
  sizeBytes: number;
};

const PDF_SIGNATURE = "%PDF-";

export function sniffContainer(bytes: Buffer): ContainerSniff {
  const head = bytes.subarray(0, Math.min(bytes.length, 1024)).toString("latin1");
  const offset = head.indexOf(PDF_SIGNATURE);
  const markup = bytes
    .subarray(0, Math.min(bytes.length, 4096))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();
  const html =
    markup.startsWith("<!doctype html") ||
    markup.startsWith("<html") ||
    markup.startsWith("<?xml") && markup.includes("<html") ||
    /<head[\s>]|<body[\s>]/.test(markup.slice(0, 1500));
  const tail = bytes.subarray(Math.max(0, bytes.length - 8192)).toString("latin1");
  return {
    container: offset >= 0 ? "pdf" : html ? "html" : "unknown",
    signatureOffset: offset >= 0 ? offset : null,
    hasEof: tail.includes("%%EOF"),
    sizeBytes: bytes.length,
  };
}

export type PdfInspection = {
  valid: boolean;
  pageCount: number | null;
  encrypted: boolean;
  /** Encrypted with a user password: structure is visible, content is not. */
  needsPassword: boolean;
  riskyMarkers: string[];
  reason?: string;
  /** True when a structural repair is worth attempting. */
  recoverable: boolean;
  truncated: boolean;
  htmlDetected: boolean;
  container: PdfContainer;
  signatureOffset: number | null;
};

export function sha256(bytes: Buffer): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

const RISKY_MARKERS = ["/JavaScript", "/JS", "/Launch", "/OpenAction", "/EmbeddedFile", "/RichMedia", "/URI"];
const BENIGN_MARKERS = new Set(["/URI"]);

/** PDF parsers report truncated or broken xref tables in many ways. */
const REPAIRABLE_MESSAGE =
  /invalid pdf structure|expected|unexpected end|could not find|no pdf header|bad xref|xref|trailer|startxref|damaged|corrupt|object stream|missing/i;

export async function inspectPdf(bytes: Buffer): Promise<PdfInspection> {
  const sniff = sniffContainer(bytes);
  if (sniff.container === "html") {
    return {
      valid: false,
      pageCount: null,
      encrypted: false,
      needsPassword: false,
      riskyMarkers: [],
      reason: "The source returned an HTML web page, not a PDF document.",
      recoverable: false,
      truncated: false,
      htmlDetected: true,
      container: "html",
      signatureOffset: null,
    };
  }
  if (sniff.container !== "pdf") {
    return {
      valid: false,
      pageCount: null,
      encrypted: false,
      needsPassword: false,
      riskyMarkers: [],
      reason: "The file has no PDF signature within its first 1024 bytes.",
      recoverable: false,
      truncated: false,
      htmlDetected: false,
      container: "unknown",
      signatureOffset: null,
    };
  }

  const latin = bytes.subarray(0, Math.min(bytes.length, 4_000_000)).toString("latin1");
  const riskyMarkers = RISKY_MARKERS.filter((marker) => latin.includes(marker));
  const declaresEncryption = /\/Encrypt\s/.test(latin);

  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return {
      valid: true,
      pageCount: doc.getPageCount(),
      encrypted: doc.isEncrypted || declaresEncryption,
      needsPassword: doc.isEncrypted || declaresEncryption,
      riskyMarkers,
      recoverable: false,
      truncated: !sniff.hasEof,
      htmlDetected: false,
      container: "pdf",
      signatureOffset: sniff.signatureOffset,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unreadable PDF.";
    const truncated = !sniff.hasEof;
    // An encrypted PDF that pdf-lib cannot enumerate is still a real document;
    // it must be parked for a password, not reported as corrupt.
    if (declaresEncryption) {
      return {
        valid: false,
        pageCount: null,
        encrypted: true,
        needsPassword: true,
        riskyMarkers,
        reason: "The PDF is encrypted and requires a password before its pages can be read.",
        recoverable: false,
        truncated,
        htmlDetected: false,
        container: "pdf",
        signatureOffset: sniff.signatureOffset,
      };
    }
    return {
      valid: false,
      pageCount: null,
      encrypted: false,
      needsPassword: false,
      riskyMarkers,
      reason: message,
      recoverable: truncated || REPAIRABLE_MESSAGE.test(message),
      truncated,
      htmlDetected: false,
      container: "pdf",
      signatureOffset: sniff.signatureOffset,
    };
  }
}

export function hasBlockingMarkers(markers: string[]): string[] {
  return markers.filter((marker) => !BENIGN_MARKERS.has(marker));
}

/* ----------------------------------------------------------------- pdf.js */

type PdfjsTextItem = { str?: string };
type PdfjsPage = { getTextContent(): Promise<{ items: PdfjsTextItem[] }> };
type PdfjsDocument = { numPages: number; getPage(n: number): Promise<PdfjsPage>; destroy(): Promise<void> };
type PdfjsModule = {
  getDocument(options: Record<string, unknown>): {
    promise: Promise<PdfjsDocument>;
    destroy(): Promise<void>;
  };
};

export type TextAnalysis = {
  text: string;
  pageCount: number;
  /** Pages that yielded a non-trivial text layer. */
  textPages: number;
  emptyPages: number;
  /** Most pages have no text layer: almost certainly a scan. */
  scannedLikely: boolean;
  error?: string;
};

/**
 * Extracts text and per-page statistics. A page counts as "with text" at 20
 * characters, which filters out stray page numbers while keeping short scans
 * classified correctly.
 */
export async function analyseText(
  bytes: Buffer,
  options: { maxPages?: number; maxChars?: number; password?: string } = {},
): Promise<TextAnalysis> {
  const maxPages = options.maxPages ?? 120;
  const maxChars = options.maxChars ?? 200_000;
  const modulePath = "pdfjs-dist/legacy/build/pdf.mjs";
  const pdfjs = (await import(/* webpackIgnore: true */ modulePath)) as PdfjsModule;
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    ...(options.password ? { password: options.password } : {}),
  });
  let doc: PdfjsDocument;
  try {
    doc = await loadingTask.promise;
  } catch (error) {
    await loadingTask.destroy().catch(() => undefined);
    const message = error instanceof Error ? error.message : String(error);
    const needsPassword = /password/i.test(message);
    return {
      text: "",
      pageCount: 0,
      textPages: 0,
      emptyPages: 0,
      scannedLikely: false,
      error: needsPassword ? "The PDF is password-protected; supply the password to read it." : message,
    };
  }

  try {
    const pages = Math.min(doc.numPages, maxPages);
    const parts: string[] = [];
    let total = 0;
    let textPages = 0;
    for (let pageNo = 1; pageNo <= pages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text.length >= 20) textPages += 1;
      if (!text) continue;
      parts.push(`[page ${pageNo}] ${text}`);
      total += text.length;
      if (total >= maxChars) break;
    }
    const scannedLikely = pages > 0 && textPages / pages < 0.25;
    return {
      text: parts.join("\n").slice(0, maxChars),
      pageCount: doc.numPages,
      textPages,
      emptyPages: Math.max(0, pages - textPages),
      scannedLikely,
    };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/** Backwards-compatible text-only helper. */
export async function extractText(bytes: Buffer, maxPages = 120, maxChars = 200_000): Promise<string> {
  const result = await analyseText(bytes, { maxPages, maxChars });
  if (result.error) throw new Error(result.error);
  return result.text;
}

/* -------------------------------------------------------------------- OCR */

export type OcrAvailability = {
  available: boolean;
  engines: string[];
  note: string;
};

let ocrCache: OcrAvailability | null = null;

function binaryWorks(binary: string): boolean {
  try {
    const result = spawnSync(binary, ["--version"], { timeout: 8_000, encoding: "utf8" });
    return result.status === 0;
  } catch {
    return false;
  }
}

/** Detects local OCR engines. Missing OCR never makes a scan invalid. */
export function ocrAvailability(): OcrAvailability {
  if (ocrCache) return ocrCache;
  const engines: string[] = [];
  if (process.env.ACQUISITION_OCR === "0") {
    ocrCache = { available: false, engines: [], note: "OCR is disabled by ACQUISITION_OCR=0." };
    return ocrCache;
  }
  for (const candidate of ["ocrmypdf", "tesseract"]) {
    if (binaryWorks(candidate)) engines.push(candidate);
  }
  ocrCache = engines.length
    ? {
        available: true,
        engines,
        note: `Local OCR is available (${engines.join(", ")}). Scanned documents can be read without a text layer.`,
      }
    : {
        available: false,
        engines: [],
        note: "No OCR engine is installed (tesseract/ocrmypdf). Scanned PDFs are accepted and sent to human review with a scan flag instead of being rejected.",
      };
  return ocrCache;
}

/* -------------------------------------------------------------- ghostscript */

let gsChecked = false;
let gsBinary: string | null = null;

export function ghostscriptBinary(): string | null {
  if (gsChecked) return gsBinary;
  gsChecked = true;
  const candidates = ["gs", "gswin64c", "gswin32c"];
  if (process.env.GHOSTSCRIPT_BIN) candidates.unshift(process.env.GHOSTSCRIPT_BIN);
  // Project-local install used in development (see scripts/install-ghostscript.ps1).
  candidates.push(
    path.join(process.cwd(), ".tools", "gs", "bin", "gswin64c.exe"),
    "C:\\Program Files\\gs\\bin\\gswin64c.exe",
  );
  for (const candidate of candidates) {
    try {
      if (candidate.includes("\\") && !fs.existsSync(candidate)) continue;
      const result = spawnSync(candidate, ["--version"], { timeout: 10_000, encoding: "utf8" });
      if (result.status === 0) {
        gsBinary = candidate;
        break;
      }
    } catch {
      // Try the next candidate.
    }
  }
  return gsBinary;
}

export type RepairResult =
  | {
      status: "repaired";
      method: "ghostscript";
      bytes: Buffer;
      sizeBytes: number;
      pageCount: number;
      originalPageCount: number | null;
      notes: string;
    }
  | {
      status: "unavailable" | "failed";
      method: "ghostscript";
      reason: string;
      originalPageCount: number | null;
    };

/**
 * Rebuilds a damaged PDF with Ghostscript's `pdfwrite` device.
 *
 * The result is a *derivative*: the caller stores it alongside the untouched
 * original and records both. It is only accepted when it opens, has the same
 * number of pages as the original (when that was known) and is non-empty.
 */
export async function repairPdf(
  input: Buffer,
  options: { originalPageCount?: number | null } = {},
): Promise<RepairResult> {
  const originalPageCount = options.originalPageCount ?? null;
  // Ghostscript will happily interpret arbitrary bytes as PostScript and emit a
  // "PDF" from them. A web page must never be converted into a document, so
  // only files that already carry a PDF signature are eligible for repair.
  if (sniffContainer(input).container !== "pdf") {
    return {
      status: "failed",
      method: "ghostscript",
      reason: "The file is not a PDF, so it cannot be rebuilt as one.",
      originalPageCount,
    };
  }
  const binary = ghostscriptBinary();
  if (!binary) {
    return {
      status: "unavailable",
      method: "ghostscript",
      reason: "Ghostscript is not installed, so the damaged PDF could not be rebuilt automatically.",
      originalPageCount,
    };
  }

  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "fr-repair-"));
  const inputPath = path.join(dir, "input.pdf");
  const outputPath = path.join(dir, "repaired.pdf");
  try {
    await fs.promises.writeFile(inputPath, input);
    const args = [
      "-sDEVICE=pdfwrite",
      "-dCompatibilityLevel=1.5",
      "-dPDFSETTINGS=/prepress",
      "-dNOPAUSE",
      "-dBATCH",
      "-dQUIET",
      "-dPDFSTOPONERROR=false",
      `-sOutputFile=${outputPath}`,
      inputPath,
    ];
    const result = spawnSync(binary, args, { timeout: 180_000, encoding: "utf8" });
    if (!fs.existsSync(outputPath)) {
      return {
        status: "failed",
        method: "ghostscript",
        reason: (result.stderr || "Ghostscript could not rebuild the file.").slice(0, 500),
        originalPageCount,
      };
    }
    const output = await fs.promises.readFile(outputPath);
    const check = await inspectPdf(output);
    if (!check.valid) {
      return {
        status: "failed",
        method: "ghostscript",
        reason: "The rebuilt PDF still could not be opened; the original is kept.",
        originalPageCount,
      };
    }
    if (originalPageCount !== null && check.pageCount !== originalPageCount) {
      return {
        status: "failed",
        method: "ghostscript",
        reason: `Repair changed the page count (${originalPageCount} → ${check.pageCount}); the original is kept.`,
        originalPageCount,
      };
    }
    return {
      status: "repaired",
      method: "ghostscript",
      bytes: output,
      sizeBytes: output.byteLength,
      pageCount: check.pageCount ?? 0,
      originalPageCount,
      notes: `Rebuilt with Ghostscript pdfwrite (${input.byteLength} → ${output.byteLength} bytes). Original preserved unchanged.`,
    };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/* ---------------------------------------------------------------- compress */

export type CompressionResult =
  | {
      status: "optimized";
      bytes: Buffer;
      sizeBytes: number;
      pageCount: number;
      savingPercent: number;
      profile: CompressionProfile;
      note: string;
    }
  | {
      status: "skipped" | "unavailable" | "failed";
      profile: CompressionProfile;
      reason: string;
    };

/**
 * Produces a separate optimised derivative. The original bytes are never
 * modified. A derivative is only accepted when it opens, preserves the page
 * count, and is genuinely smaller than the original.
 */
export async function compressPdf(
  input: Buffer,
  profile: CompressionProfile,
  originalPageCount: number | null,
): Promise<CompressionResult> {
  const binary = ghostscriptBinary();
  if (!binary) {
    return {
      status: "unavailable",
      profile,
      reason: "Ghostscript is not installed on this machine; the original was kept as the serving version.",
    };
  }

  const settings = COMPRESSION_PROFILES[profile];
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "fr-pdf-"));
  const inputPath = path.join(dir, "input.pdf");
  const outputPath = path.join(dir, "output.pdf");

  try {
    await fs.promises.writeFile(inputPath, input);
    const args = [
      "-sDEVICE=pdfwrite",
      "-dCompatibilityLevel=1.5",
      `-dPDFSETTINGS=${settings.gsPreset}`,
      "-dNOPAUSE",
      "-dQUIET",
      "-dBATCH",
      "-dDetectDuplicateImages=true",
      `-dColorImageResolution=${settings.dpi}`,
      `-dGrayImageResolution=${settings.dpi}`,
      `-sOutputFile=${outputPath}`,
      inputPath,
    ];
    const result = spawnSync(binary, args, { timeout: 180_000, encoding: "utf8" });
    if (result.status !== 0 || !fs.existsSync(outputPath)) {
      return { status: "failed", profile, reason: (result.stderr || "Ghostscript failed.").slice(0, 500) };
    }

    const output = await fs.promises.readFile(outputPath);
    const check = await inspectPdf(output);
    if (!check.valid) {
      return { status: "failed", profile, reason: "The optimised PDF could not be opened; the original was kept." };
    }
    if (originalPageCount !== null && check.pageCount !== originalPageCount) {
      return {
        status: "failed",
        profile,
        reason: `Page count changed (${originalPageCount} → ${check.pageCount}); the original was kept.`,
      };
    }
    if (output.byteLength >= input.byteLength) {
      return { status: "skipped", profile, reason: "Optimisation did not reduce the file size; the original was kept." };
    }

    return {
      status: "optimized",
      bytes: output,
      sizeBytes: output.byteLength,
      pageCount: check.pageCount ?? 0,
      savingPercent: Math.round((1 - output.byteLength / input.byteLength) * 1000) / 10,
      profile,
      note: `${COMPRESSION_PROFILES[profile].label} · ${settings.gsPreset}`,
    };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
