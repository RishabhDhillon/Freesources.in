import { cache } from "react";

import { all, one } from "./db";

/**
 * The single public resource catalogue.
 *
 * The site used to have two disconnected stores: `resources` (what every
 * student-facing page queried) and `revision_sheets` (where all 92 generated
 * PDFs actually lived). Students therefore saw nothing on a subject page.
 *
 * This module is the one discovery mechanism both tables feed into. Every
 * student-facing page and the public API read from here, so a PDF that is
 * stored, associated and published is visible by definition — there is no
 * second query path that could disagree.
 *
 * Navigation is AKTU → B.Tech → branch → semester → subject → category → unit
 * → PDF. A subject page lists categories, a category page lists its units, and
 * a unit page lists the PDFs for that category and unit only.
 */

export type CatalogueSection =
  | "short-notes"
  | "detailed-notes"
  | "previous-year-questions"
  | "solved-papers"
  | "one-page-notes"
  | "formula-sheets"
  | "important-questions"
  | "syllabus"
  | "lab-manuals"
  | "assignments"
  | "other";

export const SECTION_ORDER: CatalogueSection[] = [
  "short-notes",
  "detailed-notes",
  "previous-year-questions",
  "solved-papers",
  "one-page-notes",
  "formula-sheets",
  "important-questions",
  "syllabus",
  "lab-manuals",
  "assignments",
  "other",
];

export const SECTION_LABELS: Record<CatalogueSection, string> = {
  "short-notes": "Short Notes",
  "detailed-notes": "Detailed Notes",
  "previous-year-questions": "Previous Year Questions",
  "solved-papers": "Solved Papers",
  "one-page-notes": "One-Page Revision Notes",
  "formula-sheets": "Formula Sheets",
  "important-questions": "Important Questions",
  syllabus: "Syllabus",
  "lab-manuals": "Lab Manuals & Practicals",
  assignments: "Assignments",
  other: "Other Resources",
};

/** One-line explanation shown under each category card. */
export const SECTION_BLURBS: Record<CatalogueSection, string> = {
  "short-notes": "Condensed unit-wise notes for quick reading before class.",
  "detailed-notes": "Full-syllabus typed notes covering every topic in depth.",
  "previous-year-questions": "University papers from past end-semester exams.",
  "solved-papers": "Past papers with worked solutions.",
  "one-page-notes": "A single page that condenses the whole unit.",
  "formula-sheets": "Every formula, symbol meaning and condition of use.",
  "important-questions": "Repeatedly asked questions and question banks.",
  syllabus: "Official scheme and unit-wise topic list.",
  "lab-manuals": "Lab manuals, experiment lists and practical files.",
  assignments: "Solved and unsolved assignments.",
  other: "Anything else that belongs to this subject.",
};

/** Categories that are always offered on a subject page, in order. */
export const CATALOGUE_CATEGORIES: CatalogueSection[] = SECTION_ORDER;

export function isCatalogueSection(value: string): value is CatalogueSection {
  return (SECTION_ORDER as string[]).includes(value);
}

export function categoryHref(subjectSlug: string, section: CatalogueSection): string {
  return `/subjects/${subjectSlug}/${section}`;
}

export type CatalogueItem = {
  id: string;
  title: string;
  source: "resource" | "revision-sheet";
  section: CatalogueSection;
  sectionLabel: string;
  typeLabel: string;
  unitNo: number | null;
  unitTitle: string | null;
  subjectId: string;
  subjectCode: string | null;
  subjectName: string;
  origin: string;
  originLabel: string;
  verification: string;
  sizeBytes: number | null;
  session: string | null;
  updatedAt: string;
  fileName: string | null;
  /** Resource detail page, when one exists. */
  openHref: string | null;
  /** Reader with Parrot AI beside the document. */
  previewHref: string | null;
  /** Attachment download. */
  downloadHref: string | null;
};

export type CatalogueUnit = {
  unitNo: number;
  title: string | null;
  itemCount: number;
};

