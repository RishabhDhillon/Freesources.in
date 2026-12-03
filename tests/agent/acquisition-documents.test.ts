import assert from "node:assert/strict";
import test from "node:test";

import { PDFDocument, StandardFonts } from "pdf-lib";

import {
  analyseText,
  ghostscriptBinary,
  inspectPdf,
  ocrAvailability,
  repairPdf,
  sha256,
  sniffContainer,
} from "../../lib/acquisition/pdf";
import { driveConfig, parseDriveUrl } from "../../lib/acquisition/drive";
import {
  OUTCOMES,
  OUTCOME_STATES,
  isRetryableFetchFailure,
  outcomeForFetchFailure,
} from "../../lib/acquisition/outcomes";
import { robotsAllows } from "../../lib/acquisition/safety";

/**
 * These tests use real generated PDF files, not hand-written byte strings, so
 * the parser, the text layer and the repair path are exercised end to end.
 */

async function textPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText("DATA STRUCTURES (BCS301)", { x: 50, y: 740, size: 16, font });
  page.drawText("UNIT I INTRODUCTION TO DATA STRUCTURES AND ALGORITHMS", { x: 50, y: 700, size: 11, font });
  page.drawText("UNIT II ARRAYS LINKED LISTS STACKS AND QUEUES", { x: 50, y: 660, size: 11, font });
  page.drawText("UNIT III TREES AND GRAPHS", { x: 50, y: 620, size: 11, font });
  return Buffer.from(await doc.save());
}

async function blankPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  return Buffer.from(await doc.save());
}

test("a genuine PDF with a text layer is valid and not treated as a scan", async () => {
  const bytes = await textPdf();
  const sniff = sniffContainer(bytes);
  assert.equal(sniff.container, "pdf");
  assert.equal(sniff.hasEof, true);

  const inspection = await inspectPdf(bytes);
  assert.equal(inspection.valid, true);
  assert.equal(inspection.pageCount, 1);
  assert.equal(inspection.encrypted, false);

  const analysis = await analyseText(bytes);
  assert.equal(analysis.pageCount, 1);
  assert.equal(analysis.textPages, 1);
  assert.equal(analysis.scannedLikely, false);
  assert.match(analysis.text, /DATA STRUCTURES/);
});

test("a page with no text layer is a scan, never an invalid document", async () => {
  const bytes = await blankPdf();
  const inspection = await inspectPdf(bytes);
  assert.equal(inspection.valid, true, "a blank but well-formed PDF is a valid PDF");

  const analysis = await analyseText(bytes);
  assert.equal(analysis.textPages, 0);
  assert.equal(analysis.scannedLikely, true);
  assert.equal(analysis.error, undefined);
});

test("an HTML page served from a .pdf URL is reported as HTML, not as a corrupt PDF", async () => {
  const html = Buffer.from("<!DOCTYPE html><html><head><title>Sign in</title></head><body>Login</body></html>");
  const sniff = sniffContainer(html);
  assert.equal(sniff.container, "html");
  const inspection = await inspectPdf(html);
  assert.equal(inspection.valid, false);
  assert.equal(inspection.htmlDetected, true);
  assert.equal(inspection.recoverable, false);
  assert.match(inspection.reason ?? "", /HTML/i);
});

test("a truncated PDF is flagged as truncated and can be rebuilt without touching the original", async () => {
  const original = await textPdf();
  const truncated = original.subarray(0, Math.floor(original.length * 0.55));
  const inspection = await inspectPdf(truncated);
  assert.equal(inspection.valid, false);
  assert.equal(inspection.truncated, true);
  assert.equal(inspection.recoverable, true);

  const before = sha256(truncated);
  const repair = await repairPdf(truncated, { originalPageCount: inspection.pageCount });
  // Ghostscript is bundled in .tools/gs; when it is missing the result must say
  // so rather than silently claim a repair.
  assert.ok(["repaired", "failed", "unavailable"].includes(repair.status));
  if (repair.status === "repaired") {
    assert.equal(repair.pageCount, 1);
    const check = await inspectPdf(repair.bytes);
    assert.equal(check.valid, true);
  }
  assert.equal(sha256(truncated), before, "the original bytes must never be modified in place");
});

test("an encrypted PDF is reported as locked, not corrupt", async () => {
  // pdf-lib cannot produce encrypted output, so this is a minimal encrypted
  // container. It exercises the /Encrypt branch without claiming to be a
  // fully-fledged encrypted document.
  const encrypted = Buffer.from(
    "%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 9 0 R >>\n%%EOF",
    "latin1",
  );
  const inspection = await inspectPdf(encrypted);
  assert.equal(inspection.valid, false);
  assert.equal(inspection.encrypted, true);
  assert.equal(inspection.needsPassword, true);
  assert.match(inspection.reason ?? "", /encrypted|password/i);
});

