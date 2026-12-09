/**
 * Query templates (Crawler v2, Phase 2).
 *
 * One subject produces several searches instead of one: the code, the branch,
 * the year, a site-limited query and Hindi variants. Results are pooled by the
 * provider loop and deduped by canonical URL, so overlap costs nothing.
 *
 * `query_template_stats` records which template produced candidates and which
 * were accepted; Phase 4 ranks on it.
 */
import type { UniversityProfile } from "../universities/types";

export type TemplateContext = {
  subjectName: string;
  subjectCode?: string | null;
  branchSlug?: string | null;
  programmeSlug?: string;
  semester: number;
  kind: string;
  academicYear?: number | null;
};

export type QueryTemplate = { id: string; query: string };

const KIND_LABELS: Record<string, string> = {
  syllabus: "syllabus",
  notes: "notes pdf",
  pyq: "previous year question paper pdf",
  "solved-papers": "solved question paper pdf",
  "question-bank": "question bank pdf",
  "lab-manual": "lab manual practical file pdf",
};

function branchName(context: TemplateContext): string {
  return context.branchSlug ? context.branchSlug.replace(/-/g, " ").toUpperCase() : "";
}

function prefix(profile?: UniversityProfile | null): string {
  if (!profile) return "AKTU";
  return profile.shortName ?? profile.queryPrefix ?? profile.name;
}

/**
 * Templates for one context. `{code}` is omitted from a template when the
 * subject has no code, rather than left as an empty hole in the query.
 */
export function templatesForContext(
  context: TemplateContext,
  profile?: UniversityProfile | null,
  now = new Date(),
): QueryTemplate[] {
  const label = KIND_LABELS[context.kind] ?? "pdf";
  const branch = branchName(context);
  const code = context.subjectCode ?? "";
  const year = context.academicYear ?? now.getFullYear();
  const domain = profile?.domains?.[0];
  const head = `${prefix(profile)} ${context.programmeSlug?.replace(/-/g, " ") ?? ""}`.trim();
  const aliases = profile?.kindAliases?.[context.kind as keyof typeof profile.kindAliases] ?? [];

  const raw: QueryTemplate[] = [
    { id: "subject_kind", query: `${head} ${branch} semester ${context.semester} ${context.subjectName} ${label}`.replace(/\s+/g, " ") },
    {
      id: "subject_code_unit",
      query: `${context.subjectName} ${code} unit 1 notes pdf`.replace(/\s+/g, " "),
    },
    {
      id: "subject_branch_notes",
      query: `${context.subjectName} handwritten notes ${branch} sem ${context.semester} pdf`.replace(/\s+/g, " "),
    },
    {
      id: "code_pyq_year",
      query: `${code || context.subjectName} previous year paper ${year}`.replace(/\s+/g, " "),
    },
    {
      id: "subject_kind_hindi",
      query: `${context.subjectName} ${label} in hindi pdf`.replace(/\s+/g, " "),
    },
  ];

  if (domain) raw.push({ id: "subject_kind_site", query: `${context.subjectName} ${label} site:${domain}` });
  for (const alias of aliases.slice(0, 2)) {
    raw.push({ id: `alias_${alias.replace(/\W+/g, "_").slice(0, 30)}`, query: `${context.subjectName} ${alias} pdf` });
  }
  if (code) raw.push({ id: "code_notes", query: `${code} notes pdf` });

  const seen = new Set<string>();
  return raw.filter((entry) => {
    const key = entry.query.toLowerCase().trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Records one template use and its candidate/accepted counts. */
export function templateStatKey(templateId: string, university: string, kind: string): string {
  return `${templateId}|${university}|${kind}`;
}