export type SubjectCatalogue = {
  subject: {
    id: string;
    slug: string;
    name: string;
    code: string | null;
    semester: number;
    credits: string | null;
    universityName: string;
    universityShort: string;
    universitySlug: string;
    programmeName: string;
    programmeShort: string;
    programmeSlug: string;
    branchName: string | null;
    branchSlug: string | null;
  };
  units: CatalogueUnit[];
  items: CatalogueItem[];
  /** Only non-empty sections, in display order. */
  sections: { section: CatalogueSection; label: string; items: CatalogueItem[] }[];
  /** Subject-level files (no unit association) that still belong to every unit page. */
  subjectLevel: CatalogueItem[];
};

/** A category card on the subject dashboard. */
export type CatalogueCategorySummary = {
  section: CatalogueSection;
  label: string;
  blurb: string;
  itemCount: number;
  unitCount: number;
  /** Units that actually hold a file of this category, ascending. */
  units: number[];
  /** True for the ten named student-facing categories. */
  primary: boolean;
};

const NOTE_CATEGORIES = new Set([
  "digital-notes",
  "handwritten-notes",
  "toppers-notes",
  "unit-wise-notes",
  "notes",
  "short-notes",
  "revision-notes",
]);

const IMPORTANT_CATEGORIES = new Set(["important-questions", "question-bank", "quantum"]);

function sectionForResource(categorySlug: string, groupSlug: string): CatalogueSection {
  const slug = categorySlug.toLowerCase();
  if (groupSlug === "pyq") {
    if (slug.includes("solved")) return "solved-papers";
    if (IMPORTANT_CATEGORIES.has(slug)) return "important-questions";
    return "previous-year-questions";
  }
  if (groupSlug === "syllabus") return "syllabus";
  if (groupSlug === "practical") return "lab-manuals";
  if (slug.includes("one-page")) return "one-page-notes";
  if (slug.includes("formula")) return "formula-sheets";
  if (slug.includes("key-concept")) return "short-notes";
  if (IMPORTANT_CATEGORIES.has(slug)) return "important-questions";
  if (slug.includes("assignment")) return "assignments";
  if (slug.includes("detailed") || slug === "digital-notes") return "detailed-notes";
  if (slug.includes("revision")) return "one-page-notes";
  if (NOTE_CATEGORIES.has(slug)) return "short-notes";
  return "other";
}

/**
 * The student-facing section a raw category slug appears under. Used by
 * Send to OKNotes so the link it returns is a page that really lists the file.
 */
export function publicSectionForCategory(categorySlug: string, groupSlug: string): CatalogueSection {
  return sectionForResource(categorySlug, groupSlug);
}

function sectionForSheet(kind: string): CatalogueSection {
  if (kind === "one-page-notes") return "one-page-notes";
  if (kind === "formula-sheet") return "formula-sheets";
  // Key-concept sheets are condensed concept notes, not question banks.
  return "short-notes";
}

function originLabel(origin: string): string {
  if (origin === "oknotes-self-made") return "OKNotes Self-Made";
  if (origin === "external-collected") return "External Source";
  return origin;
}

export async function findSubjectBySlug(slug: string) {
  return await one<{
    id: string;
    slug: string;
    name: string;
    code: string | null;
    semester: number;
    credits: string | null;
    universityName: string;
    universityShort: string;
    universitySlug: string;
    programmeName: string;
    programmeShort: string;
    programmeSlug: string;
    branchName: string | null;
    branchSlug: string | null;
  }>(
    `SELECT s.id, s.slug, s.name, s.code, s.semester, s.credits,
            u.name AS universityName, u.short_name AS universityShort, u.slug AS universitySlug,
            p.name AS programmeName, p.short_name AS programmeShort, p.slug AS programmeSlug,
            b.name AS branchName, b.slug AS branchSlug
       FROM subjects s
       JOIN universities u ON u.id = s.university_id
       JOIN programmes p ON p.id = s.programme_id
       LEFT JOIN branches b ON b.id = s.branch_id
      WHERE s.slug = ? AND s.status = 'published'`,
    [slug],
  );
}

/** Verified unit list for a subject (empty when the scheme has not been seeded). */
export async function listUnits(subjectId: string): Promise<CatalogueUnit[]> {
  const rows = await all<{ unitNo: number; title: string | null }>(
    `SELECT su.unit_no AS unitNo, su.title
       FROM syllabus_units su
       JOIN syllabus_versions sv ON sv.id = su.syllabus_version_id
       JOIN curricula c ON c.id = sv.curriculum_id
      WHERE su.subject_id = ? AND c.scheme_label = 'B.Tech CSE 2023-24'
      GROUP BY su.unit_no
      ORDER BY su.unit_no`,
    [subjectId],
  );
  return rows.map((row) => ({ unitNo: Number(row.unitNo), title: row.title, itemCount: 0 }));
}

