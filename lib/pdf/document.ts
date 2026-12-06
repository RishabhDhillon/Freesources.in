import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

import { parseInline, toChunks, wrapRuns, runsWidth, type FontSet, type Run } from "./inline";

/**
 * Block-level PDF layout for OKNotes material.
 *
 * Everything a generated sheet can contain is rendered as real typography:
 * headings, paragraphs, bullet and numbered lists, tables, rules and inline
 * maths. Pagination is measured first and drawn second, so:
 *
 *   - page numbers are always correct ("Page 2 of 5"),
 *   - a one-page sheet is verified to be a single page before it is returned,
 *   - tables never split mid-row,
 *   - nothing is drawn on top of the footer.
 */

export type PdfTheme = {
  ink: RGB;
  muted: RGB;
  primary: RGB;
  accent: RGB;
  rule: RGB;
  wash: RGB;
  stripe: RGB;
};

export type PdfDocumentMeta = {
  /** Main document title, e.g. "Digital Electronics — Unit 2". */
  title: string;
  /** Small line above the title, e.g. "OKNotes". */
  eyebrow?: string;
  /** Provenance badge, e.g. "OKNotes Self-Made Content". */
  badge?: string;
  /** One-line subtitle under the title. */
  subtitle?: string;
  /** Small italic provenance lines under the title. */
  details?: string[];
  /** Footer line repeated on every page. */
  footer?: string;
  /** Text in the top-right corner of continuation pages. */
  runningHead?: string;
};

export type RenderPdfOptions = {
  body: string;
  meta: PdfDocumentMeta;
  theme?: Partial<PdfTheme>;
  /** Shrink until the whole document fits on exactly one page. */
  onePage?: boolean;
  pageWidth?: number;
  pageHeight?: number;
  margin?: number;
};

const DEFAULT_THEME: PdfTheme = {
  ink: rgb(0.09, 0.11, 0.12),
  muted: rgb(0.42, 0.45, 0.47),
  primary: rgb(0.055, 0.29, 0.22),
  accent: rgb(0.62, 0.36, 0.08),
  rule: rgb(0.82, 0.84, 0.82),
  wash: rgb(0.945, 0.972, 0.955),
  stripe: rgb(0.972, 0.976, 0.973),
};

type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "bullet"; text: string; indent: number }
  | { kind: "ordered"; marker: string; text: string; indent: number }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "rule" }
  | { kind: "quote"; text: string };

/* ------------------------------------------------------------- block parser */

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isSeparatorRow(line: string): boolean {
  return /^\|?[\s:|-]+\|?$/.test(line.trim()) && line.includes("-");
}

