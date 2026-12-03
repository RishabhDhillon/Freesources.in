import { all, one } from "../db";

/**
 * Coverage intelligence: what the catalogue actually holds, by subject and
 * resource type, plus a deterministic "collect this next" recommendation.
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

async function countByGroup(subjectId: string, group: string): Promise<number> {
  return Number(
    (await one<{ c: number }>(
      `SELECT COUNT(*) AS c FROM resources r JOIN categories c ON c.id = r.category_id
        WHERE r.subject_id = ? AND r.status = 'published' AND r.is_sample = 0 AND c.group_slug = ?`,
      [subjectId, group],
    ))?.c ?? 0,
  );
}

/** PYQs for a subject, by the academic year recorded on the resource. */
export async function pyqYears(subjectId: string): Promise<number[]> {
  const rows = await all<{ session: string | null }>(
    `SELECT DISTINCT r.session FROM resources r JOIN categories c ON c.id = r.category_id
      WHERE r.subject_id = ? AND r.status = 'published' AND r.is_sample = 0
        AND c.group_slug = 'pyq' AND r.session IS NOT NULL`,
    [subjectId],
  );
  const years = new Set<number>();
  for (const row of rows) {
    for (const match of (row.session ?? "").matchAll(/(20\d{2})/g)) years.add(Number(match[1]));
  }
  return [...years].sort();
}

export async function subjectCoverage(subjectId: string): Promise<SubjectCoverage | null> {
  const subject = await one<{ id: string; name: string; code: string | null; semester: number; programme: string }>(
    `SELECT s.id, s.name, s.code, s.semester, p.short_name AS programme
       FROM subjects s JOIN programmes p ON p.id = s.programme_id
      WHERE s.id = ?`,
    [subjectId],
  );
  if (!subject) return null;

  const published = Number(
    (await one<{ c: number }>("SELECT COUNT(*) AS c FROM resources WHERE subject_id = ? AND status='published' AND is_sample = 0", [
      subjectId,
    ]))?.c ?? 0,
  );
  const pending = Number(
    (await one<{ c: number }>(
      `SELECT COUNT(*) AS c FROM ingestion_jobs j
        WHERE j.state IN ('awaiting_approval','needs_review')
          AND json_extract(j.payload, '$.subjectId') = ?`,
      [subjectId],
    ))?.c ?? 0,
  );

  const notes = await countByGroup(subjectId, "notes");
  const pyq = await countByGroup(subjectId, "pyq");
  const lab = await countByGroup(subjectId, "practical");
  const syllabus = await countByGroup(subjectId, "syllabus");
  const solved = Number(
    (await one<{ c: number }>(
      `SELECT COUNT(*) AS c FROM resources r JOIN categories c ON c.id = r.category_id
        WHERE r.subject_id = ? AND r.status='published' AND r.is_sample = 0 AND c.group_slug = 'pyq'
          AND (r.title LIKE '%Solved%' OR r.title LIKE '%Solution%')`,
      [subjectId],
    ))?.c ?? 0,
  );

  const missing: string[] = [];
  if (notes === 0) missing.push("notes");
  if (pyq === 0) missing.push("PYQs");
  if (solved === 0) missing.push("solved papers");
  if (lab === 0) missing.push("lab material");
  if (syllabus === 0) missing.push("syllabus");

  return {
    ...subject,
    verified: published,
    pending,
    notes,
    pyq,
    solved,
    lab,
    syllabus,
    pyqYears: await pyqYears(subjectId),
    missing,
  };
}

export async function subjectCoverageAll(semester?: number | null): Promise<SubjectCoverage[]> {
  const subjects = await all<{ id: string }>(
    `SELECT s.id FROM subjects s JOIN universities u ON u.id = s.university_id
      WHERE u.slug = 'aktu' AND s.status = 'published' AND s.is_sample = 0
        ${semester ? "AND s.semester = ?" : ""}
      ORDER BY s.semester, s.name`,
    semester ? [semester] : [],
  );
  const rows = await Promise.all(subjects.map((subject) => subjectCoverage(subject.id)));
  return rows.filter((row): row is SubjectCoverage => Boolean(row));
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
