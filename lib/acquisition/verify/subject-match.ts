/**
 * Subject matching: is this document about the subject the job was created for?
 *
 * The published syllabus is the ground truth. Its topics come from
 * `subject_topics`, filled by `refreshSubjectTopics()` from the syllabus PDF's
 * text. Without topics the matcher falls back to the subject name and code.
 *
 * A scanned document has no text layer, so the result is `unknown` — never a
 * rejection (spec Phase 1, item 4).
 */
import { all, run } from "../../db";
import { type PdfClass, VERIFY_CONFIG, type VerifyProfile } from "./config";

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "these", "those", "are", "was", "were", "will", "shall",
  "has", "have", "had", "not", "but", "you", "your", "its", "his", "her", "their", "our", "can", "may", "must",
  "into", "onto", "over", "under", "about", "also", "such", "than", "then", "there", "here", "when", "where",
  "which", "what", "who", "how", "why", "all", "any", "each", "other", "some", "only", "more", "most", "unit",
  "units", "chapter", "page", "pages", "note", "notes", "syllabus", "course", "code", "subject", "semester",
  "sem", "btech", "b", "tech",
]);

export type SubjectMatch = {
  status: "matched" | "mismatch" | "unknown";
  codeFound?: string;
  coverage?: number;
  unitsCovered?: number;
  flags: string[];
  notes: string[];
};

export type SubjectTopic = { unitNo: number | null; topicText: string };

function stem(token: string): string {
  return token.replace(/(?:ing|ies|ied|ed|es|s)$/i, "");
}

/** Lowercase content tokens, stopwords removed, light stemming. */
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
    .filter((token) => !STOPWORDS.has(token))
    .map(stem)
    .filter((token) => token.length >= 3);
}

/** Removes the separator characters from a code so BCS-301 matches BCS301. */
export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function findCodes(text: string, profile: VerifyProfile): string[] {
  if (!profile.subjectCodeRegex) return [];
  let pattern: RegExp;
  try {
    pattern = new RegExp(profile.subjectCodeRegex, "gi");
  } catch {
    return [];
  }
  return [...new Set((text.match(pattern) ?? []).map(normalizeCode))];
}

export function matchSubject(input: {
  text: string;
  pdfClass: PdfClass;
  subjectName: string;
  subjectCode?: string | null;
  topics: SubjectTopic[];
  profile: VerifyProfile;
}): SubjectMatch {
  const flags: string[] = [];
  const notes: string[] = [];
  const tokens = tokenize(input.text);
  const hasText = input.pdfClass !== "scanned" && tokens.length >= 30;

  const targetCode = input.subjectCode ? normalizeCode(input.subjectCode) : "";
  const codes = findCodes(input.text, input.profile);

  if (!hasText) {
    flags.push("NEEDS_OCR");
    notes.push("No usable text layer: subject matching needs OCR, so the document goes to a human.");
    // A code can still appear in a text layer of a mostly-image file.
    if (targetCode && codes.includes(targetCode)) {
      return { status: "matched", codeFound: targetCode, flags, notes };
    }
    return { status: "unknown", flags, notes };
  }

  if (targetCode && codes.length) {
    if (codes.includes(targetCode)) {
      return {
        status: "matched",
        codeFound: targetCode,
        coverage: 1,
        unitsCovered: 0,
        flags,
        notes: [`Subject code ${targetCode} found in the document.`],
      };
    }
    notes.push(`The document names ${codes.slice(0, 3).join(", ")} but the job is for ${targetCode}.`);
    return { status: "mismatch", codeFound: codes[0], flags, notes };
  }

  const tokenSet = new Set(tokens);
  const total = input.topics.length;
  let matched = 0;
  const perUnit = new Map<number, { total: number; matched: number }>();

  for (const topic of input.topics) {
    const topicTokens = tokenize(topic.topicText);
    if (!topicTokens.length) continue;
    const hits = topicTokens.filter((token) => tokenSet.has(token)).length;
    const isMatch = hits / topicTokens.length >= VERIFY_CONFIG.subjectMatch.topicHitRatio;
    if (isMatch) matched += 1;
    const key = topic.unitNo ?? 0;
    const bucket = perUnit.get(key) ?? { total: 0, matched: 0 };
    bucket.total += 1;
    if (isMatch) bucket.matched += 1;
    perUnit.set(key, bucket);
  }

  if (total > 0) {
    const coverage = matched / total;
    const unitsCovered = [...perUnit.values()].filter(
      (unit) => unit.total > 0 && unit.matched / unit.total >= VERIFY_CONFIG.subjectMatch.unitCoveredRatio,
    ).length;
    const status = coverage >= VERIFY_CONFIG.subjectMatch.coverageMatch ? "matched" : "unknown";
    notes.push(
      status === "matched"
        ? `${matched} of ${total} syllabus topics found (${Math.round(coverage * 100)}%), ${unitsCovered} unit(s) covered.`
        : `Only ${matched} of ${total} syllabus topics found (${Math.round(coverage * 100)}%).`,
    );
    return { status, coverage: Math.round(coverage * 100) / 100, unitsCovered, flags, notes };
  }

  // Fallback with no syllabus topics: name tokens plus code.
  const nameTokens = tokenize(input.subjectName);
  if (!nameTokens.length) return { status: "unknown", flags, notes };
  const nameHits = nameTokens.filter((token) => tokenSet.has(token)).length / nameTokens.length;
  if (nameHits >= VERIFY_CONFIG.subjectMatch.topicHitRatio) {
    return { status: "matched", coverage: Math.round(nameHits * 100) / 100, flags, notes: ["Subject name found in the document text."] };
  }
  notes.push(`Subject name match is ${Math.round(nameHits * 100)}%.`);
  return { status: "unknown", coverage: Math.round(nameHits * 100) / 100, flags, notes };
}

