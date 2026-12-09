#!/usr/bin/env node
/**
 * Real verification of the Send to OKNotes pipeline against an actual PDF.
 *
 *   npx tsx scripts/send-pipeline-check.ts <pdf-url-or-file>
 *
 * Checks, with measurements rather than assertions about the code:
 *   1. the text layer can be extracted from the document,
 *   2. the detector reads the paper code / subject / unit / type from that text,
 *   3. compression reduces the file (or is refused) with the page count intact,
 *   4. the compressed copy still yields the same extractable text — i.e. text,
 *      equations and diagrams survive because nothing is rasterised.
 */
import fs from "node:fs";
import path from "node:path";

import { PDFDocument } from "pdf-lib";

import { AKTU_CSE_SEM3_SUBJECTS } from "../lib/academic/aktu-sem3";
import { analyseText } from "../lib/acquisition/pdf";
import { detectDocument } from "../lib/doc-classify";
import { compressPdfLossless } from "../lib/pdf/compress";

async function load(target: string): Promise<Buffer> {
  if (/^https?:\/\//i.test(target)) {
    const response = await fetch(target, {
      headers: { "User-Agent": "OKNotes verification (+https://oknotes.in)" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
  return fs.readFileSync(path.resolve(process.cwd(), target));
}

async function main(): Promise<void> {
  const target = process.argv[2];
  if (!target) {
    console.error("usage: npx tsx scripts/send-pipeline-check.ts <pdf-url-or-file>");
    process.exit(2);
  }

  const original = await load(target);
  console.log(`source: ${target}`);
  console.log(`original: ${(original.byteLength / 1024).toFixed(1)} KB`);

  const before = await analyseText(original, { maxPages: 8 });
  if (before.error) throw new Error(`text extraction failed: ${before.error}`);
  console.log(`pages: ${before.pageCount} · pages with text: ${before.textPages} · chars: ${before.text.length}`);
  console.log(`scan detected: ${before.scannedLikely}`);
  console.log(`text sample: ${before.text.slice(0, 220).replace(/\n/g, " ")}`);

  // The detector matches against the published catalogue. This check runs on a
  // developer machine whose local database may be empty, so the verified AKTU
  // semester-3 catalogue is supplied explicitly; the live path reads D1.
  const subjects = AKTU_CSE_SEM3_SUBJECTS.map((subject, index) => ({
    id: `check-${index}`,
    slug: subject.code.toLowerCase(),
    name: subject.name,
    code: subject.code,
    semester: 3,
  }));

  const detection = await detectDocument({
    fileName: path.basename(target),
    text: before.text,
    pageCount: before.pageCount,
    pagesWithText: before.textPages,
    subjects,
  });
  console.log("\ndetection:");
  console.log(
    JSON.stringify(
      {
        source: detection.source,
        code: detection.code,
        subject: detection.subjectName,
        semester: detection.semester,
        unitNo: detection.unitNo,
        category: detection.categorySlug,
        session: detection.session,
        scanned: detection.scanned,
        confidence: detection.confidence,
        evidence: detection.evidence,
      },
      null,
      2,
    ),
  );

  const compressed = await compressPdfLossless(original, before.pageCount);
  console.log("\ncompression:", compressed.status);
  console.log(`  ${compressed.reason}`);
  console.log(
    `  ${(compressed.originalBytes / 1024).toFixed(1)} KB → ${(compressed.sizeBytes / 1024).toFixed(1)} KB (${compressed.savingPercent}%)`,
  );

  // Most real files are already structurally packed, so a skipped result is
  // correct. To measure the compressor itself on the same content, the document
  // is also written the way an older exporter writes it (no object streams) and
  // then optimised — the only difference is structure, never page content.
  if (compressed.status !== "compressed") {
    const expandedDoc = await PDFDocument.load(original, { ignoreEncryption: true });
    const expanded = Buffer.from(await expandedDoc.save({ useObjectStreams: false }));
    const retry = await compressPdfLossless(expanded, before.pageCount);
    console.log("  measurement on an uncompressed-structure copy:");
    console.log(`    ${(retry.originalBytes / 1024).toFixed(1)} KB → ${(retry.sizeBytes / 1024).toFixed(1)} KB (${retry.savingPercent}%) · ${retry.status}`);
    if (retry.status === "compressed") {
      const retryText = await analyseText(retry.bytes, { maxPages: 8 });
      console.log(`    pages ${retry.pageCount} · text identical: ${retryText.text === before.text}`);
      if (retry.pageCount !== before.pageCount || retryText.text !== before.text) {
        console.error("FAILED: compression changed the document content.");
        process.exit(1);
      }
    }
  }

  const after = await analyseText(compressed.bytes, { maxPages: 8 });
  if (after.error) throw new Error(`compressed copy could not be read: ${after.error}`);
  const samePages = after.pageCount === before.pageCount;
  const sameText = after.text === before.text;
  console.log(`  pages preserved: ${samePages} (${before.pageCount} → ${after.pageCount})`);
  console.log(`  extractable text identical: ${sameText} (${before.text.length} vs ${after.text.length} chars)`);

  if (!samePages || !sameText) {
    console.error("\nFAILED: the compressed copy changed the document content.");
    process.exit(1);
  }
  console.log("\nOK: compression is lossless for this document.");
}

main().catch((error) => {
  console.error("check failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