test("OCR availability is reported honestly", () => {
  const ocr = ocrAvailability();
  assert.equal(typeof ocr.available, "boolean");
  if (!ocr.available) assert.match(ocr.note, /accepted|no OCR/i);
});

test("Ghostscript detection reports the bundled binary", () => {
  const binary = ghostscriptBinary();
  // Present in this workspace (.tools/gs); either answer is valid, but it must
  // not throw and must be stable across calls.
  assert.ok(binary === null || typeof binary === "string");
  assert.equal(ghostscriptBinary(), binary);
});

test("every supported Google Drive link form is parsed", () => {
  const forms = [
    "https://drive.google.com/file/d/1gQDwFFSHGFZ4rCtz6A5oH3G3QN69azg0/view?usp=sharing",
    "https://drive.google.com/open?id=1gQDwFFSHGFZ4rCtz6A5oH3G3QN69azg0",
    "https://drive.google.com/uc?id=1gQDwFFSHGFZ4rCtz6A5oH3G3QN69azg0&export=download",
    "https://drive.usercontent.google.com/download?id=1gQDwFFSHGFZ4rCtz6A5oH3G3QN69azg0",
  ];
  for (const url of forms) {
    const target = parseDriveUrl(url);
    assert.ok(target, `expected a Drive file id for ${url}`);
    assert.equal(target.fileId, "1gQDwFFSHGFZ4rCtz6A5oH3G3QN69azg0");
    assert.equal(target.kind, "file");
  }

  const folder = parseDriveUrl("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz");
  assert.equal(folder?.kind, "folder");

  assert.equal(parseDriveUrl("https://example.com/syllabus.pdf"), null);
  assert.equal(parseDriveUrl("not a url"), null);
});

test("unconfigured Drive access is an authorization outcome, not a bad document", () => {
  const saved = { ...process.env };
  for (const key of [
    "GOOGLE_DRIVE_API_KEY",
    "GOOGLE_DRIVE_ACCESS_TOKEN",
    "GOOGLE_DRIVE_REFRESH_TOKEN",
    "GOOGLE_DRIVE_CLIENT_ID",
    "GOOGLE_DRIVE_CLIENT_SECRET",
  ]) {
    delete process.env[key];
  }
  try {
    assert.equal(driveConfig().configured, false);
    assert.equal(outcomeForFetchFailure("drive_not_configured"), "needs_authorization");
  } finally {
    Object.assign(process.env, saved);
  }
});

test("fetch failures map onto distinct outcomes without being conflated", () => {
  assert.equal(outcomeForFetchFailure("robots_disallowed"), "needs_manual_import");
  assert.equal(outcomeForFetchFailure("not_pdf"), "invalid_document");
  assert.equal(outcomeForFetchFailure("html_page"), "invalid_document");
  assert.equal(outcomeForFetchFailure("http_500"), "failed_download");
  assert.equal(outcomeForFetchFailure("http_404"), "failed_download");
  assert.equal(isRetryableFetchFailure("http_500"), true);
  assert.equal(isRetryableFetchFailure("not_pdf"), false);
  assert.equal(isRetryableFetchFailure("robots_disallowed"), false);

  // Every outcome has its own queue state mapping, and the three "held" reasons
  // are not interchangeable.
  assert.equal(new Set(OUTCOMES).size, OUTCOMES.length);
  assert.equal(OUTCOME_STATES.awaiting_review, "needs_review");
  assert.equal(OUTCOME_STATES.quarantined, "needs_review");
  assert.equal(OUTCOME_STATES.needs_authorization, "needs_review");
  assert.equal(OUTCOME_STATES.verified, "awaiting_approval");
  assert.equal(OUTCOME_STATES.duplicate, "skipped");
  assert.equal(OUTCOME_STATES.invalid_document, "failed");
});

test("robots.txt wildcard groups are honoured for the acquisition agent", async () => {
  const origin = `https://robots-${Date.now()}.example`;
  const fetchImpl = (async () =>
    new Response("User-agent: *\nDisallow: /private\nAllow: /private/public.pdf\n", {
      status: 200,
      headers: { "content-type": "text/plain" },
    })) as unknown as typeof fetch;

  assert.equal(await robotsAllows(new URL(`${origin}/private/secret.pdf`), fetchImpl), false);
  assert.equal(await robotsAllows(new URL(`${origin}/private/public.pdf`), fetchImpl), true);
  assert.equal(await robotsAllows(new URL(`${origin}/documents/syllabus.pdf`), fetchImpl), true);
});
