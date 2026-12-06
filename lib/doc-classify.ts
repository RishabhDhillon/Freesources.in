import { all } from "./db";

/**
 * Document understanding for Send to OKNotes.
 *
 * The old ingestion path guessed the destination from the *filename*. A file
 * called `scan_2024.pdf` therefore had to be filed by hand, and a file whose
 * name mentioned the wrong paper code could be filed under the wrong subject.
 *
 * This module reads the document itself: the printable text layer extracted in
 * the browser, or — when the pages are a scan with no text layer — the page
 * image read by the configured vision model. It then reports the paper code,
 * subject, unit, session and resource type it actually found, with the evidence
 * it used, so the student can confirm the destination before publication.
 *
 * The detector never invents a subject that is not in the published catalogue:
 * a code is only accepted when a published subject row carries it.
 */

export type DetectedSubject = {
  id: string;
  slug: string;
  name: string;
  code: string | null;
  semester: number | null;
};

export type SendDetection = {
  /** What the destination was read from. */
  source: "content" | "ocr" | "filename" | "none";
  /** Which signal matched the subject: a printed code, the subject name, or the filename. */
  matchedFrom: "code" | "name" | "filename" | "none";
  code: string | null;
  subjectId: string | null;
  subjectSlug: string | null;
  subjectName: string | null;
  semester: number | null;
  unitNo: number | null;
  categorySlug: string | null;
  categoryGroup: string | null;
  session: string | null;
  suggestedTitle: string | null;
  pageCount: number | null;
  pagesWithText: number;
  /** True when the pages carry no usable text layer. */
  scanned: boolean;
  /** 0–1. Low confidence is shown to the student as "check this". */
  confidence: number;
  evidence: string[];
  /** Category slugs the detector considered, best first. */
  categoryCandidates: string[];
};

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };

const UNIT_PATTERNS = [
  /\bunit\s*[-–—:.]?\s*(\d{1,2})\b/i,
  /\bunit\s*[-–—:.]?\s*(VIII|VII|VI|IV|V|III|II|I)\b/i,
  /\bmodule\s*[-–—:.]?\s*(\d{1,2})\b/i,
];

export function detectUnit(text: string): number | null {
  for (const pattern of UNIT_PATTERNS) {
    const match = text.match(pattern);
    if (!match) continue;
    const raw = match[1].toUpperCase();
    const value = /^\d+$/.test(raw) ? Number(raw) : ROMAN[raw];
    if (value && value >= 1 && value <= 12) return value;
  }
  return null;
}

/** Academic session, e.g. "2023-24" or "2024-25 (Even Semester)". */
export function detectSession(text: string): string | null {
  const match =
    text.match(/\b(20\d{2})\s*[-–/]\s*(20\d{2})\b/) ??
    text.match(/\bsession\s*[:\-]?\s*(20\d{2})\s*[-–/]\s*(\d{2})\b/i);
  if (!match) return null;
  const start = match[1];
  const end = match[2].length === 2 ? `${start.slice(0, 2)}${match[2]}` : match[2];
  return `${start}-${end.slice(-2)}`;
}

