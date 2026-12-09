import { renderMarkdownPdf } from "./pdf/document";

/**
 * PDF builder for Parrot AI answers.
 *
 * Parrot writes Markdown with inline maths, so the answer is rendered through
 * the same typography engine as the revision sheets: no raw `**`, `$` or LaTeX
 * delimiters survive into the downloaded file.
 */

export type ParrotPdfInput = {
  title: string;
  /** Small brand line in the header band; defaults to the Parrot AI mark. */
  eyebrow?: string;
  subtitle?: string;
  body: string; // markdown-ish plain text
  footer?: string;
  /** Subject/unit context, so the PDF is filed the same way the library files it. */
  subjectName?: string;
  subjectCode?: string;
  unitNo?: number | null;
};

export async function buildParrotPdf(input: ParrotPdfInput): Promise<Uint8Array> {
  const context = [
    input.subjectName,
    input.subjectCode ? `(${input.subjectCode})` : null,
    input.unitNo ? `Unit ${input.unitNo}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return renderMarkdownPdf({
    body: input.body,
    meta: {
      title: input.title,
      eyebrow: input.eyebrow ?? "OKNotes · Parrot AI",
      badge: "OKNotes Self-Made Content",
      subtitle: input.subtitle ?? (context || undefined),
      details: [`Generated ${new Date().toISOString().slice(0, 10)} · Not an official university document`],
      footer: input.footer ?? "OKNotes.in · AI-assisted study material — verify against your syllabus.",
      runningHead: input.title,
    },
  });
}
