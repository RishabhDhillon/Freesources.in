import { all } from "../db";

/**
 * Deterministic command parser for the admin acquisition console.
 *
 * The copilot can pass an already-structured task, but operators also type
 * plain sentences. Parsing them locally (no model, no key) keeps the command
 * interface usable when the AI provider is unavailable and makes the parser
 * unit-testable. The parser never invents a subject id: it matches against the
 * subjects actually in the database and leaves the name as typed otherwise.
 */

export type CommandIntent = "research" | "collect" | "coverage" | "unknown";

export type ResourceKind = "notes" | "pyq" | "solved-papers" | "question-bank" | "lab-manual" | "syllabus";

export const KIND_LABELS: Record<ResourceKind, string> = {
  notes: "Lecture notes",
  pyq: "Previous year papers",
  "solved-papers": "Solved papers",
  "question-bank": "Question bank",
  "lab-manual": "Lab manual / practical",
  syllabus: "Syllabus",
};

export const KIND_CATEGORY: Record<ResourceKind, string> = {
  notes: "digital-notes",
  pyq: "previous-year-papers",
  "solved-papers": "previous-year-papers",
  "question-bank": "question-bank",
  "lab-manual": "lab-manual",
  syllabus: "syllabus",
};

export type SubjectRow = { id: string; name: string; code: string | null; semester: number };

export type ParsedCommand = {
  raw: string;
  intent: CommandIntent;
  subjectId: string | null;
  subjectName: string | null;
  subjectCode: string | null;
  semester: number | null;
  kinds: ResourceKind[];
  yearFrom: number | null;
  yearTo: number | null;
  limit: number;
  needsSourceApproval: boolean;
  explanation: string;
};

/** Common AKTU abbreviations operators type instead of the full subject name. */
const SUBJECT_ALIASES: Record<string, string[]> = {
  ds: ["data structures"],
  dsaa: ["data structures", "algorithms"],
  coa: ["computer organization", "architecture"],
  de: ["digital electronics"],
  dstl: ["discrete structures", "theory of logic"],
  dm: ["discrete mathematics"],
  os: ["operating systems"],
  dbms: ["database management"],
  cn: ["computer networks"],
  se: ["software engineering"],
  toc: ["theory of computation"],
  tcs: ["theory of computation"],
  va: ["verbal ability"],
};

export async function listSubjects(): Promise<SubjectRow[]> {
  return await all<SubjectRow>(
    `SELECT s.id, s.name, s.code, s.semester
       FROM subjects s JOIN universities u ON u.id = s.university_id
      WHERE u.slug = 'aktu' AND s.status = 'published' AND s.is_sample = 0
      ORDER BY s.semester, s.name`,
  );
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s.+&-]/g, " ").replace(/\s+/g, " ").trim();
}

function matchesSubject(text: string, subject: SubjectRow): boolean {
  const haystack = normalise(text);
  const name = normalise(subject.name);
  if (name && haystack.includes(name)) return true;
  const words = name.split(" ").filter((word) => word.length > 3 && word !== "and" && word !== "for");
  if (words.length > 0 && words.every((word) => haystack.includes(word))) return true;
  if (subject.code) {
    const code = subject.code.toUpperCase();
    if (new RegExp(`\\b${code}\\b`).test(text.toUpperCase())) return true;
    const short = code.replace(/[^A-Z]/g, "");
    if (short.length >= 3 && text.toUpperCase().includes(short)) return true;
  }
  for (const [alias, expansions] of Object.entries(SUBJECT_ALIASES)) {
    if (!new RegExp(`\\b${alias}\\b`, "i").test(text)) continue;
    if (expansions.every((word) => name.includes(word))) return true;
  }
  return false;
}