/**
 * Every visible item for one subject, from both stores.
 *
 * Deliberately one function: the subject page, the category page, the unit page
 * and the public API all call it, so they cannot drift apart again.
 */
export async function listCatalogueItems(subjectId: string, subjectCode: string | null, subjectName: string): Promise<CatalogueItem[]> {
  const resourceRows = await all<{
    id: string;
    slug: string;
    title: string;
    unitNo: number | null;
    session: string | null;
    origin: string | null;
    verification: string | null;
    updatedAt: string;
    categorySlug: string;
    categoryName: string;
    groupSlug: string;
    fileId: string | null;
    sizeBytes: number | null;
    fileName: string | null;
  }>(
    `SELECT r.id, r.slug, r.title, r.unit_no AS unitNo, r.session,
            r.content_origin AS origin, r.verification_status AS verification,
            COALESCE(r.published_at, r.updated_at, r.created_at) AS updatedAt,
            c.slug AS categorySlug, c.name AS categoryName, c.group_slug AS groupSlug,
            f.id AS fileId, f.size_bytes AS sizeBytes, f.original_name AS fileName
       FROM resources r
       JOIN categories c ON c.id = r.category_id
       LEFT JOIN resource_files f ON f.resource_id = r.id AND f.is_primary = 1
      WHERE r.subject_id = ? AND r.status = 'published' AND r.is_sample = 0
      ORDER BY c.sort_order, r.title`,
    [subjectId],
  );

  const items: CatalogueItem[] = [];

  for (const row of resourceRows) {
    // A catalogue entry with no retrievable file is not shown; it is reported by
    // the visibility health check instead of becoming a dead link.
    if (!row.fileId) continue;
    const section = sectionForResource(row.categorySlug, row.groupSlug);
    items.push({
      id: row.id,
      title: row.title,
      source: "resource",
      section,
      sectionLabel: SECTION_LABELS[section],
      typeLabel: row.categoryName,
      unitNo: row.unitNo === null || row.unitNo === undefined ? null : Number(row.unitNo),
      unitTitle: null,
      subjectId,
      subjectCode,
      subjectName,
      origin: row.origin ?? "external-collected",
      originLabel: originLabel(row.origin ?? "external-collected"),
      verification: row.verification ?? "unverified",
      sizeBytes: row.sizeBytes === null || row.sizeBytes === undefined ? null : Number(row.sizeBytes),
      session: row.session,
      updatedAt: String(row.updatedAt),
      fileName: row.fileName,
      openHref: `/resource/${row.slug}`,
      // "Preview" opens the reader, where Parrot sits beside the page. The raw
      // PDF stays available through /api/preview and the reader's own toolbar.
      previewHref: `/read/${row.fileId}`,
      downloadHref: `/api/download/${row.fileId}`,
    });
  }

  const sheets = await all<{
    id: string;
    kind: string;
    title: string;
    unitNo: number;
    unitTitle: string | null;
    sizeBytes: number;
    origin: string;
    verification: string;
    generatedAt: string;
  }>(
    `SELECT id, kind, title, unit_no AS unitNo, unit_title AS unitTitle, size_bytes AS sizeBytes,
            content_origin AS origin, verification_status AS verification, generated_at AS generatedAt
       FROM revision_sheets
      WHERE subject_id = ?
      ORDER BY unit_no, kind`,
    [subjectId],
  );

  for (const sheet of sheets) {
    const section = sectionForSheet(sheet.kind);
    items.push({
      id: sheet.id,
      title: sheet.title,
      source: "revision-sheet",
      section,
      sectionLabel: SECTION_LABELS[section],
      typeLabel:
        sheet.kind === "one-page-notes"
          ? "One-page notes"
          : sheet.kind === "formula-sheet"
            ? "Formula sheet"
            : "Key-concept sheet",
      unitNo: Number(sheet.unitNo),
      unitTitle: sheet.unitTitle,
      subjectId,
      subjectCode,
      subjectName,
      origin: sheet.origin,
      originLabel: originLabel(sheet.origin),
      verification: sheet.verification,
      sizeBytes: Number(sheet.sizeBytes ?? 0),
      session: null,
      updatedAt: String(sheet.generatedAt),
      fileName: null,
      openHref: null,
      previewHref: `/read/${sheet.id}`,
      downloadHref: `/api/revision/${sheet.id}`,
    });
  }

  return items;
}

