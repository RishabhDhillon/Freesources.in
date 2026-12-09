import { z } from "zod";

import { all, one, run } from "../db";
import { completeChat, aiConfig } from "../acquisition/ai";
import { storePdfBuffer } from "../storage";
import { buildRevisionPdf, type RevisionPdfMeta } from "./revision-pdf";
import type { SheetKind } from "./aktu-sem3";

/**
 * Bulk generation of OKNotes self-made revision material.
 *
 * Content is generated from the verified unit topics stored in `syllabus_units`
 * — never from the model's memory of "the syllabus" — and every sheet records
 * that provenance. Generation is idempotent per (subject, unit, kind): an
 * existing sheet is left alone unless `force` is set, so a bulk run can be
 * resumed after a rate limit without duplicating storage.
 */

/**
 * The model routinely returns a few more items than requested. Rejecting the
 * whole sheet for that wasted a generation call and left the unit permanently
 * pending, so the lists are accepted at any length and trimmed to a page-sized
 * amount after validation.
 */
const SheetSchema = z.object({
  title: z.string().min(4).max(200),
  definitions: z.array(z.object({ term: z.string(), definition: z.string() })).default([]),
  keyConcepts: z.array(z.string()).default([]),
  distinctions: z.array(z.object({ a: z.string(), b: z.string(), difference: z.string() })).default([]),
  algorithms: z.array(z.object({ name: z.string(), steps: z.array(z.string()) })).default([]),
  formulas: z
    .array(
      z.object({
        expression: z.string(),
        symbols: z.string().default(""),
        units: z.string().default("—"),
        conditions: z.string().default("—"),
      }),
    )
    .default([]),
  examples: z.array(z.string()).default([]),
  commonMistakes: z.array(z.string()).default([]),
  examTopics: z.array(z.string()).default([]),
  quickQuestions: z.array(z.string()).default([]),
  references: z.array(z.string()).default([]),
});

export type SheetContent = z.infer<typeof SheetSchema>;

export const SHEET_KIND_LABELS: Record<SheetKind, string> = {
  "one-page-notes": "One-page revision notes",
  "formula-sheet": "Formula sheet",
  "key-concept-sheet": "Key-concept sheet",
};

