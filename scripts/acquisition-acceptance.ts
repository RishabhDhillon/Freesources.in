/**
 * End-to-end acceptance for the acquisition outcome rework.
 *
 * Runs against a scratch SQLite database and a scratch storage directory, with a
 * real generated PDF. It never touches the development catalogue, the network or
 * an AI provider.
 *
 *   npx tsx scripts/acquisition-acceptance.ts
 */

import fs from "node:fs";
import path from "node:path";

import { PDFDocument, StandardFonts } from "pdf-lib";

const root = process.cwd();
const dbFile = path.resolve(root, ".tmp", "acceptance.db");
const storageDir = path.resolve(root, ".tmp", "acceptance-storage");

for (const suffix of ["", "-wal", "-shm"]) {
  fs.rmSync(`${dbFile}${suffix}`, { force: true });
}
fs.rmSync(storageDir, { recursive: true, force: true });

process.env.DATABASE_PATH = dbFile;
process.env.ACQUISITION_STORAGE_DIR = storageDir;
process.env.AI_API_KEY = "";
process.env.ACQUISITION_OCR = "0";

type Summary = {
  case: string;
  assetId: string | null;
  state: string;
  stage: string;
  outcome: string | null;
  detail: unknown;
  pageCount: number | null;
  textPages: number | null;
  isScanned: number | null;
  importMethod: string | null;
  repairs: number;
};