function groupSections(items: CatalogueItem[]) {
  return SECTION_ORDER.map((section) => ({
    section,
    label: SECTION_LABELS[section],
    items: items.filter((item) => item.section === section),
  })).filter((entry) => entry.items.length > 0);
}

/**
 * Everything a subject page (and the public catalogue API) needs.
 *
 * Memoised per request: `generateMetadata`, the page body, the category page
 * and the unit pages all ask for the same subject, and each used to reload the
 * whole catalogue.
 */
export const getSubjectCatalogue = cache(async function getSubjectCatalogue(
  slug: string,
): Promise<SubjectCatalogue | null> {
  const subject = await findSubjectBySlug(slug);
  if (!subject) return null;

  const [items, units] = await Promise.all([
    listCatalogueItems(subject.id, subject.code, subject.name),
    listUnits(subject.id),
  ]);

  // Unit titles come from the verified scheme; revision sheets also carry their
  // own, which is used when the scheme has no title for that unit.
  const titleByUnit = new Map<number, string | null>();
  for (const unit of units) titleByUnit.set(unit.unitNo, unit.title);
  for (const item of items) {
    if (item.unitNo && item.unitTitle && !titleByUnit.get(item.unitNo)) {
      titleByUnit.set(item.unitNo, item.unitTitle);
    }
  }

  const withTitles = items.map((item) =>
    item.unitNo ? { ...item, unitTitle: item.unitTitle ?? titleByUnit.get(item.unitNo) ?? null } : item,
  );

  const unitsOut: CatalogueUnit[] = units.map((unit) => ({
    ...unit,
    title: unit.title ?? titleByUnit.get(unit.unitNo) ?? null,
    itemCount: withTitles.filter((item) => item.unitNo === unit.unitNo).length,
  }));

  // A unit that only exists because a sheet references it (scheme not seeded)
  // still has to be reachable.
  for (const item of withTitles) {
    if (!item.unitNo) continue;
    if (unitsOut.some((unit) => unit.unitNo === item.unitNo)) continue;
    unitsOut.push({
      unitNo: item.unitNo,
      title: item.unitTitle ?? null,
      itemCount: withTitles.filter((entry) => entry.unitNo === item.unitNo).length,
    });
  }
  unitsOut.sort((a, b) => a.unitNo - b.unitNo);

  return {
    subject,
    units: unitsOut,
    items: withTitles,
    sections: groupSections(withTitles),
    subjectLevel: withTitles.filter((item) => !item.unitNo),
  };
});

/** All items for one unit, plus subject-wide files that apply to every unit. */
export const getUnitCatalogue = cache(async function getUnitCatalogue(slug: string, unitNo: number) {
  const catalogue = await getSubjectCatalogue(slug);
  if (!catalogue) return null;
  const unit = catalogue.units.find((entry) => entry.unitNo === unitNo) ?? null;
  const unitItems = catalogue.items.filter((item) => item.unitNo === unitNo);
  if (!unit && unitItems.length === 0) return null;
  return {
    subject: catalogue.subject,
    units: catalogue.units,
    unit: unit ?? { unitNo, title: null, itemCount: unitItems.length },
    items: [...unitItems, ...catalogue.subjectLevel],
    unitItems,
    subjectLevel: catalogue.subjectLevel,
    sections: groupSections([...unitItems, ...catalogue.subjectLevel]),
  };
});

/**
 * Category summaries for the subject dashboard: all ten student-facing
 * categories are always offered, with counts and the units that hold files.
 */
export function summarizeCategories(catalogue: SubjectCatalogue): CatalogueCategorySummary[] {
  return CATALOGUE_CATEGORIES.map((section) => {
    const items = catalogue.items.filter((item) => item.section === section);
    const units = [...new Set(items.map((item) => item.unitNo).filter((n): n is number => Boolean(n)))].sort(
      (a, b) => a - b,
    );
    return {
      section,
      label: SECTION_LABELS[section],
      blurb: SECTION_BLURBS[section],
      itemCount: items.length,
      unitCount: units.length,
      units,
      primary: section !== "other",
    };
  });
}

