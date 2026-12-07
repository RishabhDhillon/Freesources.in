#!/usr/bin/env node
/**
 * Verifies downloaded AKTU first-year papers before publication.
 *
 * For every file it checks the real PDF magic bytes, extracts the printed text
 * layer (pdftotext, with a rendered-page OCR retry), and requires the paper to
 * print its own subject code, its exam session and an AKTU theory-examination
 * header. Nothing is inferred from the file name.
 *
 * Usage: node scripts/verify-first-year-pyq.mjs <dir> [<dir> ...] > report.json
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dirs = process.argv.slice(2);
if (!dirs.length) {
  console.error("Usage: node scripts/verify-first-year-pyq.mjs <dir> [<dir> ...]");
  process.exit(2);
}

function pdftotext(file) {
  try {
    return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8", maxBuffer: 40 * 1024 * 1024 });
  } catch {
    return "";
  }
}

/** Renders the first two pages and OCRs them — used only when no text layer exists. */
function ocr(file) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pyq-ocr-"));
  try {
    const rendered = execFileSync("python", [path.join(process.cwd(), "scripts", "pdf-pages.py"), file, outDir, "2"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const parsed = JSON.parse(rendered.trim().split("\n").pop());
    const out = execFileSync("node", [path.join(process.cwd(), "scripts", "ocr-pages.mjs"), ...parsed.rendered], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 20 * 1024 * 1024,
    });
    return (JSON.parse(out).pages ?? []).join("\n");
  } catch {
    return null;
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

const rows = [];
for (const dirArg of dirs) {
  const dir = path.resolve(process.cwd(), dirArg);
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".pdf")).sort()) {
    const file = path.join(dir, name);
    const bytes = fs.readFileSync(file);
    const stem = name.replace(/\.pdf$/i, "").toUpperCase();
    const session = (name.match(/(\d{4}-\d{2})/) ?? [])[1];
    const semester = Number((name.match(/-s([12])-/) ?? [])[1] ?? 0);
    // Codes that the file name hints at. The authoritative code is the one the
    // paper itself prints, read below from "Subject Code:".
    const candidates = [...stem.matchAll(/([A-Z]{2,4})[\s_-]*(\d{3})(T?)/g)].map((m) => `${m[1]}${m[2]}${m[3]}`);
    const code = candidates.length ? candidates[candidates.length - 1] : undefined;
    let raw = pdftotext(file);
    let ocrVerified = false;
    if (raw.replace(/\s+/g, "").length < 120) {
      const recognised = ocr(file);
      if (recognised && recognised.replace(/\s+/g, "").length > raw.replace(/\s+/g, "").length) {
        raw = recognised;
        ocrVerified = true;
      }
    }
    const flat = raw.toUpperCase().replace(/[\s_-]/g, "");
    const pages = (raw.match(/\f/g) ?? []).length || 1;
    const printed = (raw.toUpperCase().match(/SUB(?:JECT)?\s*CODE\s*:?\s*([A-Z]{2,4})[\s_-]*(\d{3})(T?)/) ?? []);
    const printedCode = printed.length ? `${printed[1]}${printed[2]}${printed[3]}` : undefined;
    const hasCode = Boolean(printedCode) && candidates.some((c) => c.startsWith(printedCode.replace(/T$/, "")));
    // The session the paper itself prints is the only trustworthy one: a source
    // folder can be mislabelled (some "2021-22" files are really 2020-21 papers).
    const afterHeader = raw.slice(raw.toUpperCase().indexOf("THEORY EXAMINATION"));
    const printedSession = (afterHeader.slice(0, 120).match(/(\d{4}-\d{2})/) ?? [])[1];
    const hasSession = Boolean(printedSession);
    const hasHeader = /THEORY\s*EXAMINATION/i.test(raw);
    rows.push({
      dir: dirArg,
      file: name,
      code,
      printedCode,
      candidates,
      session: printedSession ?? session,
      folderSession: session,
      semester,
      ok: bytes.subarray(0, 5).toString("latin1") === "%PDF-" && hasCode && hasSession && hasHeader,
      hasCode,
      hasSession,
      hasHeader,
      ocrVerified,
      pages,
      sizeBytes: bytes.byteLength,
      hash: createHash("sha256").update(bytes).digest("hex"),
      textChars: raw.trim().length,
      page1: raw.split(/\f/)[0]?.replace(/\s+/g, " ").trim().slice(0, 240) ?? "",
      reason: !printedCode
        ? "no printed Subject Code"
        : !hasCode
          ? `printed code ${printedCode} does not match the file name`
          : !hasSession
            ? "no printed examination session"
            : !hasHeader
              ? "no AKTU theory exam header"
              : undefined,
    });
  }
}

const ok = rows.filter((r) => r.ok);
console.error(`${ok.length}/${rows.length} verified; ${rows.length - ok.length} rejected`);
for (const r of rows) if (!r.ok) console.error(`REJECT ${r.file} — ${r.reason}`);
console.log(
  JSON.stringify({ generatedAt: new Date().toISOString().slice(0, 10), total: rows.length, verified: ok.length, rejected: rows.length - ok.length, rows }, null, 2),
);
