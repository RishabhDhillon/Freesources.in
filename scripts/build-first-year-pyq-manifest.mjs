#!/usr/bin/env node
/**
 * Builds the PYQ publication manifest from the verified first-year report.
 *
 * Rules enforced here, never guessed:
 *   - only papers whose verification passed are considered;
 *   - byte-identical files are collapsed (one paper, one record);
 *   - one paper per subject and printed session; extra scans are recorded as
 *     alternates rather than published twice under the same label;
 *   - a paper is only mapped to a course whose identity is established. K-scheme
 *     papers keep their own printed code and are labelled as K-scheme;
 *   - papers for legacy courses with no catalogue record stay unpublished and
 *     are listed in the coverage report.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const report = JSON.parse(fs.readFileSync(path.join(ROOT, "storage/first-year-report.json"), "utf8"));

const SUBJECTS = {
  BAS101: ["Engineering Physics", 1],
  BAS102: ["Engineering Chemistry", 1],
  BAS103: ["Engineering Mathematics-I", 1],
  BAS104: ["Environment and Ecology", 1],
  BAS105: ["Soft Skills", 1],
  BCS101: ["Programming for Problem Solving", 1],
  BEC101: ["Fundamentals of Electronics Engineering", 1],
  BEE101: ["Fundamentals of Electrical Engineering", 1],
  BME101: ["Fundamentals of Mechanical Engineering", 1],
  BAS201: ["Engineering Physics", 2],
  BAS202: ["Engineering Chemistry", 2],
  BAS203: ["Engineering Mathematics-II", 2],
  BAS204: ["Environment and Ecology", 2],
  BAS205: ["Soft Skills", 2],
  BCS201: ["Programming for Problem Solving", 2],
  BEC201: ["Fundamentals of Electronics Engineering", 2],
  BEE201: ["Fundamentals of Electrical Engineering", 2],
  BME201: ["Fundamentals of Mechanical Engineering", 2],
};

/** K-scheme code -> the B-series course it became. Same course, earlier code. */
const K_EQUIVALENCE = {
  KAS101T: { code: "BAS101", scheme: "K-Scheme 2020-21" },
  KAS102T: { code: "BAS102", scheme: "K-Scheme 2020-21" },
  KAS103T: { code: "BAS103", scheme: "K-Scheme 2020-21" },
  KCS101T: { code: "BCS101", scheme: "K-Scheme 2020-21" },
  KNC101: { code: "BAS105", scheme: "K-Scheme 2020-21" },
  KAS201T: { code: "BAS201", scheme: "K-Scheme 2021-22" },
  KAS202T: { code: "BAS202", scheme: "K-Scheme 2021-22" },
  KAS203T: { code: "BAS203", scheme: "K-Scheme 2021-22" },
  KCS201T: { code: "BCS201", scheme: "K-Scheme 2021-22" },
  KEE201T: { code: "BEE201", scheme: "K-Scheme 2021-22" },
  KNC201: { code: "BAS205", scheme: "K-Scheme 2021-22" },
};

const sourceUrl = (row) => {
  if (row.dir.includes("first-year-ry")) {
    const base = row.file.replace(`${row.folderSession}-s${row.semester}-`, "");
    return `https://ryzenstudy.com/uploads/${base}`;
  }
  const base = row.file.replace(`${row.folderSession}-s${row.semester}-`, "");
  return `https://safatechhub.in/pdfs/btech-pyq/${row.folderSession}/semester-${row.semester}/${base}`;
};

const verified = report.rows.filter((r) => r.ok);
const byHash = new Map();
for (const row of verified) if (!byHash.has(row.hash)) byHash.set(row.hash, row);

const papers = [];
const alternates = [];
const unmapped = [];
const seen = new Map();
const today = new Date().toISOString().slice(0, 10);

for (const row of byHash.values()) {
  const printed = row.printedCode;
  const equiv = K_EQUIVALENCE[printed];
  const code = equiv?.code ?? printed;
  const subject = SUBJECTS[code];
  if (!subject) {
    unmapped.push(row);
    continue;
  }
  const key = `${code}|${row.session}`;
  if (seen.has(key)) {
    alternates.push({ ...row, mappedTo: code });
    continue;
  }
  seen.set(key, row);

  const [title, semester] = subject;
  const scheme = equiv?.scheme ?? "B-Series";
  const session = row.session;
  const url = sourceUrl(row);
  papers.push({
    file: path.join(row.dir, row.file),
    code,
    printedCode: printed,
    subjectSlug: `${code.toLowerCase()}-aktu-btech-cse-sem${semester}`,
    session,
    title: `AKTU ${printed} ${title}${equiv ? " (K-Scheme)" : ""} — Previous Year Paper ${session}`,
    sourceUrl: url,
    contributor: row.dir.includes("first-year-ry") ? "ryzenstudy.com" : "safatechhub.in",
    description: `End-semester theory paper, B.Tech Semester ${semester === 1 ? "I" : "II"}, ${session}, printed subject code ${printed}. Scheme: ${scheme}. Verified from the paper header (printed code, examination session and AKTU theory-examination header) and deduplicated by SHA-256 ${row.hash.slice(0, 16)}…, ${row.pages} page(s), ${row.sizeBytes} bytes. Source: ${url} — acquired ${today}.`,
  });
}

const summary = {
  generatedAt: today,
  papers: papers.length,
  alternates: alternates.length,
  unmapped: unmapped.length,
  sessions: [...new Set(papers.map((p) => p.session))].sort(),
};
fs.writeFileSync(path.join(ROOT, "data/pyq-first-year-manifest.json"), JSON.stringify({ ...summary, papers }, null, 2));
fs.writeFileSync(
  path.join(ROOT, "storage/first-year-withheld.json"),
  JSON.stringify(
    {
      alternates: alternates.map((r) => ({ file: r.file, printedCode: r.printedCode, session: r.session, reason: "another scan of the same paper and session is already published" })),
      unmapped: unmapped.map((r) => ({ file: r.file, printedCode: r.printedCode, session: r.session, reason: "legacy course with no equivalent catalogue subject; withheld rather than relabelled" })),
    },
    null,
    2,
  ),
);
console.log(JSON.stringify(summary, null, 2));
