/**
 * Replay one PDF through the verifier from the command line.
 *
 *   bun scripts/verify-file.ts tests/fixtures/pdf/scanned-40p.pdf --kind notes --code BCS301
 *   bun scripts/verify-file.ts file.pdf --kind pyq --code KCS301 --name "Data Structures" --json
 *
 * Options:
 *   --kind       notes | pyq | solved-papers | question-bank | lab-manual | syllabus   (default notes)
 *   --code       subject code, e.g. BCS301
 *   --name       subject name (default: the code)
 *   --university profile slug (default aktu)
 *   --url        source URL, used for the official-domain and credibility signal
 *   --ocr        enable the OCR path (needs tesseract.js; slow)
 *   --raster     paint pages to measure blur/skew/DPI
 *   --vision     enable the vision judge (needs VISION_MODEL + a key)
 *   --topics db  load syllabus topics from the database (default: none)
 *   --json       print the raw VerificationReport JSON
 *
 * It loads no .env by default, makes no network call unless --vision is used,
 * and writes nothing.
 */
import fs from "node:fs";
import path from "node:path";

import { loadEnv } from "../lib/acquisition/env";

loadEnv();

import { runVerification, type VerificationReport } from "../lib/acquisition/verify";

type Args = Record<string, string | boolean>;

function parseArgs(argv: string[]): { file: string; args: Args } {
  const args: Args = {};
  let file = "";
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value.startsWith("--")) {
      const key = value.slice(2);
      const next = argv[index + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        index += 1;
      } else {
        args[key] = true;
      }
    } else if (!file) {
      file = value;
    }
  }
  return { file, args };
}

function flag(args: Args, key: string): boolean {
  return args[key] === true || args[key] === "true" || args[key] === "1";
}

function text(args: Args, key: string): string {
  return typeof args[key] === "string" ? (args[key] as string) : "";
}

function line(label: string, value: string | number | undefined | null): string {
  return `  ${label.padEnd(16)} ${value === undefined || value === null ? "—" : value}`;
}

function printReport(report: VerificationReport, file: string): void {
  console.log(`\nVerificationReport  ${path.basename(file)}`);
  console.log(line("decision", report.decision));
  console.log(line("trust", `${report.trust}/100`));
  console.log(line("pdf class", report.pdfClass));
  console.log(line("pages", report.pdf.pages));
  console.log(line("producer", report.pdf.producer ?? "—"));
  console.log(line("sampled pages", report.pdf.sampledPages.join(", ") || "—"));
  console.log(line("subject match", `${report.subjectMatch.status}${report.subjectMatch.codeFound ? ` (${report.subjectMatch.codeFound})` : ""}`));
  console.log(
    line(
      "components",
      Object.entries(report.components)
        .map(([key, value]) => `${key}=${value}`)
        .join(" "),
    ),
  );
  if (report.scanMetrics) {
    console.log(
      line(
        "scan metrics",
        `blur=${report.scanMetrics.blurVariance ?? "—"} skew=${report.scanMetrics.skewDegrees ?? "—"}° dpi=${report.scanMetrics.dpiEstimate ?? "—"} pages=${report.scanMetrics.pagesRendered}`,
      ),
    );
  }
  if (report.ocr) console.log(line("ocr", `${report.ocr.pages} page(s), confidence ${report.ocr.confidence}`));
  if (report.vision) console.log(line("vision", `${report.vision.documentType} (${report.vision.confidence}), trust ${report.vision.trustDelta >= 0 ? "+" : ""}${report.vision.trustDelta}`));
  if (report.fingerprint) console.log(line("simhash", report.fingerprint.simhash));
  console.log(line("vetoes", report.vetoes.length ? report.vetoes.join(", ") : "none"));
  console.log("  reasons");
  for (const reason of report.reasons) console.log(`    - ${reason}`);
  if (report.notes.length) {
    console.log("  notes");
    for (const note of report.notes) console.log(`    · ${note}`);
  }
  console.log("");
}

async function main(): Promise<void> {
  const { file, args } = parseArgs(process.argv.slice(2));
  if (!file) {
    console.error(
      [
        "Usage: bun scripts/verify-file.ts <file.pdf> --kind notes --code BCS301 [options]",
        "  --kind notes|pyq|solved-papers|question-bank|lab-manual|syllabus",
        "  --code BCS301 --name \"Data Structures\" --university aktu --url https://…",
        "  --ocr --raster --vision --topics db --json",
      ].join("\n"),
    );
    process.exit(2);
  }
  const bytes = fs.readFileSync(file);
  const code = text(args, "code");
  const subjectName = text(args, "name") || code || "Unknown subject";
  const universitySlug = text(args, "university") || "aktu";
  const sourceUrl = text(args, "url") || `https://example.edu/${path.basename(file)}`;

  let topics: { unitNo: number | null; topicText: string }[] = [];
  let subjectId: string | undefined;
  if (text(args, "topics") === "db") {
    const { one, all } = await import("../lib/db");
    const subject = code
      ? await one<{ id: string; name: string }>("SELECT id, name FROM subjects WHERE code = ? LIMIT 1", [code])
      : undefined;
    subjectId = subject?.id;
    if (subjectId) {
      const rows = await all<{ unit_no: number | null; topic_text: string }>(
        "SELECT unit_no, topic_text FROM subject_topics WHERE subject_id = ? ORDER BY unit_no, topic_text",
        [subjectId],
      );
      topics = rows.map((row) => ({ unitNo: row.unit_no, topicText: row.topic_text }));
    }
    if (!topics.length) console.warn("[verify-file] No stored topics found; matching uses the name and code only.");
  }

  const host = (() => {
    try {
      return new URL(sourceUrl).hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      return "";
    }
  })();
  const isOfficialDomain = ["aktu.ac.in", "hbtu.ac.in"].some((domain) => host === domain || host.endsWith(`.${domain}`));

  const report = await runVerification({
    jobId: "verify-file-cli",
    bytes,
    sha256: (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex"),
    sourceUrl,
    sourceCredibility: isOfficialDomain ? 0.9 : 0.3,
    isOfficialDomain,
    kind: (text(args, "kind") || "notes") as never,
    subject: { id: subjectId, name: subjectName, code: code || null, universitySlug },
    importMode: "manual_upload",
    topics,
    raster: flag(args, "raster") || flag(args, "ocr") || flag(args, "vision") ? { enabled: true } : undefined,
    ocr: flag(args, "ocr") ? { enabled: true, usedPages: 0, budget: 200 } : undefined,
    vision: flag(args, "vision") ? { thumbnails: [] } : undefined,
  });

  if (flag(args, "json")) console.log(JSON.stringify(report, null, 2));
  else printReport(report, file);

  // A verification run never publishes and never rejects by exit code: the
  // report is the output, and a human decides what happens next.
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