async function main() {
  const { all, one, run } = await import("../lib/db");
  const { processJob, startManualUpload } = await import("../lib/acquisition/pipeline");
  const { sha256 } = await import("../lib/acquisition/pdf");

  run(
    `INSERT INTO universities (id, slug, name, short_name, state, status)
     VALUES ('acc-u','aktu','AKTU','AKTU','Uttar Pradesh','published')`,
  );
  run(`INSERT INTO programmes (id, slug, name, short_name) VALUES ('acc-p','btech','B.Tech','B.Tech')`);
  run(
    `INSERT INTO subjects (id, slug, university_id, programme_id, branch_id, name, code, semester, status)
     VALUES ('acc-s','data-structures','acc-u','acc-p',NULL,'Data Structures','BCS301',3,'published')`,
  );

  async function drain(jobId: string) {
    for (let i = 0; i < 25; i += 1) {
      const row = await one<{ state: string }>("SELECT state FROM ingestion_jobs WHERE id = ?", [jobId]);
      if (!row) break;
      if (!["queued", "running", "retry_scheduled"].includes(row.state)) break;
      await processJob(jobId);
    }
  }

  async function summarise(label: string, jobId: string): Promise<Summary> {
    const job = await one<{
      state: string;
      stage: string;
      outcome: string | null;
      outcome_detail: string | null;
      asset_id: string | null;
    }>("SELECT state, stage, outcome, outcome_detail, asset_id FROM ingestion_jobs WHERE id = ?", [jobId]);
    const asset = job?.asset_id
      ? await one<{
          page_count: number | null;
          text_pages: number | null;
          is_scanned: number | null;
          import_method: string | null;
        }>("SELECT page_count, text_pages, is_scanned, import_method FROM document_assets WHERE id = ?", [
          job.asset_id,
        ])
      : undefined;
    const repairs = Number(
      (await one<{ count: number }>("SELECT COUNT(*) AS count FROM document_repairs WHERE job_id = ?", [jobId]))?.count ??
        0,
    );
    return {
      case: label,
      assetId: job?.asset_id ?? null,
      state: job?.state ?? "missing",
      stage: job?.stage ?? "missing",
      outcome: job?.outcome ?? null,
      detail: job?.outcome_detail ? JSON.parse(job.outcome_detail) : null,
      pageCount: asset?.page_count ?? null,
      textPages: asset?.text_pages ?? null,
      isScanned: asset?.is_scanned ?? null,
      importMethod: asset?.import_method ?? null,
      repairs,
    };
  }

  // 1. A legitimate, born-digital question paper with printed structure.
  const paper = await PDFDocument.create();
  const font = await paper.embedFont(StandardFonts.Helvetica);
  const first = paper.addPage([612, 792]);
  first.drawText("B.Tech. (CSE) Semester III Theory Examination 2024-25", { x: 50, y: 745, size: 12, font });
  first.drawText("DATA STRUCTURES (BCS301)", { x: 50, y: 720, size: 14, font });
  first.drawText("Time: 3 Hours   Maximum Marks: 100", { x: 50, y: 700, size: 11, font });
  first.drawText("Note: Attempt all questions. All questions are compulsory.", { x: 50, y: 680, size: 10, font });
  first.drawText("SECTION A", { x: 50, y: 650, size: 11, font });
  for (let i = 0; i < 6; i += 1) {
    first.drawText(`${i + 1}. Explain stack operations with an example.`, { x: 60, y: 620 - i * 22, size: 10, font });
  }
  const second = paper.addPage([612, 792]);
  second.drawText("SECTION B", { x: 50, y: 745, size: 11, font });
  for (let i = 0; i < 8; i += 1) {
    second.drawText(`${i + 1}. Describe binary search tree insertion and deletion.`, {
      x: 60,
      y: 710 - i * 24,
      size: 10,
      font,
    });
  }
  const paperBytes = Buffer.from(await paper.save());

  const uploaded = await startManualUpload({
    bytes: paperBytes,
    filename: "BCS301_2024-25_Data-Structures_PYQ.pdf",
    subjectId: "acc-s",
    kind: "pyq",
    sourceUrl: "https://example.edu/papers/bcs301-2024-25.pdf",
    note: "Acceptance run",
    userId: "acceptance",
  });
  await drain(uploaded.jobId);
  const legit = await summarise("legitimate PYQ (manual upload, real PDF)", uploaded.jobId);

  // 2. The identical bytes again: must be reported as a duplicate, not a failure.
  const duplicate = await startManualUpload({
    bytes: paperBytes,
    filename: "duplicate.pdf",
    subjectId: "acc-s",
    kind: "pyq",
    userId: "acceptance",
  });
  await drain(duplicate.jobId);
  const dup = await summarise("identical file (duplicate)", duplicate.jobId);

  // 3. A scanned document: pages with no text layer. Valid, reviewable, not invalid.
  const scan = await PDFDocument.create();
  scan.addPage([612, 792]);
  scan.addPage([612, 792]);
  const scanBytes = Buffer.from(await scan.save());
  const scanned = await startManualUpload({
    bytes: scanBytes,
    filename: "scanned-notice.pdf",
    subjectId: "acc-s",
    kind: "syllabus",
    userId: "acceptance",
  });
  await drain(scanned.jobId);
  const scanSummary = await summarise("scanned PDF with no text layer", scanned.jobId);

  // 4. An HTML page saved as .pdf. This is the one genuinely invalid case.
  const html = Buffer.from("<!DOCTYPE html><html><body><h1>Sign in to download</h1></body></html>");
  const htmlJob = await startManualUpload({
    bytes: html,
    filename: "login-wall.pdf",
    subjectId: "acc-s",
    kind: "syllabus",
    userId: "acceptance",
  });
  await drain(htmlJob.jobId);
  const htmlSummary = await summarise("HTML served as a PDF", htmlJob.jobId);

  const results = [legit, dup, scanSummary, htmlSummary];
  console.log(JSON.stringify({ sha256: sha256(paperBytes).slice(0, 16), results }, null, 2));

  const failures: string[] = [];
  if (!["awaiting_approval", "needs_review"].includes(legit.state)) {
    failures.push(`legitimate PYQ did not reach review (state=${legit.state}, outcome=${legit.outcome})`);
  }
  if (legit.outcome !== "verified") failures.push(`legitimate PYQ outcome was ${legit.outcome}, expected verified`);
  if (dup.outcome !== "duplicate") failures.push(`duplicate was ${dup.outcome}`);
  if (scanSummary.state === "failed") failures.push("a scanned document was failed instead of reviewed");
  if (scanSummary.outcome === "invalid_document") failures.push("a scanned document was marked invalid");
  if (scanSummary.isScanned !== 1) failures.push("the scan flag was not stored on the asset");
  if (htmlSummary.outcome !== "invalid_document") failures.push(`HTML-as-PDF was ${htmlSummary.outcome}`);

  const assets = await all<{ id: string; page_count: number }>("SELECT id, page_count FROM document_assets");
  // One asset for the paper and one for the scan; the duplicate must reuse the
  // existing asset rather than storing a second copy, and an HTML page stores none.
  if (assets.length !== 2) failures.push(`expected 2 stored assets, found ${assets.length}`);
  if (!dup.assetId || dup.assetId !== legit.assetId) failures.push("the duplicate did not reuse the original asset");

  if (failures.length) {
    console.error("ACCEPTANCE FAILED:\n- " + failures.join("\n- "));
    process.exitCode = 1;
    return;
  }
  console.log("ACCEPTANCE PASSED");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