/* ------------------------------------------------------------------ topics */

/**
 * Splits syllabus text into per-unit topics. A unit heading starts a new unit;
 * topics inside it are delimited by commas, semicolons and newlines.
 */
export function extractTopicsFromSyllabus(
  text: string,
  unitHeadingRegex: string,
): SubjectTopic[] {
  const heading = new RegExp(unitHeadingRegex, "gi");
  const marks: { index: number; unitNo: number }[] = [];
  for (const match of text.matchAll(heading)) {
    const digits = match[0].match(/\d+/)?.[0];
    marks.push({ index: match.index ?? 0, unitNo: digits ? Number(digits) : marks.length + 1 });
  }

  const chunks: { unitNo: number | null; body: string }[] = [];
  if (!marks.length) {
    chunks.push({ unitNo: null, body: text });
  } else {
    for (let i = 0; i < marks.length; i += 1) {
      const start = marks[i].index + marks[i].unitNo.toString().length;
      const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
      chunks.push({ unitNo: marks[i].unitNo, body: text.slice(start, end) });
    }
  }

  const topics: SubjectTopic[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    for (const raw of chunk.body.split(/[,;\n•·|]+/)) {
      const topic = raw.replace(/\s+/g, " ").trim();
      if (topic.length < 4 || topic.length > 160) continue;
      const key = `${chunk.unitNo ?? 0}:${topic.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      topics.push({ unitNo: chunk.unitNo, topicText: topic });
      if (topics.length >= 400) return topics;
    }
  }
  return topics;
}

/** Reads the topics stored for a subject, ordered by unit. */
export async function loadSubjectTopics(subjectId: string): Promise<SubjectTopic[]> {
  if (!subjectId) return [];
  try {
    const rows = await all<{ unit_no: number | null; topic_text: string }>(
      "SELECT unit_no, topic_text FROM subject_topics WHERE subject_id = ? ORDER BY unit_no, topic_text",
      [subjectId],
    );
    return rows.map((row) => ({ unitNo: row.unit_no, topicText: row.topic_text }));
  } catch {
    // A database without the table (older deployment) must not break verification.
    return [];
  }
}

/** Replaces a subject's stored topics with those extracted from syllabus text. */
export async function refreshSubjectTopics(
  subjectId: string,
  syllabusText: string,
  unitHeadingRegex: string,
): Promise<number> {
  const topics = extractTopicsFromSyllabus(syllabusText, unitHeadingRegex);
  await run("DELETE FROM subject_topics WHERE subject_id = ?", [subjectId]);
  for (const [index, topic] of topics.entries()) {
    await run(
      `INSERT OR IGNORE INTO subject_topics (id, subject_id, unit_no, topic_text)
       VALUES (?, ?, ?, ?)`,
      [`${subjectId}-${index}`, subjectId, topic.unitNo, topic.topicText],
    );
  }
  return topics.length;
}
