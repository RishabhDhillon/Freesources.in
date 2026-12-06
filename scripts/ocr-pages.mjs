#!/usr/bin/env node
/**
 * OCRs rendered page images and prints the recognised text as JSON.
 *
 *   node scripts/ocr-pages.mjs <page1.png> [page2.png ...]
 *
 * Prints `{"pages": ["text page 1", "text page 2"]}`. Used only to read the
 * printed subject code, session and examination header off a scanned paper so
 * the acquisition pipeline can verify it before publication. The published
 * document stays the untouched original scan.
 */

import os from "node:os";

import { createWorker } from "tesseract.js";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: node scripts/ocr-pages.mjs <image> [...]");
  process.exit(2);
}

let worker;
try {
  // The language model is cached outside the repository; it is a build artefact
  // of the OCR step, not source.
  worker = await createWorker("eng", 1, { cachePath: os.tmpdir() });
  const pages = [];
  for (const file of files) {
    const { data } = await worker.recognize(file);
    pages.push(String(data.text ?? ""));
  }
  process.stdout.write(JSON.stringify({ pages }));
} catch (error) {
  console.error(`OCR failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (worker) await worker.terminate();
}