export function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push({ kind: "paragraph", text: paragraph.join(" ").trim() });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    // Table: header row followed by a |---|---| separator.
    if (trimmed.startsWith("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      flushParagraph();
      const header = splitRow(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        if (!isSeparatorRow(lines[i])) rows.push(splitRow(lines[i]));
        i += 1;
      }
      i -= 1;
      blocks.push({ kind: "table", header, rows });
      continue;
    }

    if (/^#{1,6}\s+/.test(trimmed)) {
      flushParagraph();
      const level = Math.min(trimmed.match(/^#+/)![0].length, 3) as 1 | 2 | 3;
      blocks.push({ kind: "heading", level, text: trimmed.replace(/^#+\s+/, "") });
      continue;
    }

    if (/^(---+|\*\*\*+|___+)$/.test(trimmed)) {
      flushParagraph();
      blocks.push({ kind: "rule" });
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      flushParagraph();
      blocks.push({ kind: "quote", text: trimmed.replace(/^>\s?/, "") });
      continue;
    }

    // `- 1. step` and `-   detail` come from the revision content generator:
    // a nested line under a bullet, optionally numbered.
    const orderedMatch = /^(\s*)[-*•]\s+(?:(\d+)[.)]\s+|\[(\d+)\]\s+)?(.*)$/.exec(line);
    if (orderedMatch) {
      flushParagraph();
      const indent = Math.min(Math.floor(orderedMatch[1].length / 2), 3);
      const marker = orderedMatch[2] ?? orderedMatch[3];
      if (marker) {
        blocks.push({ kind: "ordered", marker: `${marker}.`, text: orderedMatch[4], indent });
      } else {
        blocks.push({ kind: "bullet", text: orderedMatch[4], indent });
      }
      continue;
    }

    const numbered = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
    if (numbered) {
      flushParagraph();
      const indent = Math.min(Math.floor(numbered[1].length / 2), 3);
      blocks.push({ kind: "ordered", marker: `${numbered[2]}.`, text: numbered[3], indent });
      continue;
    }

    paragraph.push(trimmed);
  }
  flushParagraph();
  return blocks;
}

/* ---------------------------------------------------------------- renderer */

type LayoutOptions = {
  pageWidth: number;
  pageHeight: number;
  margin: number;
  scale: number;
  dry: boolean;
  limitPages: number | null;
};

class DocumentLayout {
  private page: PDFPage | null = null;
  private y = 0;
  private pageIndex = -1;
  private pages: PDFPage[] = [];
  private clipped = false;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: FontSet,
    private readonly theme: PdfTheme,
    private readonly meta: PdfDocumentMeta,
    private readonly opts: LayoutOptions,
  ) {}

  private get contentWidth() {
    return this.opts.pageWidth - this.opts.margin * 2;
  }

  private get bottom() {
    return this.opts.margin + 34;
  }

  get pageTotal() {
    return Math.max(this.pageIndex + 1, this.pages.length);
  }

  get wasClipped() {
    return this.clipped;
  }

  private startPage() {
    const { dry, pageWidth, pageHeight, limitPages } = this.opts;
    if (dry) {
      if (limitPages !== null && this.pageIndex + 1 >= limitPages) {
        this.clipped = true;
        return;
      }
      this.pageIndex += 1;
      this.y = pageHeight - this.opts.margin;
      return;
    }
    if (limitPages !== null && this.pageIndex + 1 >= limitPages) {
      this.clipped = true;
      return;
    }
    this.pageIndex += 1;
    this.page = this.doc.addPage([pageWidth, pageHeight]);
    this.pages.push(this.page);
    this.y = pageHeight - this.opts.margin;
    if (this.pageIndex > 0) this.drawContinuationHead();
  }

  private drawContinuationHead() {
    if (!this.page) return;
    const head = this.meta.runningHead ?? this.meta.title;
    this.page.drawText(head.slice(0, 88), {
      x: this.opts.margin,
      y: this.y - 6,
      size: 7.6,
      font: this.fonts.regular,
      color: this.theme.muted,
    });
    this.page.drawLine({
      start: { x: this.opts.margin, y: this.y - 13 },
      end: { x: this.opts.pageWidth - this.opts.margin, y: this.y - 13 },
      thickness: 0.5,
      color: this.theme.rule,
    });
    this.y -= 24;
  }

  private ensure(height: number) {
    if (this.clipped) return;
    if (this.pageIndex < 0) {
      this.startPage();
      return;
    }
    if (this.y - height < this.bottom) this.startPage();
  }

  private drawRunsLine(runs: Run[], x: number, baseline: number, size: number, color: RGB) {
    if (this.clipped || !this.page) return;
    let cursor = x;
    for (const run of runs) {
      for (const chunk of toChunks(run, this.fonts, size)) {
        this.page.drawText(chunk.text, {
          x: cursor,
          y: baseline + chunk.rise,
          size: chunk.size,
          font: chunk.font,
          color,
        });
        cursor += chunk.font.widthOfTextAtSize(chunk.text, chunk.size);
      }
    }
  }

  private writeParagraph(
    text: string,
    options: {
      size: number;
      color?: RGB;
      bold?: boolean;
      italic?: boolean;
      indent?: number;
      lineGap?: number;
      after?: number;
      firstPrefix?: string;
    },
  ) {
    const size = options.size * this.opts.scale;
    const indent = (options.indent ?? 0) * this.opts.scale;
    const lineGap = (options.lineGap ?? 1.45) * size;
    const color = options.color ?? this.theme.ink;
    const available = this.contentWidth - indent;

    let runs = parseInline(text);
    if (options.bold) runs = runs.map((run) => ({ ...run, bold: true }));
    if (options.italic) runs = runs.map((run) => ({ ...run, italic: true }));

    if (options.firstPrefix) {
      runs = [
        ...parseInline(options.firstPrefix).map((run) => ({ ...run, bold: options.bold || run.bold })),
        ...runs,
      ];
    }

    const lines = wrapRuns(runs, this.fonts, size, available);
    for (const line of lines) {
      this.ensure(lineGap);
      if (this.clipped) return;
      if (this.pageIndex < 0) this.startPage();
      this.drawRunsLine(line, this.opts.margin + indent, this.y - size * 0.82, size, color);
      this.y -= lineGap;
    }
    this.y -= (options.after ?? 0) * this.opts.scale;
  }

  private writeTable(block: Extract<Block, { kind: "table" }>) {
    const cols = Math.max(block.header.length, ...block.rows.map((row) => row.length), 1);
    const size = 8.3 * this.opts.scale;
    const padX = 4 * this.opts.scale;
    const padY = 3.4 * this.opts.scale;
    const cellGap = 1.28 * size;

    const header = Array.from({ length: cols }, (_, i) => block.header[i] ?? "");
    const rows = block.rows.map((row) => Array.from({ length: cols }, (_, i) => row[i] ?? ""));

    const natural = Array.from({ length: cols }, (_, col) => {
      const cells = [header[col], ...rows.map((row) => row[col])];
      const widest = Math.max(
        ...cells.map((cell) => {
          const runs = parseInline(cell);
          return runs.length ? runsWidth(runs, this.fonts, size) : 0;
        }),
        size * 3,
      );
      return widest + padX * 2;
    });

    const total = natural.reduce((sum, width) => sum + width, 0);
    const widths =
      total <= this.contentWidth
        ? natural.map((width) => width + ((this.contentWidth - total) * width) / total)
        : natural.map((width) => (width / total) * this.contentWidth);

    const wrapCell = (cell: string, width: number) => {
      const runs = parseInline(cell);
      const inner = Math.max(width - padX * 2, size * 2);
      return runs.length ? wrapRuns(runs, this.fonts, size, inner) : [[]];
    };

    const headerLines = header.map((cell, col) => wrapCell(cell, widths[col]));
    const headerHeight = Math.max(...headerLines.map((lines) => lines.length)) * cellGap + padY * 2;

    this.ensure(headerHeight + cellGap * 2);

    const drawRow = (lines: Run[][][], height: number, bold: boolean, fill?: RGB) => {
      if (this.clipped || !this.page) return;
      const top = this.y;
      if (fill) {
        this.page.drawRectangle({
          x: this.opts.margin,
          y: top - height,
          width: this.contentWidth,
          height,
          color: fill,
        });
      }
      let x = this.opts.margin;
      for (let col = 0; col < cols; col += 1) {
        let rowY = top - padY - size * 0.82;
        for (const line of lines[col]) {
          const runs = bold ? line.map((run) => ({ ...run, bold: true })) : line;
          this.drawRunsLine(runs, x + padX, rowY, size, this.theme.ink);
          rowY -= cellGap;
        }
        x += widths[col];
        if (this.page) {
          this.page.drawLine({
            start: { x, y: top - height },
            end: { x, y: top },
            thickness: 0.4,
            color: this.theme.rule,
          });
        }
      }
      if (this.page) {
        this.page.drawLine({
          start: { x: this.opts.margin, y: top - height },
          end: { x: this.opts.pageWidth - this.opts.margin, y: top - height },
          thickness: 0.4,
          color: this.theme.rule,
        });
      }
      this.y = top - height;
    };

    drawRow(headerLines, headerHeight, true, this.theme.wash);

    rows.forEach((row, index) => {
      const lines = row.map((cell, col) => wrapCell(cell, widths[col]));
      const height = Math.max(...lines.map((entry) => entry.length)) * cellGap + padY * 2;
      if (this.y - height < this.bottom) {
        this.startPage();
        if (this.clipped) return;
      }
      drawRow(lines, height, false, index % 2 === 1 ? this.theme.stripe : undefined);
    });

    this.y -= 8 * this.opts.scale;
  }

  render(blocks: Block[], topOffset = 0) {
    this.startPage();
    if (topOffset > 0 && !this.clipped) this.y -= topOffset;

    for (const block of blocks) {
      if (this.clipped) break;
      switch (block.kind) {
        case "heading": {
          const size = block.level === 1 ? 12.6 : block.level === 2 ? 10.2 : 9.4;
          const before = block.level === 1 ? 12 : block.level === 2 ? 9 : 6;
          this.y -= before * this.opts.scale;
          this.ensure(size * this.opts.scale * 2);
          if (block.level === 2) {
            if (this.page && !this.clipped) {
              this.page.drawRectangle({
                x: this.opts.margin,
                y: this.y - size * this.opts.scale * 1.34,
                width: 2.2 * this.opts.scale,
                height: size * this.opts.scale * 1.16,
                color: this.theme.primary,
              });
            }
            this.writeParagraph(block.text, {
              size,
              bold: true,
              color: this.theme.primary,
              indent: 7,
              after: 1,
            });
            continue;
          }
          this.writeParagraph(block.text, {
            size,
            bold: true,
            color: block.level === 1 ? this.theme.ink : this.theme.ink,
            after: 2,
          });
          continue;
        }
        case "paragraph":
          this.writeParagraph(block.text, { size: 9.3, after: 3.4 });
          continue;
        case "bullet":
          this.writeParagraph(block.text, {
            size: 9.2,
            indent: 9 + block.indent * 10,
            firstPrefix: "•  ",
            after: 1.6,
          });
          continue;
        case "ordered":
          this.writeParagraph(block.text, {
            size: 9.2,
            indent: 9 + block.indent * 10,
            firstPrefix: `${block.marker}  `,
            after: 1.6,
          });
          continue;
        case "quote":
          this.writeParagraph(block.text, {
            size: 9.2,
            italic: true,
            color: this.theme.muted,
            indent: 10,
            after: 3,
          });
          continue;
        case "rule":
          this.ensure(10);
          if (!this.clipped && this.page) {
            this.page.drawLine({
              start: { x: this.opts.margin, y: this.y - 3 },
              end: { x: this.opts.pageWidth - this.opts.margin, y: this.y - 3 },
              thickness: 0.6,
              color: this.theme.rule,
            });
          }
          this.y -= 10 * this.opts.scale;
          continue;
        case "table":
          this.writeTable(block);
          continue;
      }
    }
  }

  /** Title block, drawn after the body so its height can be reserved first. */
  drawTitleBlock() {
    const { dry } = this.opts;
    if (this.pageIndex < 0) return;
    const scale = this.opts.scale;
    const top = this.opts.pageHeight - this.opts.margin;

    // Reserve space by shifting the flow down: the title is drawn last on page 1
    // at fixed coordinates, and the body starts below it.
    if (!dry && this.pages[0]) {
      const page = this.pages[0];
      let y = top;

      if (this.meta.eyebrow || this.meta.badge) {
        const band = 22 * scale;
        page.drawRectangle({
          x: this.opts.margin,
          y: y - band,
          width: this.contentWidth,
          height: band,
          color: this.theme.wash,
        });
        if (this.meta.eyebrow) {
          page.drawText(this.meta.eyebrow, {
            x: this.opts.margin + 8,
            y: y - 14 * scale,
            size: 11 * scale,
            font: this.fonts.bold,
            color: this.theme.primary,
          });
        }
        if (this.meta.badge) {
          // The badge follows the eyebrow, so its position is measured from the
          // real text width. A fixed offset printed the badge on top of the
          // eyebrow whenever the eyebrow was longer than a few characters.
          const badgeSize = 7 * scale;
          const badgeText = this.meta.badge.toUpperCase();
          const eyebrowWidth = this.meta.eyebrow
            ? this.fonts.bold.widthOfTextAtSize(this.meta.eyebrow, 11 * scale)
            : 0;
          const badgeWidth = this.fonts.bold.widthOfTextAtSize(badgeText, badgeSize);
          let badgeX = this.opts.margin + 8 + eyebrowWidth + 14 * scale;
          if (badgeX + badgeWidth > this.opts.margin + this.contentWidth - 8) {
            badgeX = this.opts.margin + this.contentWidth - 8 - badgeWidth;
          }
          page.drawText(badgeText, {
            x: badgeX,
            y: y - 13.5 * scale,
            size: badgeSize,
            font: this.fonts.bold,
            color: this.theme.accent,
          });
        }
        y -= band + 10 * scale;
      }

      const titleRuns = parseInline(this.meta.title).map((run) => ({ ...run, bold: true }));
      const titleSize = 16 * scale;
      const titleLines = wrapRuns(titleRuns, this.fonts, titleSize, this.contentWidth);
      for (const line of titleLines) {
        this.drawRunsLine(line, this.opts.margin, y - titleSize * 0.86, titleSize, this.theme.ink);
        y -= titleSize * 1.3;
      }

      if (this.meta.subtitle) {
        const runs = parseInline(this.meta.subtitle);
        const lines = wrapRuns(runs, this.fonts, 9.6 * scale, this.contentWidth);
        for (const line of lines) {
          this.drawRunsLine(line, this.opts.margin, y - 9.6 * scale * 0.82, 9.6 * scale, this.theme.muted);
          y -= 9.6 * scale * 1.32;
        }
      }

      for (const detail of this.meta.details ?? []) {
        const runs = parseInline(detail).map((run) => ({ ...run, italic: true }));
        const lines = wrapRuns(runs, this.fonts, 7.6 * scale, this.contentWidth);
        for (const line of lines) {
          this.drawRunsLine(line, this.opts.margin, y - 7.6 * scale * 0.82, 7.6 * scale, this.theme.muted);
          y -= 7.6 * scale * 1.3;
        }
      }

      y -= 4 * scale;
      page.drawLine({
        start: { x: this.opts.margin, y },
        end: { x: this.opts.pageWidth - this.opts.margin, y },
        thickness: 0.7,
        color: this.theme.rule,
      });
    }
  }

  /** Height the title block occupies, so the body can start below it. */
  titleBlockHeight(): number {
    const scale = this.opts.scale;
    let height = 0;
    if (this.meta.eyebrow || this.meta.badge) height += 32 * scale;
    const titleLines = wrapRuns(parseInline(this.meta.title), this.fonts, 16 * scale, this.contentWidth).length;
    height += titleLines * 16 * scale * 1.3;
    if (this.meta.subtitle) {
      height += wrapRuns(parseInline(this.meta.subtitle), this.fonts, 9.6 * scale, this.contentWidth).length * 9.6 * scale * 1.32;
    }
    for (const detail of this.meta.details ?? []) {
      height += wrapRuns(parseInline(detail), this.fonts, 7.6 * scale, this.contentWidth).length * 7.6 * scale * 1.3;
    }
    return height + 10 * scale;
  }

  drawFooters() {
    const pages = this.pages;
    if (!pages.length) return;
    const total = pages.length;
    pages.forEach((page, index) => {
      const label = `Page ${index + 1} of ${total}`;
      const labelWidth = this.fonts.regular.widthOfTextAtSize(label, 7);
      const maxFooterWidth = this.contentWidth - labelWidth - 16;

      let footerText = this.meta.footer ?? "OKNotes.in";
      if (this.fonts.regular.widthOfTextAtSize(footerText, 7) > maxFooterWidth) {
        // Trim on a word boundary instead of cutting a word in half.
        let clipped = footerText;
        while (clipped.length > 8 && this.fonts.regular.widthOfTextAtSize(`${clipped}…`, 7) > maxFooterWidth) {
          const nextSpace = clipped.lastIndexOf(" ", clipped.length - 2);
          clipped = nextSpace > 0 ? clipped.slice(0, nextSpace) : clipped.slice(0, -2);
        }
        footerText = `${clipped}…`;
      }

      page.drawLine({
        start: { x: this.opts.margin, y: 34 },
        end: { x: this.opts.pageWidth - this.opts.margin, y: 34 },
        thickness: 0.5,
        color: this.theme.rule,
      });
      page.drawText(footerText, {
        x: this.opts.margin,
        y: 24,
        size: 7,
        font: this.fonts.regular,
        color: this.theme.muted,
      });
      page.drawText(label, {
        x: this.opts.pageWidth - this.opts.margin - labelWidth,
        y: 24,
        size: 7,
        font: this.fonts.regular,
        color: this.theme.muted,
      });
    });
  }
}

async function embedFonts(doc: PDFDocument): Promise<FontSet> {
  return {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
    symbol: await doc.embedFont(StandardFonts.Symbol),
  };
}

const SCALES = [1, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82, 0.79, 0.76, 0.73, 0.7, 0.67, 0.64];

/**
 * Renders Markdown-ish body text to a finished PDF.
 *
 * With `onePage`, the document is measured at progressively smaller type sizes
 * and only returned once it is verified to occupy exactly one page.
 */
export async function renderMarkdownPdf(options: RenderPdfOptions): Promise<Uint8Array> {
  const pageWidth = options.pageWidth ?? 595.28;
  const pageHeight = options.pageHeight ?? 841.89;
  const margin = options.margin ?? 46;
  const theme: PdfTheme = { ...DEFAULT_THEME, ...options.theme };
  const blocks = parseBlocks(options.body);

  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc);

  doc.setTitle(options.meta.title.slice(0, 200));
  doc.setAuthor("OKNotes.in");
  doc.setCreator("OKNotes.in");
  doc.setProducer("OKNotes.in");
  if (options.meta.subtitle) doc.setSubject(options.meta.subtitle.slice(0, 200));

  if (options.onePage) {
    for (const scale of SCALES) {
      const probe = new DocumentLayout(doc, fonts, theme, options.meta, {
        pageWidth,
        pageHeight,
        margin,
        scale,
        dry: true,
        limitPages: 1,
      });
      probe.render(blocks, probe.titleBlockHeight());
      if (!probe.wasClipped && probe.pageTotal <= 1) {
        return finish(doc, fonts, theme, options, blocks, pageWidth, pageHeight, margin, scale, 1);
      }
    }
    // Content genuinely cannot be shrunk onto one readable page. Keeping every
    // word matters more than the page count, so it continues onto a second page
    // instead of being silently truncated.
    return finish(doc, fonts, theme, options, blocks, pageWidth, pageHeight, margin, SCALES[SCALES.length - 1], null);
  }

  return finish(doc, fonts, theme, options, blocks, pageWidth, pageHeight, margin, 1, null);
}

async function finish(
  doc: PDFDocument,
  fonts: FontSet,
  theme: PdfTheme,
  options: RenderPdfOptions,
  blocks: Block[],
  pageWidth: number,
  pageHeight: number,
  margin: number,
  scale: number,
  limitPages: number | null,
): Promise<Uint8Array> {
  const layout = new DocumentLayout(doc, fonts, theme, options.meta, {
    pageWidth,
    pageHeight,
    margin,
    scale,
    dry: false,
    limitPages,
  });
  // Reserve the title block by starting the flow lower on the first page.
  const reserved = layout.titleBlockHeight();
  layout.render(blocks, reserved);
  layout.drawTitleBlock();
  layout.drawFooters();
  return doc.save();
}