/** Rendered markdown-ish body the PDF builder understands. */
export function renderSheetBody(content: SheetContent, kind: SheetKind): string {
  const out: string[] = [];

  if (content.definitions.length) {
    out.push("## Important definitions");
    for (const item of content.definitions) out.push(`- **${item.term}** — ${item.definition}`);
    out.push("");
  }

  if (content.keyConcepts.length) {
    out.push("## Key concepts");
    for (const item of content.keyConcepts) out.push(`- ${item}`);
    out.push("");
  }

  if (content.distinctions.length) {
    out.push("## Important distinctions");
    for (const item of content.distinctions) out.push(`- ${item.a} vs ${item.b} — ${item.difference}`);
    out.push("");
  }

  if (content.algorithms.length) {
    out.push("## Algorithms and steps");
    for (const algo of content.algorithms) {
      out.push(`- ${algo.name}`);
      algo.steps.forEach((step, index) => out.push(`-   ${index + 1}. ${step}`));
    }
    out.push("");
  }

  if (content.formulas.length) {
    out.push(kind === "key-concept-sheet" ? "## Key relationships" : "## Formulas");
    for (const formula of content.formulas) {
      out.push(`- ${formula.expression}`);
      const detail = [
        formula.symbols ? `symbols: ${formula.symbols}` : "",
        formula.units && formula.units !== "—" ? `units: ${formula.units}` : "",
        formula.conditions && formula.conditions !== "—" ? `conditions: ${formula.conditions}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      if (detail) out.push(`-   ${detail}`);
    }
    out.push("");
  }

  if (content.examples.length) {
    out.push("## Worked examples");
    for (const item of content.examples) out.push(`- ${item}`);
    out.push("");
  }

  if (content.commonMistakes.length) {
    out.push("## Common mistakes");
    for (const item of content.commonMistakes) out.push(`- ${item}`);
    out.push("");
  }

  if (content.examTopics.length) {
    out.push("## High-priority exam topics");
    for (const item of content.examTopics) out.push(`- ${item}`);
    out.push("");
  }

  if (content.quickQuestions.length) {
    out.push("## Quick revision questions");
    content.quickQuestions.forEach((item, index) => out.push(`- ${index + 1}. ${item}`));
    out.push("");
  }

  out.push("## Note on provenance");
  out.push(
    "- These notes are original study material written by OKNotes from the official AKTU syllabus topics listed above. They are not a previous-year question paper, and no exam-frequency claim is made.",
  );
  if (content.references.length) out.push(`- Background reading: ${content.references.join("; ")}`);

  return out.join("\n");
}

/**
 * Providers occasionally wrap JSON in markdown fences or add a sentence before
 * it. Both used to discard a perfectly good sheet, so the object is recovered
 * from the first `{` to the last `}` before parsing.
 */
function parseJsonObject(text: string): unknown | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const candidates = [cleaned];
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(cleaned.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return null;
}

const KIND_INSTRUCTIONS: Record<SheetKind, string> = {
  "one-page-notes":
    "Produce concise one-page revision notes: definitions, key concepts, distinctions, algorithms/steps, essential facts, common mistakes, high-priority exam topics and quick revision questions.",
  "formula-sheet":
    "Produce a formula sheet: every formula with symbol meanings, units, conditions of use, and one short worked example where it clarifies use. Include derived results that are commonly asked. Omit formulas that do not exist for this unit rather than inventing them.",
  "key-concept-sheet":
    "Produce a key-concept sheet (this unit is conceptual rather than formula-based): define terms precisely, give the classification/categories, the standard procedures, the distinctions examiners test, and one short illustrative example per concept. Do not invent formulas.",
};

export async function generateSheetContent(input: {
  subjectName: string;
  subjectCode: string;
  semester: number;
  unitNo: number;
  unitTitle: string;
  unitTopics: string;
  kind: SheetKind;
}): Promise<SheetContent> {
  const result = await completeChat({
    json: true,
    temperature: 0.25,
    messages: [
      {
        role: "system",
        content: [
          "You write original exam revision material for Indian university engineering students (AKTU B.Tech).",
          "Ground every statement in the official unit topics supplied by the user. Do not add topics outside them.",
          "Never fabricate a previous-year question, an exam frequency, a mark distribution, or a university document.",
          "Verify mathematics and algorithms you state: formula, symbol meanings, units and applicability must be correct.",
          "Be dense and useful. No greetings, no filler, no bird jokes, no motivational text.",
          'Return JSON only, matching: {"title":string,"definitions":[{"term":string,"definition":string}],"keyConcepts":[string],"distinctions":[{"a":string,"b":string,"difference":string}],"algorithms":[{"name":string,"steps":[string]}],"formulas":[{"expression":string,"symbols":string,"units":string,"conditions":string}],"examples":[string],"commonMistakes":[string],"examTopics":[string],"quickQuestions":[string],"references":[string]}',
          "No markdown fences, no commentary before or after the JSON. Keep every list within 10 items and the whole response under 1600 words so it is not truncated.",
          KIND_INSTRUCTIONS[input.kind],
        ].join(" "),
      },
      {
        role: "user",
        content: JSON.stringify({
          university: "Dr. A.P.J. Abdul Kalam Technical University (AKTU)",
          programme: "B.Tech Computer Science and Engineering",
          semester: input.semester,
          subject: input.subjectName,
          subjectCode: input.subjectCode,
          unit: input.unitNo,
          unitTitle: input.unitTitle,
          officialUnitTopics: input.unitTopics,
          request: KIND_INSTRUCTIONS[input.kind],
        }),
      },
    ],
  });

  const json = parseJsonObject(result.content);
  if (json === null) throw new Error("The AI response was not valid JSON; nothing was stored.");
  const parsed = SheetSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `The AI response did not match the revision schema (${parsed.error.issues
        .slice(0, 2)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ")}).`,
    );
  }
  const raw = parsed.data;
  const take = <T,>(list: T[], max: number): T[] => list.slice(0, max);
  const content: SheetContent = {
    title: raw.title,
    definitions: take(raw.definitions, 10),
    keyConcepts: take(raw.keyConcepts, 14),
    distinctions: take(raw.distinctions, 6),
    algorithms: take(raw.algorithms, 4).map((algo) => ({ ...algo, steps: take(algo.steps, 12) })),
    formulas: take(raw.formulas, 16),
    examples: take(raw.examples, 6),
    commonMistakes: take(raw.commonMistakes, 8),
    examTopics: take(raw.examTopics, 10),
    quickQuestions: take(raw.quickQuestions, 10),
    references: take(raw.references, 8),
  };
  // A sheet with no substance is not publishable.
  const substance =
    content.definitions.length +
    content.keyConcepts.length +
    content.formulas.length +
    content.algorithms.length;
  if (substance < 3) throw new Error("The generated sheet was too thin to publish.");
  return content;
}

export type GenerateResult = {
  subjectCode: string;
  unitNo: number;
  kind: SheetKind;
  ok: boolean;
  sheetId?: string;
  bytes?: number;
  error?: string;
};

type PendingUnit = {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  semester: number;
  syllabus_version_id: string;
  unit_no: number;
  unit_title: string | null;
  topics: string | null;
  sheet_kind: string;
  scheme_label: string;
};

/** Units of the seeded AKTU CSE Sem 3 scheme, with the sheet kinds each needs. */
export async function listPendingSheets(limit = 4): Promise<
  { unit: PendingUnit; kind: SheetKind }[]
> {
  const units = await all<PendingUnit>(
    `SELECT su.subject_id, s.code AS subject_code, s.name AS subject_name, s.semester,
            su.syllabus_version_id, su.unit_no, su.title AS unit_title, su.topics,
            CASE
              WHEN s.code IN ('BCS301','BCS302','BCS303','BOE310') THEN 'formula-sheet'
              ELSE 'key-concept-sheet'
            END AS sheet_kind,
            c.scheme_label
       FROM syllabus_units su
       JOIN syllabus_versions sv ON sv.id = su.syllabus_version_id
       JOIN curricula c ON c.id = sv.curriculum_id
       JOIN subjects s ON s.id = su.subject_id
      WHERE c.scheme_label = 'B.Tech CSE 2023-24'
        AND s.code IN ('BCS301','BCS302','BCS303','BOE310','BCC301','BCC302','BCS351','BCS352','BCS353','BCC351')
      ORDER BY s.code, su.unit_no`,
  );

  const existing = await all<{ subject_id: string; unit_no: number; kind: string }>(
    "SELECT subject_id, unit_no, kind FROM revision_sheets",
  );
  const have = new Set(existing.map((row) => `${row.subject_id}:${row.unit_no}:${row.kind}`));

  const pending: { unit: PendingUnit; kind: SheetKind }[] = [];
  for (const unit of units) {
    const kinds: SheetKind[] = ["one-page-notes", unit.sheet_kind as SheetKind];
    for (const kind of kinds) {
      if (have.has(`${unit.subject_id}:${unit.unit_no}:${kind}`)) continue;
      const duplicate = pending.some(
        (entry) => entry.unit.subject_id === unit.subject_id && entry.unit.unit_no === unit.unit_no && entry.kind === kind,
      );
      if (!duplicate) pending.push({ unit, kind });
      if (pending.length >= limit) return pending;
    }
  }
  return pending;
}

export async function generateSheet(unit: PendingUnit, kind: SheetKind, force = false): Promise<GenerateResult> {
  const base = { subjectCode: unit.subject_code, unitNo: unit.unit_no, kind };
  try {
    const existing = await one<{ id: string }>(
      "SELECT id FROM revision_sheets WHERE subject_id = ? AND unit_no = ? AND kind = ?",
      [unit.subject_id, unit.unit_no, kind],
    );
    if (existing && !force) return { ...base, ok: true, sheetId: existing.id };

    if (!unit.topics || unit.topics.length < 20) {
      return { ...base, ok: false, error: "This unit has no verified topic list to generate from." };
    }

    const content = await generateSheetContent({
      subjectName: unit.subject_name,
      subjectCode: unit.subject_code,
      semester: unit.semester,
      unitNo: unit.unit_no,
      unitTitle: unit.unit_title ?? `Unit ${unit.unit_no}`,
      unitTopics: unit.topics,
      kind,
    });

    const generatedAt = new Date().toISOString().slice(0, 10);
    const meta: RevisionPdfMeta = {
      title: content.title,
      subjectName: unit.subject_name,
      subjectCode: unit.subject_code,
      semester: unit.semester,
      unitNo: unit.unit_no,
      unitTitle: unit.unit_title ?? `Unit ${unit.unit_no}`,
      kindLabel: SHEET_KIND_LABELS[kind],
      schemeLabel: unit.scheme_label,
      generatedAt,
      verificationLabel: "Source-grounded (official AKTU unit topics); not human-reviewed",
      sourceRefs: [
        `AKTU ${unit.scheme_label} syllabus, ${unit.subject_code} unit ${unit.unit_no}`,
        ...content.references.slice(0, 3),
      ],
    };

    const bytes = Buffer.from(await buildRevisionPdf(meta, renderSheetBody(content, kind)));
    const stored = await storePdfBuffer(bytes, `${unit.subject_code.toLowerCase()}-u${unit.unit_no}-${kind}.pdf`);

    const id = existing?.id ?? `rev_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    if (existing) {
      await run(
        `UPDATE revision_sheets
            SET title = ?, storage_key = ?, size_bytes = ?, content_origin = 'oknotes-self-made',
                source_refs = ?, syllabus_version = ?, verification_status = 'source-grounded',
                model = ?, generated_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?`,
        [
          content.title.slice(0, 300),
          stored.storageKey,
          stored.sizeBytes,
          JSON.stringify(meta.sourceRefs).slice(0, 2000),
          unit.scheme_label,
          aiConfig().model,
          id,
        ],
      );
    } else {
      await run(
        `INSERT INTO revision_sheets
           (id, subject_id, subject_code, syllabus_version_id, unit_no, unit_title, kind, title, storage_key,
            size_bytes, content_origin, source_refs, syllabus_version, units_covered, verification_status, model)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'oknotes-self-made', ?, ?, 1, 'source-grounded', ?)`,
        [
          id,
          unit.subject_id,
          unit.subject_code,
          unit.syllabus_version_id,
          unit.unit_no,
          unit.unit_title ?? `Unit ${unit.unit_no}`,
          kind,
          content.title.slice(0, 300),
          stored.storageKey,
          stored.sizeBytes,
          JSON.stringify(meta.sourceRefs).slice(0, 2000),
          unit.scheme_label,
          aiConfig().model,
        ],
      );
    }

    return { ...base, ok: true, sheetId: id, bytes: stored.sizeBytes };
  } catch (error) {
    return { ...base, ok: false, error: error instanceof Error ? error.message.slice(0, 300) : "Generation failed." };
  }
}

export type CoverageRow = {
  code: string;
  name: string;
  semester: number;
  units: number;
  onePages: number;
  sheets: number;
  otherKind: string;
};

export async function revisionCoverage(): Promise<CoverageRow[]> {
  return await all<CoverageRow>(
    `SELECT s.code, s.name, s.semester,
            (SELECT COUNT(*) FROM syllabus_units su
              JOIN syllabus_versions sv ON sv.id = su.syllabus_version_id
              JOIN curricula c ON c.id = sv.curriculum_id
             WHERE su.subject_id = s.id AND c.scheme_label = 'B.Tech CSE 2023-24') AS units,
            (SELECT COUNT(*) FROM revision_sheets r WHERE r.subject_id = s.id AND r.kind = 'one-page-notes') AS onePages,
            (SELECT COUNT(*) FROM revision_sheets r WHERE r.subject_id = s.id AND r.kind <> 'one-page-notes') AS sheets,
            (SELECT r.kind FROM revision_sheets r WHERE r.subject_id = s.id AND r.kind <> 'one-page-notes' LIMIT 1) AS otherKind
       FROM subjects s
      WHERE s.semester = 3
        AND s.code IN ('BCS301','BCS302','BCS303','BOE310','BCC301','BCC302','BCS351','BCS352','BCS353','BCC351')
      ORDER BY s.code`,
  );
}