export function detectKinds(text: string): ResourceKind[] {
  const haystack = text.toLowerCase();
  const kinds: ResourceKind[] = [];
  const add = (kind: ResourceKind) => {
    if (!kinds.includes(kind)) kinds.push(kind);
  };
  // Word boundaries matter: "syllabus" contains "lab", and "footnotes" is not
  // "notes". Substring matching produced a spurious lab-manual task on the
  // first live command test.
  if (/\bsolved\b|\bsolutions?\b/.test(haystack)) add("solved-papers");
  if (/\bpyqs?\b|\bprevious year\b|\bpast paper\b|\bquestion papers?\b|\bprevious question/.test(haystack)) add("pyq");
  if (/\bquestion bank\b/.test(haystack)) add("question-bank");
  if (/\bnotes?\b|\bstudy material\b/.test(haystack)) add("notes");
  if (/\b(?:lab|practical|manual)\b|\blab\s*(?:manual|file)\b/.test(haystack)) add("lab-manual");
  if (/\bsyllab|\bcurricul|\bscheme\b/.test(haystack)) add("syllabus");
  return kinds;
}

export function detectYears(text: string): { yearFrom: number | null; yearTo: number | null } {
  const range = text.match(/\b(20\d{2})\s*(?:-|–|to|through|until)\s*(20\d{2})\b/i);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return { yearFrom: Math.min(a, b), yearTo: Math.max(a, b) };
  }
  const from = text.match(/\b(?:from|since|after)\s+(20\d{2})\b/i);
  if (from) return { yearFrom: Number(from[1]), yearTo: null };
  const single = text.match(/\b(20\d{2})\b/);
  if (single) return { yearFrom: Number(single[1]), yearTo: Number(single[1]) };
  return { yearFrom: null, yearTo: null };
}

export function detectIntent(text: string): CommandIntent {
  const haystack = text.toLowerCase();
  if (/research|find (the )?(best )?sources|recommend|propose|which sources|source discovery|where can i/.test(haystack)) {
    return "research";
  }
  if (/coverage|missing|gaps?|what do we have|status of/.test(haystack)) return "coverage";
  if (/collect|download|acquire|gather|fetch|get me|start (a )?job/.test(haystack)) return "collect";
  return "unknown";
}

export function detectLimit(text: string): number {
  const match = text.match(/\b(?:limit|max|up to)\s*(\d{1,2})\b/i);
  const value = match ? Number(match[1]) : 10;
  return Math.min(Math.max(value, 1), 25);
}

export async function parseCommand(raw: string, subjectList: SubjectRow[] = []): Promise<ParsedCommand> {
  const subjects = subjectList.length > 0 ? subjectList : await listSubjects();
  const text = raw.trim();
  const intent = detectIntent(text);
  const matched = subjects.find((subject) => matchesSubject(text, subject)) ?? null;
  const kinds = detectKinds(text);
  const { yearFrom, yearTo } = detectYears(text);
  const semesterMatch = text.match(/\bsem(?:ester)?\s*(\d)\b/i);
  const semester = semesterMatch ? Number(semesterMatch[1]) : (matched?.semester ?? null);

  const effectiveKinds: ResourceKind[] =
    kinds.length > 0
      ? kinds
      : intent === "collect"
        ? ["notes", "pyq", "solved-papers"]
        : ["notes", "pyq"];

  // Collection from domains we already monitor needs no new approval; anything
  // the research agent discovers does. A collect command that names a subject
  // but was preceded by research remains a research request.
  const needsSourceApproval = intent === "research";

  const explanationParts: string[] = [];
  if (intent === "research") explanationParts.push("Research sources and recommend a collection plan");
  else if (intent === "collect") explanationParts.push("Create a collection job");
  else if (intent === "coverage") explanationParts.push("Report coverage and gaps");
  else explanationParts.push("Command not recognised; ask the copilot or use a template");
  explanationParts.push(matched ? `for ${matched.name}` : "without a matched subject");
  if (semester) explanationParts.push(`semester ${semester}`);
  explanationParts.push(`types: ${effectiveKinds.map((kind) => KIND_LABELS[kind]).join(", ")}`);
  if (yearFrom) explanationParts.push(yearTo && yearTo !== yearFrom ? `years ${yearFrom}–${yearTo}` : `year ${yearFrom}`);

  return {
    raw: text,
    intent,
    subjectId: matched?.id ?? null,
    subjectName: matched?.name ?? null,
    subjectCode: matched?.code ?? null,
    semester,
    kinds: effectiveKinds,
    yearFrom,
    yearTo,
    limit: detectLimit(text),
    needsSourceApproval,
    explanation: explanationParts.join(", ") + ".",
  };
}