const CATEGORY_RULES: { slug: string; group: string; test: RegExp; weight: number }[] = [
  {
    slug: "previous-year-papers",
    group: "pyq",
    test: /\b(previous\s*year|question\s*paper|end[\s-]*semester|printed\s*pages?|roll\s*no|subject\s*code\s*:|time\s*:\s*3\s*hours|max\.?\s*marks|btech\s*\(\s*sem)\b/i,
    weight: 3,
  },
  {
    slug: "question-bank",
    group: "pyq",
    test: /\b(question\s*bank|important\s*questions?|imp\.?\s*questions?|repeated\s*questions?)\b/i,
    weight: 3,
  },
  // A full syllabus document carries the evaluation scheme, not just the word
  // "syllabus" mentioned in a note's introduction.
  { slug: "syllabus", group: "syllabus", test: /\b(evaluation\s*scheme|course\s*outcomes?|co\s*[-–]\s*po\s*mapping)\b/i, weight: 4 },
  { slug: "syllabus", group: "syllabus", test: /\bunit\s*\d+\s*[:.]\s*[a-z]/i, weight: 1 },
  { slug: "lab-manual", group: "practical", test: /\b(lab\s*manual|laboratory\s*manual|experiment\s*no|practical\s*file|aim\s*:|apparatus\s*required)\b/i, weight: 3 },
  { slug: "practical-files", group: "practical", test: /\b(practical\s*file|lab\s*file|record\s*book)\b/i, weight: 2 },
  { slug: "formula-sheet", group: "notes", test: /\b(formula\s*sheet|formulae|formula\s*list|all\s*formulas)\b/i, weight: 3 },
  { slug: "one-page-notes", group: "notes", test: /\b(one\s*page|quick\s*revision|cheat\s*sheet|revision\s*sheet)\b/i, weight: 2 },
  { slug: "unit-wise-notes", group: "notes", test: /\bunit\s*[-–]?\s*(?:1|2|3|4|5|i{1,3}|iv|v)\s*notes?/i, weight: 3 },
  { slug: "unit-wise-notes", group: "notes", test: /\b(these\s*notes|unit\s*wise|worked\s*example|definition\s*\(|theorem)\b/i, weight: 2 },
  { slug: "handwritten-notes", group: "notes", test: /\b(handwritten|scanned\s*notes)\b/i, weight: 2 },
  { slug: "digital-notes", group: "notes", test: /\b(lecture\s*notes|class\s*notes|notes|study\s*material)\b/i, weight: 1 },
  { slug: "assignments", group: "other", test: /\b(assignment|tutorial\s*sheet|home\s*work)\b/i, weight: 2 },
];

export function detectCategories(text: string): { ranked: { slug: string; group: string; score: number }[] } {
  const scores = new Map<string, { slug: string; group: string; score: number }>();
  for (const rule of CATEGORY_RULES) {
    const hits = (text.match(new RegExp(rule.test.source, "gi")) ?? []).length;
    if (hits === 0) continue;
    const score = rule.weight + Math.min(hits - 1, 2);
    const current = scores.get(rule.slug);
    if (current) current.score += score;
    else scores.set(rule.slug, { slug: rule.slug, group: rule.group, score });
  }
  const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
  return { ranked };
}

/** Every paper-code shaped token in the text, in order of appearance. */
export function detectCodes(text: string): string[] {
  const found: string[] = [];
  const pattern = /\b([A-Z]{2,4})\s?-?\s?(\d{3})\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const code = `${match[1]}${match[2]}`;
    if (!found.includes(code)) found.push(code);
  }
  return found;
}

const NOISE =
  /^(printed\s*pages?|roll\s*no\.?|page\s*\d+|total\s*pages?|name\s*of\s*the\s*subject|time\s*:|maximum\s*marks|note\s*:|b\.?\s*tech\.?|aktu|dr\.?\s*a\.?p\.?j\.?\s*abdul\s*kalam)/i;

/** A printable title taken from the document, not from the filename. */
export function detectTitle(lines: string[]): string | null {
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line.length < 8 || line.length > 120) continue;
    if (NOISE.test(line)) continue;
    if (/^\W+$/.test(line)) continue;
    if (!/[a-zA-Z]{4}/.test(line)) continue;
    // A heading is capitalised and does not read as the tail of a sentence.
    if (!/^[A-Z0-9]/.test(line)) continue;
    if (/\.$/.test(line)) continue;
    if (/^(and|or|the|these|this|for|with|from|where|which)\b/i.test(line)) continue;
    return line.replace(/[|•]+$/g, "").trim();
  }
  return null;
}

let subjectCache: { at: number; rows: DetectedSubject[] } | null = null;

export async function publishedSubjects(): Promise<DetectedSubject[]> {
  if (subjectCache && Date.now() - subjectCache.at < 5 * 60_000) return subjectCache.rows;
  const rows = await all<DetectedSubject>(
    `SELECT id, slug, name, code, semester
       FROM subjects
      WHERE status = 'published' AND is_sample = 0
      ORDER BY semester, code`,
  );
  subjectCache = { at: Date.now(), rows };
  return rows;
}

function normalizeCode(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s-]/g, "").toUpperCase();
}

/**
 * Reads a document's destination from its own text.
 *
 * Precedence: a paper code printed on the page, then the exact subject name,
 * then the filename. The returned `source` says which one was used so the UI can
 * tell the student how much to trust it.
 */