/** Category page: one subject's section, with units for that section only. */
export const getCategoryCatalogue = cache(async function getCategoryCatalogue(
  slug: string,
  section: CatalogueSection,
) {
  const catalogue = await getSubjectCatalogue(slug);
  if (!catalogue) return null;

  const items = catalogue.items.filter((item) => item.section === section);
  const unitNumbers = [
    ...new Set(items.map((item) => item.unitNo).filter((n): n is number => Boolean(n))),
  ].sort((a, b) => a - b);

  const units = unitNumbers.map((unitNo) => {
    const known = catalogue.units.find((entry) => entry.unitNo === unitNo);
    const unitItems = items.filter((item) => item.unitNo === unitNo);
    return {
      unitNo,
      title: known?.title ?? unitItems.find((item) => item.unitTitle)?.unitTitle ?? null,
      itemCount: unitItems.length,
    };
  });

  // Units that exist in the scheme but have no file in this category are still
  // listed, so a student can see what is missing instead of guessing.
  const emptyUnits = catalogue.units
    .filter((unit) => !unitNumbers.includes(unit.unitNo))
    .map((unit) => ({ unitNo: unit.unitNo, title: unit.title, itemCount: 0 }));

  return {
    subject: catalogue.subject,
    section,
    label: SECTION_LABELS[section],
    blurb: SECTION_BLURBS[section],
    units: [...units, ...emptyUnits].sort((a, b) => a.unitNo - b.unitNo),
    items,
    unitItems: items.filter((item) => item.unitNo !== null),
    subjectLevel: items.filter((item) => item.unitNo === null),
    categories: summarizeCategories(catalogue),
  };
});

/** Unit page inside a category: only this category's files for this unit. */
export const getCategoryUnitCatalogue = cache(async function getCategoryUnitCatalogue(
  slug: string,
  section: CatalogueSection,
  unitNo: number,
) {
  const category = await getCategoryCatalogue(slug, section);
  if (!category) return null;

  const unit = category.units.find((entry) => entry.unitNo === unitNo) ?? null;
  const unitItems = category.items.filter((item) => item.unitNo === unitNo);
  if (!unit && unitItems.length === 0) return null;

  return {
    subject: category.subject,
    section: category.section,
    label: category.label,
    blurb: category.blurb,
    categories: category.categories,
    units: category.units,
    unit: unit ?? { unitNo, title: null, itemCount: unitItems.length },
    unitItems,
    subjectLevel: category.subjectLevel,
  };
});

/**
 * OKNotes self-made sheets across every subject.
 *
 * The global Notes and Resources pages list collected files from `resources`;
 * without this feed the ~100 generated PDFs would only be reachable by first
 * choosing the right subject, branch and semester.
 */
