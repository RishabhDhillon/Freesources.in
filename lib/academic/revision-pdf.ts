import { renderMarkdownPdf } from "../pdf/document";

/**
 * PDF builder for OKNotes self-made revision material.
 *
 * The document carries its provenance (subject, semester, unit, scheme, source,
 * generation date, verification) on the page a student actually reads, and the
 * body is rendered as real typography — headings, lists, tables, Greek letters
 * and maths symbols — rather than raw Markdown.
 */

export type RevisionPdfMeta = {
  title: string;
  subjectName: string;
  subjectCode: string;
  semester: number;
  unitNo: number;
  unitTitle: string;
  kindLabel: string;
  schemeLabel: string;
  generatedAt: string;
  verificationLabel: string;
  sourceRefs: string[];
};

export async function buildRevisionPdf(meta: RevisionPdfMeta, body: string): Promise<Uint8Array> {
  const isOnePage = /one[- ]page/i.test(meta.kindLabel);

  return renderMarkdownPdf({
    body,
    onePage: isOnePage,
    meta: {
      title: meta.title,
      eyebrow: "OKNotes",
      badge: "OKNotes Self-Made Content",
      subtitle:
        `${meta.kindLabel} · ${meta.subjectName} (${meta.subjectCode}) · Semester ${meta.semester} · ` +
        `Unit ${meta.unitNo}${meta.unitTitle ? ` — ${meta.unitTitle}` : ""}`,
      details: [
        `Based on syllabus: ${meta.schemeLabel} · Generated: ${meta.generatedAt} · Verification: ${meta.verificationLabel}`,
        meta.sourceRefs.length
          ? `Sources: ${meta.sourceRefs.join("; ")}`
          : "Sources: official unit topics only; no external document used.",
      ],
      footer: "OKNotes Self-Made Content — an original study aid, not an official university document. · OKNotes.in",
      runningHead: `${meta.subjectCode} · Unit ${meta.unitNo} · ${meta.kindLabel}`,
    },
  });
}
