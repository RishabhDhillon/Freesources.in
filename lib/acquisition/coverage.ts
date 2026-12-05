import { all } from "../db";

/**
 * Coverage intelligence: what the catalogue actually holds, by subject and
 * resource type, plus a deterministic "collect this next" recommendation.
 *
 * Everything is computed by ONE aggregate query per call. The first version
 * asked five questions per subject; with ~60 AKTU subjects that was 300+
 * sequential D1 round trips inside a single request, which is why the copilot's
 * coverage tools timed out on the deployed Worker while the same page felt fine
 * on Node. Correlated subqueries keep the cost flat and the numbers identical.
 */

export type KindCoverage = {
  kind: "notes" | "pyq" | "solved-papers" | "question-bank" | "lab-manual" | "syllabus";
  label: string;
  count: number;
};

export type SubjectCoverage = {
  id: string;
  name: string;
  code: string | null;
  semester: number;
  programme: string;
  verified: number;
  pending: number;
  notes: number;
  pyq: number;
  solved: number;
  lab: number;
  syllabus: number;
  pyqYears: number[];
  missing: string[];
};

const GROUPS = [
  { key: "notes", label: "Notes" },
  { key: "pyq", label: "PYQs" },
  { key: "solved-papers", label: "Solved papers" },
  { key: "lab-manual", label: "Lab material" },
  { key: "syllabus", label: "Syllabus" },
] as const;

type CoverageRow = {
  id: string;
  name: string;
  code: string | null;
  semester: number;
  programme: string;
  verified: number;
  pending: number;
  notes: number;
  pyq: number;
  solved: number;
  lab: number;
  syllabus: number;
  sessions: string | null;
};

const PUBLISHED = "r.status = 'published' AND r.is_sample = 0";

function countIn(group: string): string {
  return `(SELECT COUNT(*) FROM resources r JOIN categories c ON c.id = r.category_id
            WHERE r.subject_id = s.id AND ${PUBLISHED} AND c.group_slug = '${group}')`;
}

const COVERAGE_SELECT = `
  SELECT s.id, s.name, s.code, s.semester, p.short_name AS programme,
    (SELECT COUNT(*) FROM resources r WHERE r.subject_id = s.id AND ${PUBLISHED}) AS verified,
    (SELECT COUNT(*) FROM ingestion_jobs j
      WHERE j.state IN ('awaiting_approval','needs_review')
        AND json_extract(j.payload, '$.subjectId') = s.id) AS pending,
    ${countIn("notes")} AS notes,
    ${countIn("pyq")} AS pyq,
    ${countIn("practical")} AS lab,
    ${countIn("syllabus")} AS syllabus,
    (SELECT COUNT(*) FROM resources r JOIN categories c ON c.id = r.category_id
      WHERE r.subject_id = s.id AND ${PUBLISHED} AND c.group_slug = 'pyq'
        AND (r.title LIKE '%Solved%' OR r.title LIKE '%Solution%')) AS solved,
    (SELECT GROUP_CONCAT(DISTINCT r.session) FROM resources r JOIN categories c ON c.id = r.category_id
      WHERE r.subject_id = s.id AND ${PUBLISHED} AND c.group_slug = 'pyq'
        AND r.session IS NOT NULL AND r.session <> '') AS sessions
  FROM subjects s
  JOIN programmes p ON p.id = s.programme_id
  JOIN universities u ON u.id = s.university_id
 WHERE u.slug = 'aktu' AND s.status = 'published' AND s.is_sample = 0`;

/** Years are parsed from the stored exam session; nothing is inferred. */
function yearsFromSessions(sessions: string | null): number[] {
  const years = new Set<number>();
  for (const match of (sessions ?? "").matchAll(/(20\d{2})/g)) years.add(Number(match[1]));
  return [...years].sort();
}

function shape(row: CoverageRow): SubjectCoverage {
  const notes = Number(row.notes ?? 0);
  const pyq = Number(row.pyq ?? 0);
  const solved = Number(row.solved ?? 0);
  const lab = Number(row.lab ?? 0);
  const syllabus = Number(row.syllabus ?? 0);
  const missing: string[] = [];
  if (notes === 0) missing.push("notes");
  if (pyq === 0) missing.push("PYQs");
  if (solved === 0) missing.push("solved papers");
  if (lab === 0) missing.push("lab material");
  if (syllabus === 0) missing.push("syllabus");
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    semester: Number(row.semester),
    programme: row.programme,
    verified: Number(row.verified ?? 0),
    pending: Number(row.pending ?? 0),
    notes,
    pyq,
    solved,
    lab,
    syllabus,
    pyqYears: yearsFromSessions(row.sessions),
    missing,
  };
}

