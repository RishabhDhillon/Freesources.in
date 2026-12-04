import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type ParrotPdfInput = {
  title: string;
  subtitle?: string;
  body: string; // markdown-ish plain text
  footer?: string;
};

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 48;
const LINE_H = 15;

function wrap(text: string, font: any, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    const width = font.widthOfTextAtSize(candidate, size);
    if (width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function buildParrotPdf(input: ParrotPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  function newPage() {
    // footer page number on previous
    page.drawText(`OKNotes — ${input.title}`.slice(0, 80), {
      x: MARGIN,
      y: 24,
      size: 8,
      font,
      color: rgb(0.5, 0.5, 0.5),
    });
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  }

  function ensureSpace(needed: number) {
    if (y - needed < MARGIN + 24) newPage();
  }

  // Title block
  page.drawText("OKNotes", { x: MARGIN, y, size: 11, font: bold, color: rgb(0.1, 0.45, 0.35) });
  y -= 16;
  page.drawText(input.title, { x: MARGIN, y, size: 18, font: bold, color: rgb(0.1, 0.1, 0.1) });
  y -= 22;
  if (input.subtitle) {
    page.drawText(input.subtitle, { x: MARGIN, y, size: 11, font: italic, color: rgb(0.3, 0.3, 0.3) });
    y -= 16;
  }
  page.drawText(`Generated: ${new Date().toISOString().slice(0, 10)}  ·  OKNotes Self-Made Content`, {
    x: MARGIN,
    y,
    size: 8,
    font,
    color: rgb(0.5, 0.5, 0.5),
  });
  y -= 18;

  // body lines
  const lines = input.body.split("\n");
  const maxWidth = PAGE_W - MARGIN * 2;
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.trim() === "") {
      y -= 6;
      continue;
    }
    // heading detection
    let isH1 = false;
    let isH2 = false;
    let text = line;
    if (text.startsWith("# ")) { isH1 = true; text = text.slice(2); }
    else if (text.startsWith("## ")) { isH2 = true; text = text.slice(3); }
    else if (text.startsWith("### ")) { isH2 = true; text = text.slice(4); }

    const size = isH1 ? 14 : isH2 ? 12 : 10.5;
    const f = isH1 || isH2 ? bold : font;
    const wrapped = wrap(text.replace(/^[-*]\s+/, "• "), f, size, maxWidth);
    for (const w of wrapped) {
      ensureSpace(LINE_H + 4);
      page.drawText(w, { x: MARGIN, y, size, font: f, color: rgb(0.12, 0.12, 0.12) });
      y -= LINE_H;
    }
    if (isH1) y -= 4;
  }

  // final footer
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawText(`Page ${i + 1} of ${pages.length}`, {
      x: PAGE_W - MARGIN - 60,
      y: 24,
      size: 8,
      font,
      color: rgb(0.5, 0.5, 0.5),
    });
  });

  return doc.save();
}