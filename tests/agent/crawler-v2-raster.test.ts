import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { runVerification } from "../../lib/acquisition/verify";
import type { OcrProvider } from "../../lib/acquisition/verify/ocr";
import { grayscaleFromRgba, rasterAvailable, renderPages } from "../../lib/acquisition/verify/raster";
import {
  estimateSkewDegrees,
  laplacianVariance,
  metricsFromRenderedPages,
} from "../../lib/acquisition/verify/scan-quality";

const fixture = (name: string) => fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", "pdf", name));

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

test("the rasteriser paints sampled pages of a scanned fixture", async () => {
  assert.equal(await rasterAvailable(), true, "the canvas module must load in the worker runtime");

  const bytes = fixture("scanned-40p.pdf");
  const result = await renderPages(bytes, { maxPages: 6, dpi: 150, maxWidth: 1024 });

  assert.equal(result.reason, "ok");
  // A 40-page document is sampled, never fully rendered.
  assert.equal(result.pages.length, 6);
  for (const page of result.pages) {
    assert.ok(page.png.subarray(0, 4).equals(PNG_SIGNATURE), `page ${page.pageNo} is not a PNG`);
    assert.ok(page.width > 100 && page.height > 100);
    assert.equal(page.gray.length, page.width * page.height);
    // The thumbnail must be a PNG no wider than the vision cap (1024 px).
    assert.ok(page.thumbnail.subarray(0, 4).equals(PNG_SIGNATURE));
    const thumbnailWidth = page.thumbnail.readUInt32BE(16);
    assert.ok(thumbnailWidth <= 1024, `thumbnail is ${thumbnailWidth}px wide`);
    assert.ok(thumbnailWidth < page.width, "a 150 DPI page is downscaled for the model");
  }
  assert.deepEqual(
    result.pages.map((page) => page.pageNo),
    [...result.pages.map((page) => page.pageNo)].sort((a, b) => a - b),
  );
});

test("rendered pages produce real scan-quality metrics", async () => {
  const result = await renderPages(fixture("scanned-40p.pdf"), { maxPages: 4, dpi: 120 });
  const metrics = metricsFromRenderedPages(result.pages);
  assert.equal(typeof metrics.blurVariance, "number", "blur must be measured");
  assert.ok(metrics.blurVariance! >= 0);
  // The synthetic fixture paints a 1x1 image across the page, so the source
  // resolution is genuinely tiny; the estimate must say so rather than guess.
  assert.equal(typeof metrics.dpiEstimate, "number");
  assert.ok(metrics.dpiEstimate! >= 1);
});

test("a synthetic page with stripes has measurable sharpness and a skew estimate", () => {
  const width = 200;
  const height = 200;
  const gray = new Uint8Array(width * height).fill(255);
  for (let y = 20; y < 180; y += 10) {
    for (let x = 20; x < 180; x += 1) gray[y * width + x] = 0;
  }
  assert.ok(laplacianVariance(gray, width, height) > 40);
  const skew = estimateSkewDegrees(gray, width, height);
  assert.equal(typeof skew, "number");
  assert.ok(Math.abs(skew!) <= 0.5, `straight lines should measure near 0°, got ${skew}`);

  // A blank page has no evidence, so skew is null, not a number invented from noise.
  assert.equal(estimateSkewDegrees(new Uint8Array(width * height).fill(255), width, height), null);
});

test("greyscale conversion keeps one byte per pixel", () => {
  const rgba = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]);
  const gray = grayscaleFromRgba(rgba, 2, 1);
  assert.equal(gray.length, 2);
  assert.equal(gray[0], 255);
  assert.equal(gray[1], 0);
});

test("OCR on a scanned document reaches subject matching and fills scan quality", async () => {
  const bytes = fixture("scanned-40p.pdf");
  const ocrText = [
    "BCS301 DATA STRUCTURES",
    "UNIT 1 Introduction to data structures arrays linked lists stacks queues",
    "UNIT 2 Trees binary search trees avl trees heaps graph representation",
    "UNIT 3 Sorting algorithms bubble sort merge sort quick sort hashing",
    "UNIT 4 Greedy algorithms dynamic programming shortest paths",
    "Printed Pages 40 Roll No 000000",
  ].join("\n");

  const provider: OcrProvider = {
    name: "fixture",
    async available() {
      return true;
    },
    async ocrPage() {
      return { text: ocrText, confidence: 0.88 };
    },
  };

  const report = await runVerification({
    jobId: "job-ocr-fixture",
    bytes,
    sha256: "a".repeat(64),
    sourceUrl: "https://aktu.ac.in/notes/bcs301-notes.pdf",
    sourceCredibility: 0.9,
    isOfficialDomain: true,
    kind: "notes",
    subject: { name: "Data Structures", code: "BCS301", universitySlug: "aktu" },
    importMode: "crawler",
    topics: [],
    ocr: { enabled: true, usedPages: 0, budget: 200, provider },
    raster: { enabled: true },
    vision: { thumbnails: [] },
  });

  assert.equal(report.pdfClass, "scanned");
  assert.ok(report.ocr, "OCR must report the pages it read");
  assert.ok(report.ocr!.pages > 0);
  assert.equal(report.subjectMatch.status, "matched");
  assert.equal(report.subjectMatch.codeFound, "BCS301");
  assert.ok(report.scanMetrics, "measured scan metrics must be in the report");
  assert.ok(report.scanMetrics!.pagesRendered > 0);
  assert.equal(typeof report.scanMetrics!.blurVariance, "number");
  // Rendering never makes a document publish itself.
  assert.notEqual(report.decision, "quick_review");
});

test("without the raster flag nothing is rendered and the report is unchanged", async () => {
  const report = await runVerification({
    jobId: "job-no-raster",
    bytes: fixture("scanned-40p.pdf"),
    sha256: "b".repeat(64),
    sourceUrl: "https://aktu.ac.in/notes/bcs301-notes.pdf",
    sourceCredibility: 0.9,
    isOfficialDomain: true,
    kind: "notes",
    subject: { name: "Data Structures", code: "BCS301", universitySlug: "aktu" },
    importMode: "crawler",
    topics: [],
  });
  assert.equal(report.scanMetrics, undefined);
  assert.equal(report.ocr, undefined);
  assert.equal(report.subjectMatch.status, "unknown");
  assert.ok(report.subjectMatch.flags.includes("NEEDS_OCR"));
});