export async function detectDocument(input: {
  fileName: string;
  text: string;
  pageLines?: string[];
  pageCount?: number | null;
  pagesWithText?: number;
  usedOcr?: boolean;
  /** Test seam: an explicit catalogue instead of the live one. */
  subjects?: DetectedSubject[];
}): Promise<SendDetection> {
  const subjects = input.subjects ?? (await publishedSubjects());
  const text = input.text.replace(/\s+/g, " ").trim();
  const upper = text.toUpperCase();
  const pageCount = input.pageCount ?? null;
  const pagesWithText = input.pagesWithText ?? 0;
  const scanned =
    Boolean(input.pageCount) &&
    (pagesWithText / Math.max(1, input.pageCount ?? 1) < 0.25 || text.length < 200);

  const evidence: string[] = [];
  let code: string | null = null;
  let subject: DetectedSubject | null = null;
  let matchedFrom: SendDetection["matchedFrom"] = "none";

  for (const candidate of detectCodes(upper)) {
    const match = subjects.find((row) => normalizeCode(row.code) === candidate);
    if (match) {
      code = match.code;
      subject = match;
      matchedFrom = "code";
      evidence.push(`The document prints paper code ${match.code}.`);
      break;
    }
  }

  if (!subject && text.length > 40) {
    const haystack = text.toLowerCase();
    let best: DetectedSubject | null = null;
    for (const row of subjects) {
      if (row.name.length < 5) continue;
      if (!haystack.includes(row.name.toLowerCase())) continue;
      if (!best || row.name.length > best.name.length) best = row;
    }
    if (best) {
      subject = best;
      code = best.code;
      matchedFrom = "name";
      evidence.push(`The document names the subject "${best.name}".`);
    }
  }

  // Filename is the weakest signal: used only when the content said nothing.
  const nameCode = detectCodes(input.fileName.toUpperCase())[0] ?? null;
  if (!subject && nameCode) {
    const match = subjects.find((row) => normalizeCode(row.code) === nameCode);
    if (match) {
      subject = match;
      code = match.code;
      matchedFrom = "filename";
      evidence.push(`The filename mentions ${match.code}.`);
    }
  }

  const scopes = `${text} ${input.fileName.replace(/[_-]+/g, " ")} ${(input.pageLines ?? []).join(" ")}`;
  const { ranked } = detectCategories(scopes);
  const unitNo = detectUnit(`${input.fileName} ${text.slice(0, 4000)}`);
  const session = detectSession(`${text.slice(0, 6000)} ${input.fileName}`);
  const suggestedTitle = detectTitle([
    ...(input.pageLines ?? []),
    ...text.split(/(?<=[.!?])\s+/).slice(0, 6),
    input.fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "),
  ]);

  if (unitNo) evidence.push(`Unit ${unitNo} is printed in the document.`);
  if (session) evidence.push(`Academic session ${session} is printed.`);
  if (ranked[0]) evidence.push(`Document type reads as ${ranked[0].slug.replace(/-/g, " ")}.`);
  if (scanned) evidence.push("Most pages have no text layer, so the text was read from page images (OCR).");

  const fromContent = matchedFrom === "code" || matchedFrom === "name";
  const source: SendDetection["source"] = fromContent
    ? input.usedOcr
      ? "ocr"
      : "content"
    : subject
      ? "filename"
      : "none";

  let confidence = 0;
  if (subject && fromContent) confidence += 0.6;
  else if (subject) confidence += 0.35;
  if (ranked[0]) confidence += 0.2;
  if (unitNo) confidence += 0.1;
  if (session) confidence += 0.1;
  confidence = Math.min(0.98, Math.round(confidence * 100) / 100);

  return {
    source,
    matchedFrom,
    code,
    subjectId: subject?.id ?? null,
    subjectSlug: subject?.slug ?? null,
    subjectName: subject?.name ?? null,
    semester: subject?.semester ?? null,
    unitNo,
    categorySlug: ranked[0]?.slug ?? null,
    categoryGroup: ranked[0]?.group ?? null,
    session,
    suggestedTitle,
    pageCount,
    pagesWithText,
    scanned,
    confidence,
    evidence: evidence.slice(0, 6),
    categoryCandidates: ranked.slice(0, 3).map((entry) => entry.slug),
  };
}