export async function listSelfMadeSheets(
  options: { q?: string; sections?: CatalogueSection[]; page?: number; pageSize?: number } = {},
): Promise<{ items: CatalogueItem[]; total: number; page: number; pages: number }> {
  const q = (options.q ?? "").trim();
  const pageSize = Math.min(Math.max(options.pageSize ?? 9, 1), 48);
  const page = Math.max(options.page ?? 1, 1);

  const clauses = ["s.status = 'published'"];
  const params: unknown[] = [];
  if (q) {
    const like = `%${q}%`;
    clauses.push("(rs.title LIKE ? OR s.name LIKE ? OR IFNULL(s.code,'') LIKE ? OR IFNULL(rs.unit_title,'') LIKE ?)");
    params.push(like, like, like, like);
  }

  const rows = await all<{
    id: string;
    kind: string;
    title: string;
    unitNo: number;
    unitTitle: string | null;
    sizeBytes: number;
    origin: string;
    verification: string;
    generatedAt: string;
    subjectId: string;
    subjectName: string;
    subjectCode: string | null;
  }>(
    `SELECT rs.id, rs.kind, rs.title, rs.unit_no AS unitNo, rs.unit_title AS unitTitle,
            rs.size_bytes AS sizeBytes, rs.content_origin AS origin,
            rs.verification_status AS verification, rs.generated_at AS generatedAt,
            s.id AS subjectId, s.name AS subjectName, s.code AS subjectCode
       FROM revision_sheets rs
       JOIN subjects s ON s.id = rs.subject_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY rs.generated_at DESC, s.code, rs.unit_no`,
    params,
  );

  const sectionFilter = options.sections?.length ? new Set(options.sections) : null;
  const items: CatalogueItem[] = rows
    .map((row) => {
      const section = sectionForSheet(row.kind);
      return {
        id: row.id,
        title: row.title,
        source: "revision-sheet" as const,
        section,
        sectionLabel: SECTION_LABELS[section],
        typeLabel:
          row.kind === "one-page-notes"
            ? "One-page notes"
            : row.kind === "formula-sheet"
              ? "Formula sheet"
              : "Key-concept sheet",
        unitNo: Number(row.unitNo),
        unitTitle: row.unitTitle,
        subjectId: row.subjectId,
        subjectCode: row.subjectCode,
        subjectName: row.subjectName,
        origin: row.origin,
        originLabel: originLabel(row.origin),
        verification: row.verification,
        sizeBytes: Number(row.sizeBytes ?? 0),
        session: null,
        updatedAt: String(row.generatedAt),
        fileName: null,
        openHref: null,
        previewHref: `/read/${row.id}`,
        downloadHref: `/api/revision/${row.id}`,
      } satisfies CatalogueItem;
    })
    .filter((item) => !sectionFilter || sectionFilter.has(item.section));

  const total = items.length;
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * Cross-subject lookup used by Parrot AI: find the catalogue for a subject named
 * or coded by the student, so an answer offers real stored PDFs before writing
 * new prose.
 */
export async function findSubjectMatches(input: { subject?: string | null; code?: string | null; semester?: string | null }) {
  const code = (input.code ?? "").trim().toUpperCase();
  const name = (input.subject ?? "").trim();

  let subject: { id: string; slug: string; name: string; code: string | null } | undefined;
  if (code) {
    subject = await one("SELECT id, slug, name, code FROM subjects WHERE UPPER(code) = ? AND status='published' LIMIT 1", [code]);
  }
  if (!subject && name) {
    subject = await one(
      `SELECT id, slug, name, code FROM subjects
        WHERE status='published' AND (LOWER(name) = LOWER(?) OR name LIKE ?)
        ORDER BY CASE WHEN LOWER(name) = LOWER(?) THEN 0 ELSE 1 END, semester LIMIT 1`,
      [name, `%${name}%`, name],
    );
  }
  if (!subject) return null;

  const items = await listCatalogueItems(subject.id, subject.code, subject.name);
  return { subject, items };
}

/**
 * Resolves a subject mentioned in free text ("BCS301 notes", "Data Structures
 * unit 3"). Used by Parrot so a chat answer can be attached to the real library
 * record instead of living only in the conversation.
 */
export async function findSubjectInText(text: string) {
  const code = text.match(/\b([A-Z]{2,4}\s?\d{3})\b/)?.[1]?.replace(/\s/g, "").toUpperCase();
  if (code) {
    const byCode = await one<{ id: string; slug: string; name: string; code: string | null }>(
      "SELECT id, slug, name, code FROM subjects WHERE UPPER(code) = ? AND status = 'published' LIMIT 1",
      [code],
    );
    if (byCode) return byCode;
  }

  // Longest subject name mentioned wins, so "Data Structures Lab" is not
  // resolved to "Data Structures".
  const subjects = await all<{ id: string; slug: string; name: string; code: string | null }>(
    `SELECT id, slug, name, code FROM subjects WHERE status = 'published' AND semester IS NOT NULL`,
  );
  const haystack = text.toLowerCase();
  let best: { id: string; slug: string; name: string; code: string | null } | null = null;
  for (const subject of subjects) {
    if (subject.name.length < 5) continue;
    if (!haystack.includes(subject.name.toLowerCase())) continue;
    if (!best || subject.name.length > best.name.length) best = subject;
  }
  return best;
}

/** True when a stored catalogue item is reachable through the public API shape. */
export function isPubliclyReachable(item: CatalogueItem): boolean {
  return Boolean(item.previewHref && item.downloadHref);
}