/** PYQs for a subject, by the academic year recorded on the resource. */
export async function pyqYears(subjectId: string): Promise<number[]> {
  const row = await all<{ sessions: string | null }>(
    `SELECT GROUP_CONCAT(DISTINCT r.session) AS sessions
       FROM resources r JOIN categories c ON c.id = r.category_id
      WHERE r.subject_id = ? AND ${PUBLISHED} AND c.group_slug = 'pyq'
        AND r.session IS NOT NULL AND r.session <> ''`,
    [subjectId],
  );
  return yearsFromSessions(row[0]?.sessions ?? null);
}

export async function subjectCoverage(subjectId: string): Promise<SubjectCoverage | null> {
  const rows = await all<CoverageRow>(`${COVERAGE_SELECT} AND s.id = ?`, [subjectId]);
  return rows[0] ? shape(rows[0]) : null;
}

export async function subjectCoverageAll(semester?: number | null): Promise<SubjectCoverage[]> {
  const rows = await all<CoverageRow>(
    `${COVERAGE_SELECT}${semester ? " AND s.semester = ?" : ""} ORDER BY s.semester, s.name`,
    semester ? [semester] : [],
  );
  return rows.map(shape);
}

export type CoverageRecommendation = {
  subject: SubjectCoverage | null;
  kind: string;
  reason: string;
  action: string;
};

/**
 * Deterministic next-best job: weakest subjects first, notes before PYQs,
 * then missing PYQ years. No model required, so it cannot hallucinate coverage.
 */
export async function recommendNextJob(semester?: number | null): Promise<CoverageRecommendation> {
  const rows = (await subjectCoverageAll(semester)).sort((a, b) => a.verified - b.verified || a.name.localeCompare(b.name));
  const empty = rows.find((row) => row.verified === 0);
  if (empty) {
    return {
      subject: empty,
      kind: "notes",
      reason: `${empty.name} has no verified resources at all (${empty.pending} awaiting approval).`,
      action: `Collect notes for ${empty.name} first, then PYQs and solved papers.`,
    };
  }
  const noNotes = rows.find((row) => row.notes === 0);
  if (noNotes) {
    return {
      subject: noNotes,
      kind: "notes",
      reason: `${noNotes.name} has ${noNotes.verified} verified resource(s) but no notes.`,
      action: `Collect notes for ${noNotes.name}.`,
    };
  }
  const thinPyq = rows.find((row) => row.pyqYears.length < 3);
  if (thinPyq) {
    const years = thinPyq.pyqYears.length ? thinPyq.pyqYears.join(", ") : "none";
    return {
      subject: thinPyq,
      kind: "pyq",
      reason: `${thinPyq.name} has sufficient notes but PYQs only for ${years}.`,
      action: `Collect ${thinPyq.name} PYQs for 2020–2025.`,
    };
  }
  return {
    subject: rows[0] ?? null,
    kind: "pyq",
    reason: rows.length ? "Every listed subject has notes and at least three PYQ years; extend recent years." : "No subjects found.",
    action: rows.length ? `Collect the newest ${rows[0].name} papers.` : "Add AKTU subjects first.",
  };
}

export async function coverageSummary(semester?: number | null) {
  const rows = await subjectCoverageAll(semester);
  return {
    subjects: rows.length,
    verified: rows.reduce((sum, row) => sum + row.verified, 0),
    pending: rows.reduce((sum, row) => sum + row.pending, 0),
    withNotes: rows.filter((row) => row.notes > 0).length,
    withPyq: rows.filter((row) => row.pyq > 0).length,
    withSolved: rows.filter((row) => row.solved > 0).length,
    withLab: rows.filter((row) => row.lab > 0).length,
    missingAnything: rows.filter((row) => row.missing.length > 0).length,
    kinds: GROUPS.map((group) => ({
      key: group.key,
      label: group.label,
      count: rows.reduce((sum, row) => sum + (row[group.key === "solved-papers" ? "solved" : group.key === "lab-manual" ? "lab" : group.key] ?? 0), 0),
    })),
  };
}

/**
 * Catalogue-level coverage by student-facing category, across AKTU subjects.
 * One query; used by the coverage dashboard so a category with no files is
 * visible as a gap instead of simply absent.
 */
export async function categoryCoverage(semester?: number | null): Promise<{ category: string; label: string; items: number; subjects: number }[]> {
  return await all<{ category: string; label: string; items: number; subjects: number }>(
    `SELECT c.group_slug AS category, c.name AS label,
            COUNT(r.id) AS items, COUNT(DISTINCT r.subject_id) AS subjects
       FROM categories c
       LEFT JOIN resources r ON r.category_id = c.id AND r.status = 'published' AND r.is_sample = 0
            AND r.subject_id IN (
              SELECT s.id FROM subjects s JOIN universities u ON u.id = s.university_id
               WHERE u.slug = 'aktu' AND s.status = 'published' AND s.is_sample = 0
               ${semester ? "AND s.semester = ?" : ""}
            )
      GROUP BY c.group_slug, c.name
      HAVING items > 0
      ORDER BY items DESC`,
    semester ? [semester] : [],
  );
}
