import assert from "node:assert/strict";
import { test } from "node:test";

import { budgetAllows, usageDay } from "../../lib/acquisition/verify/ocr";
import { assessScanQuality, estimateDpi, laplacianVariance, pageNumberGapShare } from "../../lib/acquisition/verify/scan-quality";
import { applyVerdict, isBorderline, parseVerdict } from "../../lib/acquisition/verify/vision-judge";
import { precisionByBand } from "../../lib/acquisition/learning";

function flatImage(size = 20): Uint8Array {
  return new Uint8Array(size * size).fill(128);
}

function checkerImage(size = 20): Uint8Array {
  const pixels = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) pixels[y * size + x] = (x + y) % 2 === 0 ? 0 : 255;
  }
  return pixels;
}

test("a flat image is blurry and a checker image is not", () => {
  assert.equal(laplacianVariance(flatImage(), 20, 20), 0);
  assert.ok(laplacianVariance(checkerImage(), 20, 20) > 40);
});

test("DPI is estimated from pixel width and page points", () => {
  assert.equal(estimateDpi(1240, 595), 150);
  assert.equal(estimateDpi(2480, 595), 300);
  assert.equal(estimateDpi(null, 595), null);
  assert.equal(estimateDpi(1240, null), null);
});

test("page-number gaps are a share of the expected pages", () => {
  assert.equal(pageNumberGapShare([1, 2, 3, 4], 4), 0);
  assert.equal(pageNumberGapShare([1, 2, 5, 6], 6), 2 / 6);
  assert.equal(pageNumberGapShare([], 10), 0);
});

test("scan quality flags blur, low DPI and gaps when metrics exist", () => {
  const samples = Array.from({ length: 8 }, (_, index) => ({
    page: index + 1,
    textChars: 0,
    imageRatio: 1,
    aspect: 0.7,
  }));
  const plain = assessScanQuality(samples, "scanned");
  assert.ok(plain.flags.includes("SCAN_WITHOUT_TEXT"));

  const measured = assessScanQuality(samples, "scanned", {
    blurVariance: 5,
    dpiEstimate: 96,
    pageNumbers: [1, 4, 5],
    totalPages: 6,
  });
  assert.ok(measured.flags.includes("BLURRY"));
  assert.ok(measured.flags.includes("LOW_DPI"));
  assert.ok(measured.flags.includes("PAGE_GAPS"));
  assert.ok(measured.score < plain.score);
});

test("the OCR budget is respected", () => {
  assert.equal(budgetAllows(0, 200, 6), true);
  assert.equal(budgetAllows(199, 200, 6), false);
  assert.equal(budgetAllows(0, 0, 6), false);
  assert.equal(usageDay(new Date("2026-12-09T23:00:00Z")), "2026-12-09");
});

test("the vision judge parses only strict JSON", () => {
  const valid = parseVerdict(
    'here you go {"documentType":"handwritten_notes","subjectMatch":"yes","looksLikeOriginalStudentWork":true,"legible":true,"confidence":0.9,"reasons":["clear"]}',
  );
  assert.ok(valid);
  assert.equal(valid?.documentType, "handwritten_notes");

  assert.equal(parseVerdict("no json here"), null);
  assert.equal(parseVerdict('{"documentType":"video","subjectMatch":"yes","looksLikeOriginalStudentWork":true,"legible":true,"confidence":0.9}'), null);
  assert.equal(parseVerdict('{"documentType":"notes","subjectMatch":"maybe"}'), null);
});

test("a confident mismatch vetoes and a handwriting verdict adds trust", () => {
  const mismatch = parseVerdict(
    '{"documentType":"typed_notes","subjectMatch":"no","looksLikeOriginalStudentWork":false,"legible":true,"confidence":0.9,"reasons":[]}',
  );
  assert.ok(mismatch);
  const veto = applyVerdict(mismatch!);
  assert.equal(veto.veto, "WRONG_SUBJECT");

  const handwriting = parseVerdict(
    '{"documentType":"handwritten_notes","subjectMatch":"yes","looksLikeOriginalStudentWork":true,"legible":true,"confidence":0.8,"reasons":[]}',
  );
  const raised = applyVerdict(handwriting!);
  assert.equal(raised.trustDelta, 10);
});

test("the vision judge is asked only about borderline documents", () => {
  assert.equal(isBorderline(49), false);
  assert.equal(isBorderline(50), true);
  assert.equal(isBorderline(70), true);
  assert.equal(isBorderline(86), false);
});

test("precision is computed per trust band", () => {
  const bands = precisionByBand([
    { trust: 85, accepted: true },
    { trust: 82, accepted: true },
    { trust: 60, accepted: false },
    { trust: 59, accepted: true },
    { trust: null, accepted: false },
  ]);
  const top = bands.find((band) => band.band === "80-100");
  const middle = bands.find((band) => band.band === "55-69");
  assert.equal(top?.reviewed, 2);
  assert.equal(top?.precision, 1);
  assert.equal(middle?.reviewed, 2);
  assert.equal(middle?.precision, 0.5);
  assert.equal(bands.reduce((sum, band) => sum + band.reviewed, 0), 4);
});
