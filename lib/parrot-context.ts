import { one } from "./db";
import {
  getCategoryCatalogue,
  getCategoryUnitCatalogue,
  getSubjectCatalogue,
  isCatalogueSection,
  type CatalogueSection,
} from "./catalogue";

/**
 * Turns the URL the student is actually looking at into verified catalogue
 * facts for Parrot AI.
 *
 * Parrot previously received only a free-text topic ("Data Structures") and had
 * to guess everything else. Guessing produced answers about the wrong semester
 * and, worse, a PDF filed against a subject the student was not reading. This
 * module reads the route, looks the records up in the same catalogue every page
 * uses, and reports nothing that is not in the database.
 */

export type ParrotPageContext = {
  path: string | null;
  kind: "subject" | "category" | "unit" | "resource" | "other";
  subject: {
    id: string;
    slug: string;
    name: string;
    code: string | null;
    semester: number;
    universityShort: string;
    programmeShort: string;
    branchName: string | null;
    credits: string | null;
  } | null;
  section: CatalogueSection | null;
  sectionLabel: string | null;
  unitNo: number | null;
  unitTitle: string | null;
  /** Real number of catalogue files visible for this page's scope. */
  fileCount: number | null;
  /** One factual sentence for the model, or "" when the route carries nothing useful. */
  line: string;
};

const EMPTY: ParrotPageContext = {
  path: null,
  kind: "other",
  subject: null,
  section: null,
  sectionLabel: null,
  unitNo: null,
  unitTitle: null,
  fileCount: null,
  line: "",
};

function cleanPath(value: string | null | undefined): string | null {
  if (!value) return null;
  // Only the path is used; a full URL or query string could inject text.
  const path = value.split("?")[0].split("#")[0].trim();
  if (!path.startsWith("/") || path.length > 200) return null;
  return path;
}

function describe(context: Omit<ParrotPageContext, "line">): string {
  const subject = context.subject;
  if (!subject) return "";
  const parts: string[] = [];
  parts.push(
    `The student is reading ${subject.universityShort} ${subject.programmeShort}${subject.branchName ? ` ${subject.branchName}` : ""} semester ${subject.semester} subject ${subject.name}${subject.code ? ` (${subject.code})` : ""}.`,
  );
  if (context.sectionLabel) parts.push(`Page category: ${context.sectionLabel}.`);
  if (context.unitNo) {
    parts.push(`Page unit: Unit ${context.unitNo}${context.unitTitle ? ` — ${context.unitTitle}` : ""}.`);
  }
  if (context.fileCount !== null) parts.push(`The catalogue currently holds ${context.fileCount} file(s) for this exact page.`);
  return parts.join(" ");
}

export async function resolveParrotPage(
  pathInput: string | null | undefined,
  titleInput?: string | null,
): Promise<ParrotPageContext> {
  const path = cleanPath(pathInput);
  if (!path) return { ...EMPTY, path: null };

  const segments = path.split("/").filter(Boolean);

  // /subjects/[slug]/[category]/[unit]
  if (segments[0] === "subjects" && segments[1]) {
    const slug = decodeURIComponent(segments[1]);

    if (segments.length === 2) {
      const catalogue = await getSubjectCatalogue(slug);
      if (!catalogue) return { ...EMPTY, path };
      const base = {
        ...EMPTY,
        path,
        kind: "subject" as const,
        subject: catalogue.subject,
        fileCount: catalogue.items.length,
      };
      return { ...base, line: describe(base) };
    }

    const sectionSegment = segments[2];

    // Legacy /subjects/[slug]/unit/[n]
    if (sectionSegment === "unit" && segments[3]) {
      const unitNo = Number(segments[3]);
      const catalogue = await getSubjectCatalogue(slug);
      if (!catalogue || !Number.isInteger(unitNo)) return { ...EMPTY, path };
      const unit = catalogue.units.find((entry) => entry.unitNo === unitNo) ?? null;
      const base = {
        ...EMPTY,
        path,
        kind: "unit" as const,
        subject: catalogue.subject,
        unitNo,
        unitTitle: unit?.title ?? null,
        fileCount: catalogue.items.filter((item) => item.unitNo === unitNo).length,
      };
      return { ...base, line: describe(base) };
    }

    if (!isCatalogueSection(sectionSegment)) return { ...EMPTY, path };
    const section = sectionSegment;

    if (segments.length === 3) {
      const category = await getCategoryCatalogue(slug, section);
      if (!category) return { ...EMPTY, path };
      const base = {
        ...EMPTY,
        path,
        kind: "category" as const,
        subject: category.subject,
        section,
        sectionLabel: category.label,
        fileCount: category.items.length,
      };
      return { ...base, line: describe(base) };
    }

    const unitNo = Number(segments[3]);
    if (!Number.isInteger(unitNo)) return { ...EMPTY, path };
    const unitPage = await getCategoryUnitCatalogue(slug, section, unitNo);
    if (!unitPage) return { ...EMPTY, path };
    const base = {
      ...EMPTY,
      path,
      kind: "unit" as const,
      subject: unitPage.subject,
      section,
      sectionLabel: unitPage.label,
      unitNo,
      unitTitle: unitPage.unit.title,
      fileCount: unitPage.unitItems.length,
    };
    return { ...base, line: describe(base) };
  }

  // /resource/[slug] — the detail page for one stored PDF.
  if (segments[0] === "resource" && segments[1]) {
    const row = await one<{ subjectSlug: string }>(
      `SELECT s.slug AS subjectSlug FROM resources r JOIN subjects s ON s.id = r.subject_id WHERE r.slug = ?`,
      [decodeURIComponent(segments[1])],
    );
    if (!row) return { ...EMPTY, path };
    const resolved = await resolveParrotPage(`/subjects/${row.subjectSlug}`);
    return { ...resolved, path, kind: "resource" };
  }

  // Any other page: keep the path and the title the browser actually shows.
  const title = (titleInput ?? "").trim().slice(0, 140);
  return {
    ...EMPTY,
    path,
    line: title ? `The student is on ${title} (${path}).` : `The student is on ${path}.`,
  };
}
