#!/usr/bin/env node
/**
 * Writes docs/FIRST-YEAR-PYQ-COVERAGE.md from the verified manifest.
 *
 * Source of truth is `data/pyq-first-year-manifest.json` (the papers that were
 * published) joined with `storage/first-year-report.json` for the per-file
 * evidence (pages, SHA-256, OCR flag, printed header). Rejected and withheld
 * files are reported separately and never added to genuine-PYQ totals.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "data/pyq-first-year-manifest.json"), "utf8"));
const verification = JSON.parse(fs.readFileSync(path.join(ROOT, "storage/first-year-report.json"), "utf8"));
const withheld = JSON.parse(fs.readFileSync(path.join(ROOT, "storage/first-year-withheld.json"), "utf8"));

const B_SERIES_SESSIONS = ["2022-23", "2023-24", "2024-25", "2025-26"];
const K_SERIES_SESSIONS = ["2020-21", "2021-22"];

const evidence = new Map();
for (const row of verification.rows) {
  evidence.set(`${row.dir}/${row.file}`, row);
}

const norm = (p) => p.replace(/\\/g, "/");

const papers = manifest.papers.map((paper) => {
  const ev = evidence.get(norm(paper.file)) ?? {};
  return { ...paper, ...ev, file: norm(paper.file) };
});

const subjects = new Map();
for (const row of papers) {
  const key = row.subjectSlug;
  if (!subjects.has(key)) {
    subjects.set(key, {
      slug: key,
      code: "",
      printed: new Set(),
      bSessions: new Set(),
      kSessions: new Set(),
      papers: [],
      semester: 0,
      title: "",
    });
  }
  const entry = subjects.get(key);
  entry.printed.add(row.printedCode);
  if (String(row.printedCode).startsWith("K")) entry.kSessions.add(row.session);
  else entry.bSessions.add(row.session);
  entry.papers.push(row);
  entry.semester = Number((String(row.subjectSlug).match(/sem(\d)/) ?? [])[1] ?? 0);
  entry.title = String(row.title).replace(/^AKTU\s+\S+\s+/, "").replace(/\s+—\s+Previous Year Paper.*$/, "");
  if (!entry.code) entry.code = String(row.title).split(" ")[1] ?? "";
}

const rows = [...subjects.values()].sort((a, b) => a.semester - b.semester || a.code.localeCompare(b.code));

const rejectRows = verification.rows.filter((r) => !r.ok);
const ocrCount = papers.filter((p) => p.ocrVerified).length;

const lines = [];
lines.push("# AKTU B.Tech First Year — PYQ coverage");
lines.push("");
lines.push(`Generated ${new Date().toISOString().slice(0, 10)} from the verified manifest.`);
lines.push("");
lines.push(`- Genuine papers published: **${papers.length}**`);
lines.push(`- Subjects with at least one paper: **${rows.length}** (Sem 1: ${rows.filter((r) => r.semester === 1).length}, Sem 2: ${rows.filter((r) => r.semester === 2).length})`);
lines.push(`- Sessions covered: ${[...new Set(papers.map((r) => r.session))].sort().join(", ")}`);
lines.push(`- Files verified from downloaded corpus: ${verification.verified}/${verification.total} (${ocrCount} of the published papers needed OCR)`);
lines.push(`- Rejected at validation: ${verification.rejected}`);
lines.push(`- Withheld — authentic but no equivalent course record: ${withheld.unmapped.length}`);
lines.push(`- Second scans of an already-published paper: ${withheld.alternates.length}`);
lines.push("");
lines.push("## Per subject");
lines.push("");
lines.push("| Sem | Course | Title | Subject slug | Printed code(s) | B-series sessions | K-series sessions | Papers | Missing B sessions |");
lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const entry of rows) {
  const missing = B_SERIES_SESSIONS.filter((s) => !entry.bSessions.has(s));
  lines.push(
    `| ${entry.semester} | ${entry.code} | ${entry.title} | \`${entry.slug}\` | ${[...entry.printed].sort().join(", ")} | ${[...entry.bSessions].sort().join(", ") || "—"} | ${[...entry.kSessions].sort().join(", ") || "—"} | ${entry.papers.length} | ${missing.length ? missing.join(", ") : "none"} |`,
  );
}
lines.push("");
lines.push("## Per paper");
lines.push("");
lines.push("| Subject | Printed code | Session | Pages | OCR | Source |");
lines.push("| --- | --- | --- | --- | --- | --- |");
for (const row of [...papers].sort((a, b) => a.subjectSlug.localeCompare(b.subjectSlug) || a.session.localeCompare(b.session))) {
  lines.push(`| ${row.subjectSlug} | ${row.printedCode} | ${row.session} | ${row.pages ?? "?"} | ${row.ocrVerified ? "yes" : "no"} | ${row.sourceUrl} |`);
}
if (rejectRows.length) {
  lines.push("");
  lines.push("## Rejected — failed validation");
  lines.push("");
  for (const row of rejectRows) lines.push(`- ${row.code ?? "?"} ${row.session ?? "?"} — \`${row.dir}/${row.file}\` (${row.reason ?? "see first-year-reject.log"})`);
}
if (withheld.unmapped.length) {
  lines.push("");
  lines.push("## Withheld — authentic but no equivalent course record");
  lines.push("");
  for (const row of withheld.unmapped) lines.push(`- ${row.printedCode} ${row.session} — \`${row.file}\``);
}
fs.writeFileSync(path.join(ROOT, "docs/FIRST-YEAR-PYQ-COVERAGE.md"), lines.join("\n") + "\n");
console.log(`wrote docs/FIRST-YEAR-PYQ-COVERAGE.md — ${papers.length} papers, ${rows.length} subjects, ${ocrCount} OCR-verified`);
