import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/**
 * PDF builder for OKNotes self-made revision material.
 *
 * Kept separate from the Parrot PDF: a revision sheet must carry its provenance
 * (subject, semester, unit, scheme, source, generation date, verification) on
 * the page a student actually reads, not only in the database.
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

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 46;
const CONTENT_W = PAGE_W - MARGIN * 2;

type Fonts = { regular: Awaited<ReturnType<PDFDocument["embedFont"]>>; bold: Awaited<ReturnType<PDFDocument["embedFont"]>> };

function wrap(text: string, font: Fonts["regular"], size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

export async function buildRevisionPdf(meta: RevisionPdfMeta, body: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);

  doc.setTitle(`${meta.subjectCode} U${meta.unitNo} — ${meta.kindLabel}`);
  doc.setAuthor("OKNotes.in");
  doc.setSubject(`OKNotes Self-Made Content — ${meta.subjectName}`);
  doc.setCreator("OKNotes.in");

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const ink = rgb(0.11, 0.12, 0.13);
  const muted = rgb(0.45, 0.47, 0.5);
  const primary = rgb(0.1, 0.42, 0.34);

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };

  const ensure = (needed: number) => {
    if (y - needed < MARGIN + 30) newPage();
  };

  const drawLines = (text: string, size: number, font: Fonts["regular"], colour = ink, indent = 0) => {
    const lines = wrap(text, font, size, CONTENT_W - indent);
    for (const line of lines) {
      ensure(size + 5);
      page.drawText(line, { x: MARGIN + indent, y, size, font, color: colour });
      y -= size + 4.2;
    }
  };

  /* ------------------------------------------------------------ title block */
  page.drawRectangle({ x: MARGIN, y: y - 30, width: CONTENT_W, height: 34, color: rgb(0.95, 0.98, 0.96) });
  page.drawText("OKNotes", { x: MARGIN + 10, y: y - 12, size: 12, font: fonts.bold, color: primary });
  page.drawText("OKNotes Self-Made Content", {
    x: MARGIN + 78,
    y: y - 12,
    size: 8.5,
    font: fonts.bold,
    color: rgb(0.55, 0.36, 0.06),
  });
  page.drawText(meta.kindLabel.toUpperCase(), {
    x: MARGIN + 10,
    y: y - 25,
    size: 8,
    font: fonts.regular,
    color: muted,
  });
  y -= 44;

  drawLines(meta.title, 16, fonts.bold);
  y -= 2;

  const metaLines = [
    `${meta.subjectName} (${meta.subjectCode}) · Semester ${meta.semester} · Unit ${meta.unitNo} — ${meta.unitTitle}`,
    `Based on syllabus: ${meta.schemeLabel} · Generated: ${meta.generatedAt} · Verification: ${meta.verificationLabel}`,
    meta.sourceRefs.length ? `Sources: ${meta.sourceRefs.join("; ")}` : "Sources: AKTU scheme as published; no external document used.",
  ];
  for (const line of metaLines) drawLines(line, 8.2, italic, muted);

  y -= 4;
  ensure(2);
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.7, color: rgb(0.8, 0.83, 0.85) });
  y -= 14;

  /* ------------------------------------------------------------- body lines */
  for (const raw of body.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      y -= 5;
      continue;
    }
    if (line.startsWith("## ")) {
      ensure(24);
      y -= 3;
      page.drawText(line.slice(3).toUpperCase(), { x: MARGIN, y, size: 10, font: fonts.bold, color: primary });
      y -= 13;
      continue;
    }
    if (line.startsWith("# ")) {
      ensure(24);
      drawLines(line.slice(2), 13, fonts.bold);
      continue;
    }
    if (line.startsWith("- ")) {
      drawLines(`• ${line.slice(2)}`, 9.4, fonts.regular, ink, 8);
      continue;
    }
    drawLines(line, 9.4, fonts.regular);
  }

  /* ---------------------------------------------------------------- footers */
  const pages = doc.getPages();
  pages.forEach((current, index) => {
    current.drawText("OKNotes Self-Made Content — an original study aid, not an official university document.", {
      x: MARGIN,
      y: 26,
      size: 7,
      font: fonts.regular,
      color: muted,
    });
    current.drawText(`Page ${index + 1} of ${pages.length}`, {
      x: PAGE_W - MARGIN - 58,
      y: 26,
      size: 7,
      font: fonts.regular,
      color: muted,
    });
  });

  return doc.save();
}
